const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pool } = require('../db/database');
const { fetchTimetableBundle } = require('../utils/timetableData');
const rateLimit = require('../middleware/rateLimit');
const auth = require('../middleware/auth');
const {
  hasClassicPassword,
  verifyGoogleCredential,
  resolveGoogleLogin,
  linkGoogleToUser,
  unlinkGoogleFromUser,
} = require('../utils/googleAuth');

const router = express.Router();
const { JWT_SECRET: SECRET } = require('../config');

const authRegisterLimit = rateLimit({ windowMs: 15 * 60_000, max: 20 });
const authLoginLimit = rateLimit({ windowMs: 15 * 60_000, max: 30 });
const authGoogleLimit = rateLimit({ windowMs: 15 * 60_000, max: 30 });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// CONFIGURAZIONE PUBBLICA AUTH (solo Client ID pubblico, MAI segreti)
router.get('/config', (req, res) => {
  const clientId = String(process.env.GOOGLE_CLIENT_ID || '').trim();
  res.json({
    googleEnabled: Boolean(clientId),
    googleClientId: clientId,
  });
});

// INFO ACCOUNT CORRENTE (per UI Impostazioni -> Collegamento Google)
router.get('/me', auth, async (req, res) => {
  try {
    const userRes = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    const user = userRes.rows[0];
    if (!user) return res.status(404).json({ error: 'Utente non trovato' });
    res.json({
      id: user.id,
      username: user.username,
      email: user.email,
      googleLinked: Boolean(user.google_sub),
      hasPassword: hasClassicPassword(user.password),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Errore del server' });
  }
});

// REGISTRAZIONE CLASSICA
router.post('/register', authRegisterLimit, async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!username || !email || !password)
    return res.status(400).json({ error: 'Tutti i campi sono obbligatori' });
  if (username.length < 2 || username.length > 40)
    return res.status(400).json({ error: 'Username tra 2 e 40 caratteri' });
  if (email.length > 120 || !EMAIL_RE.test(email))
    return res.status(400).json({ error: 'Email non valida' });
  if (password.length < 6 || password.length > 128)
    return res.status(400).json({ error: 'Password tra 6 e 128 caratteri' });

  try {
    const hash = await bcrypt.hash(password, 10);

    const userRes = await pool.query(
      'INSERT INTO users (username, email, password) VALUES ($1, $2, $3) RETURNING id',
      [username, email, hash]
    );
    const userId = userRes.rows[0].id;
    await pool.query('INSERT INTO user_settings (user_id) VALUES ($1)', [userId]);

    const token = jwt.sign({ id: userId, username }, SECRET, { expiresIn: '7d' });
    res.json({
      token,
      username,
      setupComplete: false,
      googleLinked: false,
      hasPassword: true,
    });
  } catch (e) {
    if (e.code === '23505') {
      res.status(400).json({ error: 'Username o email già esistenti' });
    } else {
      console.error(e);
      res.status(500).json({ error: 'Errore del server' });
    }
  }
});

// LOGIN CLASSICO
router.post('/login', authLoginLimit, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!email || !password || password.length > 128)
    return res.status(400).json({ error: 'Email e password obbligatorie' });

  try {
    const userRes = await pool.query('SELECT * FROM users WHERE LOWER(email) = $1', [email]);
    const user = userRes.rows[0];
    if (!user) return res.status(400).json({ error: 'Credenziali non valide' });

    if (!hasClassicPassword(user.password)) {
      return res.status(400).json({
        error: "Questo account usa l'accesso con Google. Usa il pulsante 'Continua con Google'.",
      });
    }

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) return res.status(400).json({ error: 'Credenziali non valide' });

    const [timetableData, token] = await Promise.all([
      fetchTimetableBundle(user.id),
      Promise.resolve(jwt.sign({ id: user.id, username: user.username }, SECRET, { expiresIn: '7d' })),
    ]);
    const setupComplete = Boolean(timetableData.settings?.setupComplete);

    res.json({
      token,
      username: user.username,
      setupComplete,
      googleLinked: Boolean(user.google_sub),
      hasPassword: true,
      timetableData: setupComplete ? timetableData : null,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Errore del server' });
  }
});

// LOGIN O REGISTRAZIONE CON GOOGLE
router.post('/google', authGoogleLimit, async (req, res) => {
  try {
    const profile = await verifyGoogleCredential({
      idToken: req.body?.idToken,
      accessToken: req.body?.accessToken,
    });
    const { user, created, autoLinked } = await resolveGoogleLogin({ pool, profile });

    const [timetableData, token] = await Promise.all([
      fetchTimetableBundle(user.id),
      Promise.resolve(jwt.sign({ id: user.id, username: user.username }, SECRET, { expiresIn: '7d' })),
    ]);
    const setupComplete = Boolean(timetableData.settings?.setupComplete);

    res.json({
      token,
      username: user.username,
      setupComplete,
      created,
      autoLinked,
      googleLinked: true,
      hasPassword: hasClassicPassword(user.password),
      timetableData: setupComplete ? timetableData : null,
    });
  } catch (e) {
    if (e.status) {
      return res.status(e.status).json({ error: e.message });
    }
    if (e.code === '23505') {
      return res.status(409).json({ error: 'Account Google o email già associati, riprova tra poco.' });
    }
    console.error(e);
    res.status(500).json({ error: 'Errore durante accesso con Google' });
  }
});

// COLLEGAMENTO GOOGLE AD ACCOUNT CLASSICO ESISTENTE
router.post('/link-google', auth, authGoogleLimit, async (req, res) => {
  try {
    const profile = await verifyGoogleCredential({
      idToken: req.body?.idToken,
      accessToken: req.body?.accessToken,
    });
    const result = await linkGoogleToUser({ pool, userId: req.user.id, profile });
    res.json(result);
  } catch (e) {
    if (e.status) {
      return res.status(e.status).json({ error: e.message });
    }
    if (e.code === '23505') {
      return res.status(409).json({ error: 'Questo account Google è già collegato a un altro account.' });
    }
    console.error(e);
    res.status(500).json({ error: 'Errore durante il collegamento Google' });
  }
});

// SCOLLEGAMENTO GOOGLE (consentito solo se esiste già una password classica)
router.delete('/link-google', auth, async (req, res) => {
  try {
    const result = await unlinkGoogleFromUser({ pool, userId: req.user.id });
    res.json(result);
  } catch (e) {
    if (e.status) {
      return res.status(e.status).json({ error: e.message });
    }
    console.error(e);
    res.status(500).json({ error: 'Errore durante lo scollegamento Google' });
  }
});

module.exports = router;