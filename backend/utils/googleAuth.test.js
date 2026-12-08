const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { pool } = require('../db/database');
const {
  GOOGLE_ONLY_PASSWORD,
  hasClassicPassword,
  verifyGoogleCredential,
  resolveGoogleLogin,
  linkGoogleToUser,
  unlinkGoogleFromUser,
} = require('./googleAuth');

test('hasClassicPassword distinguishes bcrypt hashes from Google-only marker', async () => {
  const hash = await bcrypt.hash('segreto123', 4);
  assert.equal(hasClassicPassword(hash), true);
  assert.equal(hasClassicPassword(GOOGLE_ONLY_PASSWORD), false);
  assert.equal(hasClassicPassword(''), false);
  assert.equal(hasClassicPassword(null), false);
});

test('verifyGoogleCredential validates idToken via OAuth2Client', async () => {
  const fakeClient = {
    verifyIdToken: async ({ idToken, audience }) => {
      assert.equal(idToken, 'tok-123');
      assert.equal(audience, 'client-abc');
      return {
        getPayload: () => ({
          sub: 'sub-999',
          email: 'Mario.Rossi@Gmail.com',
          email_verified: true,
          name: 'Mario Rossi',
        }),
      };
    },
  };

  const profile = await verifyGoogleCredential({
    idToken: 'tok-123',
    clientId: 'client-abc',
    oauthClient: fakeClient,
  });

  assert.deepEqual(profile, {
    sub: 'sub-999',
    email: 'mario.rossi@gmail.com',
    name: 'Mario Rossi',
    emailVerified: true,
  });
});

test('verifyGoogleCredential validates accessToken against tokeninfo aud and userinfo', async () => {
  const fakeFetch = async (url) => {
    if (url.includes('tokeninfo')) {
      return {
        ok: true,
        json: async () => ({
          aud: 'client-abc',
          expires_in: 3500,
          email: 'studente@gmail.com',
        }),
      };
    }
    return {
      ok: true,
      json: async () => ({
        sub: 'google-sub-1',
        email: 'studente@gmail.com',
        email_verified: true,
        name: 'Giulia Bianchi',
      }),
    };
  };

  const profile = await verifyGoogleCredential({
    accessToken: 'ya29.test-token',
    clientId: 'client-abc',
    fetchImpl: fakeFetch,
  });

  assert.deepEqual(profile, {
    sub: 'google-sub-1',
    email: 'studente@gmail.com',
    name: 'Giulia Bianchi',
    emailVerified: true,
  });
});

test('verifyGoogleCredential rejects mismatched clientId audience or missing config', async () => {
  await assert.rejects(
    () => verifyGoogleCredential({ accessToken: 'ya29.x', clientId: '' }),
    (err) => err.status === 503
  );

  const wrongAudFetch = async () => ({
    ok: true,
    json: async () => ({ aud: 'other-app-client-id', expires_in: 3000 }),
  });
  await assert.rejects(
    () => verifyGoogleCredential({ accessToken: 'ya29.x', clientId: 'client-abc', fetchImpl: wrongAudFetch }),
    (err) => err.status === 401
  );
});

test('resolveGoogleLogin auto-registers, logs back in, and protects Google-only unlink', async () => {
  const first = await resolveGoogleLogin({
    pool,
    profile: {
      sub: 'sub-new-user-1',
      email: 'nuovo.google@example.com',
      name: 'Luca Verdi',
      emailVerified: true,
    },
  });

  assert.equal(first.created, true);
  assert.equal(first.user.username, 'Luca Verdi');
  assert.equal(first.user.google_sub, 'sub-new-user-1');
  assert.equal(hasClassicPassword(first.user.password), false);

  const settingsRes = await pool.query('SELECT * FROM user_settings WHERE user_id=$1', [first.user.id]);
  assert.equal(settingsRes.rows.length, 1);

  // Logging in again resolves the same user
  const second = await resolveGoogleLogin({
    pool,
    profile: {
      sub: 'sub-new-user-1',
      email: 'nuovo.google@example.com',
      name: 'Luca Verdi',
      emailVerified: true,
    },
  });
  assert.equal(second.created, false);
  assert.equal(second.user.id, first.user.id);

  // Google-only user cannot unlink Google
  await assert.rejects(
    () => unlinkGoogleFromUser({ pool, userId: first.user.id }),
    (err) => err.status === 400
  );
});

test('classic user can link a different Google email, log in via Google, block conflicts, and unlink safely', async () => {
  const hash = await bcrypt.hash('password123', 4);
  const inserted = await pool.query(
    'INSERT INTO users (username, email, password) VALUES ($1, $2, $3) RETURNING id',
    ['ClassicoMario', 'mario@scuola.it', hash]
  );
  const classicUserId = inserted.rows[0].id;
  await pool.query('INSERT INTO user_settings (user_id) VALUES ($1)', [classicUserId]);

  // Link Google account with a different Gmail address
  const linkRes = await linkGoogleToUser({
    pool,
    userId: classicUserId,
    profile: {
      sub: 'sub-mario-gmail',
      email: 'mario.personale@gmail.com',
      name: 'Mario',
      emailVerified: true,
    },
  });
  assert.equal(linkRes.ok, true);
  assert.equal(linkRes.googleLinked, true);
  assert.equal(linkRes.hasPassword, true);

  // Logging in via Google sub now resolves the classic user account!
  const loginRes = await resolveGoogleLogin({
    pool,
    profile: {
      sub: 'sub-mario-gmail',
      email: 'mario.personale@gmail.com',
      name: 'Mario',
      emailVerified: true,
    },
  });
  assert.equal(loginRes.created, false);
  assert.equal(loginRes.user.id, classicUserId);
  assert.equal(loginRes.user.username, 'ClassicoMario');

  // Another user attempting to link the same Google account is rejected with 409
  const other = await pool.query(
    'INSERT INTO users (username, email, password) VALUES ($1, $2, $3) RETURNING id',
    ['AltroStudente', 'altro@scuola.it', hash]
  );
  await assert.rejects(
    () =>
      linkGoogleToUser({
        pool,
        userId: other.rows[0].id,
        profile: {
          sub: 'sub-mario-gmail',
          email: 'mario.personale@gmail.com',
          name: 'Mario',
          emailVerified: true,
        },
      }),
    (err) => err.status === 409
  );

  // Classic user CAN unlink Google safely because they have a classic password
  const unlinkRes = await unlinkGoogleFromUser({ pool, userId: classicUserId });
  assert.equal(unlinkRes.ok, true);
  assert.equal(unlinkRes.googleLinked, false);
  assert.equal(unlinkRes.hasPassword, true);
});
