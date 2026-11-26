import { useState, useMemo, useEffect } from 'react';
import BackpackCard from '../components/BackpackCard.jsx';
import { getContrastText } from '../constants/colors.js';
import { addDays, autoDayView, dayName, toIso } from '../utils/dates.js';
import {
  MATERIAL_SUGGESTIONS,
  buildPackingListForDay,
  getUniqueSubjects,
  normalizeSubject,
} from '../utils/materials.js';

export default function BackpackPage({
  settings,
  slots,
  substitutions,
  vacations = [],
  hiddenHours = [],
  materials = [],
  packedItems = [],
  extraHours = 0,
  onAddMaterial,
  onDeleteMaterial,
  onTogglePack,
}) {
  const [dayMode, setDayMode] = useState(() => autoDayView());
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, []);

  const subjects = useMemo(() => getUniqueSubjects(slots), [slots]);
  const schoolDays = settings?.schoolDays || [];
  const maxHour = Math.min((settings?.hoursPerDay || 6) + extraHours, 10);
  const hours = Array.from({ length: maxHour }, (_, i) => i + 1).filter(h => !hiddenHours.includes(h));

  const [selectedSubject, setSelectedSubject] = useState(() => subjects[0]?.subject || '__custom__');
  const [customSubject, setCustomSubject] = useState('');
  const [itemText, setItemText] = useState('');
  const [scope, setScope] = useState('all'); // 'all' | 'slot'
  const [scopeDay, setScopeDay] = useState(() => schoolDays[0] || 'Lunedì');
  const [scopeHour, setScopeHour] = useState('');
  const [busy, setBusy] = useState(false);

  // Sync default subject when slots load or change
  useEffect(() => {
    if (subjects.length > 0 && selectedSubject === '__custom__' && !customSubject) {
      setSelectedSubject(subjects[0].subject);
    }
  }, [subjects, selectedSubject, customSubject]);

  const targetDate = dayMode === 'today' ? now : addDays(now, 1);
  const targetDayName = dayName(targetDate);
  const targetIso = toIso(targetDate);

  const packing = useMemo(() => buildPackingListForDay({
    dateIso: targetIso,
    dayName: targetDayName,
    settings,
    slots,
    substitutions,
    vacations,
    hiddenHours,
    materials,
    packedItems,
    extraHours,
  }), [targetIso, targetDayName, settings, slots, substitutions, vacations, hiddenHours, materials, packedItems, extraHours]);

  const activeSubject = selectedSubject === '__custom__' ? customSubject.trim() : selectedSubject;
  const canSubmit = activeSubject.length > 0 && itemText.trim().length > 0 && !busy;

  const submitMaterial = async (e) => {
    e?.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    try {
      await onAddMaterial({
        subject: activeSubject,
        item: itemText.trim(),
        day: scope === 'slot' ? scopeDay : null,
        hour: scope === 'slot' && scopeHour ? Number(scopeHour) : null,
      });
      setItemText('');
    } finally {
      setBusy(false);
    }
  };

  const resetPackForDate = async (dateIso, items) => {
    await Promise.all(
      items.filter(i => i.packed).map(i => onTogglePack(i.id, dateIso, false))
    );
  };

  // Group materials by normalized subject name for clear management
  const groupedMaterials = useMemo(() => {
    const colorByKey = new Map(subjects.map(s => [normalizeSubject(s.subject), s.color]));
    const groups = new Map();
    for (const m of materials) {
      const key = normalizeSubject(m.subject);
      if (!groups.has(key)) {
        groups.set(key, {
          subject: m.subject,
          color: colorByKey.get(key) || '#435CC8',
          items: [],
        });
      }
      groups.get(key).items.push(m);
    }
    return [...groups.values()].sort((a, b) => a.subject.localeCompare(b.subject, 'it'));
  }, [materials, subjects]);

  const segStyle = (active) => ({
    padding: '6px 14px', fontSize: 12, fontWeight: 500, border: 'none',
    borderRadius: 'var(--radius-full)', cursor: 'pointer',
    background: active ? 'var(--surface-container-lowest)' : 'transparent',
    color: active ? 'var(--primary)' : 'var(--text2)',
    boxShadow: active ? 'var(--elevation-1)' : 'none',
  });

  const dateFormatted = targetDate.toLocaleDateString('it-IT', {
    weekday: 'long', day: '2-digit', month: 'long',
  });

  return (
    <div style={{ padding: '20px 16px 120px', maxWidth: 680, margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <div>
          <div style={{
            fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--primary)',
            letterSpacing: '0.12em', fontWeight: 600, marginBottom: 4, textTransform: 'uppercase',
          }}>
            PREPARA LA CARTELLA · {dateFormatted}
          </div>
          <h2 style={{ fontSize: 24, fontWeight: 400, color: 'var(--text)' }}>Zaino</h2>
        </div>

        <div style={{ display: 'flex', background: 'var(--surface-container-highest)', borderRadius: 'var(--radius-full)', padding: 3, gap: 2 }}>
          <button type="button" style={segStyle(dayMode === 'today')} onClick={() => setDayMode('today')}>
            Oggi
          </button>
          <button type="button" style={segStyle(dayMode === 'tomorrow')} onClick={() => setDayMode('tomorrow')}>
            Domani
          </button>
        </div>
      </div>

      {/* Checklist section */}
      {packing.vacation ? (
        <div className="card-surface" style={{ padding: '16px 18px', marginBottom: 20, display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ fontSize: 24 }}>🏖️</span>
          <div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>{packing.vacation.name}</div>
            <div style={{ fontSize: 12, color: 'var(--text2)' }}>
              {dayMode === 'today' ? 'Oggi' : 'Domani'} sei in vacanza: non devi preparare la cartella.
            </div>
          </div>
        </div>
      ) : !packing.isSchoolDay ? (
        <div className="card-surface" style={{ padding: '16px 18px', marginBottom: 20, display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ fontSize: 24 }}>🎉</span>
          <div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>
              {dayMode === 'today' ? 'Oggi non si va a scuola' : 'Domani non si va a scuola'}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text2)' }}>
              {targetDayName} non è tra i giorni scolastici.
            </div>
          </div>
        </div>
      ) : packing.total === 0 ? (
        <div className="card-surface" style={{ padding: '18px', marginBottom: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
            <span className="icon" style={{ fontSize: 20, color: 'var(--primary)' }}>backpack</span>
            <span style={{ fontSize: 14, fontWeight: 600 }}>
              Nessun materiale speciale per {dayMode === 'today' ? 'oggi' : 'domani'} ({targetDayName})
            </span>
          </div>
          <p style={{ fontSize: 13, color: 'var(--text2)' }}>
            Aggiungi qui sotto gli oggetti da non dimenticare per le tue materie (es. camice per chimica, scarpe di cambio per motoria).
          </p>
        </div>
      ) : (
        <BackpackCard
          title={`ZAINO PER ${dayMode === 'today' ? 'OGGI' : 'DOMANI'} · ${targetDayName.toUpperCase()}`}
          dateIso={targetIso}
          packing={packing}
          onTogglePack={onTogglePack}
          onResetPack={resetPackForDate}
        />
      )}

      {/* Add new material form */}
      <div className="card-surface" style={{ padding: '18px', marginBottom: 24 }}>
        <div style={{
          fontFamily: 'var(--mono)', fontSize: 10, letterSpacing: '0.12em',
          color: 'var(--text3)', fontWeight: 600, marginBottom: 12,
        }}>
          AGGIUNGI MATERIALE RICORRENTE
        </div>

        <form onSubmit={submitMaterial}>
          <div className="form-row">
            <div className="form-group">
              <label className="label" htmlFor="bp-subject">Materia</label>
              <select
                id="bp-subject"
                value={selectedSubject}
                onChange={e => setSelectedSubject(e.target.value)}
              >
                {subjects.map(s => (
                  <option key={s.subject} value={s.subject}>{s.subject}</option>
                ))}
                <option value="__custom__">Altra materia...</option>
              </select>
            </div>

            {selectedSubject === '__custom__' && (
              <div className="form-group">
                <label className="label" htmlFor="bp-custom-subject">Nome materia</label>
                <input
                  id="bp-custom-subject"
                  placeholder="es. Laboratorio di chimica"
                  value={customSubject}
                  onChange={e => setCustomSubject(e.target.value)}
                />
              </div>
            )}
          </div>

          <div className="form-group">
            <label className="label" htmlFor="bp-item">Cosa devi portare</label>
            <input
              id="bp-item"
              placeholder="es. Camice, Scarpe di cambio, Calcolatrice..."
              value={itemText}
              onChange={e => setItemText(e.target.value)}
            />
          </div>

          {/* Quick suggestions */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
            {MATERIAL_SUGGESTIONS.map(sug => (
              <button
                key={sug}
                type="button"
                className={`chip${itemText.trim().toLowerCase() === sug.toLowerCase() ? ' selected' : ''}`}
                style={{ padding: '4px 10px', fontSize: 11 }}
                onClick={() => setItemText(sug)}
              >
                + {sug}
              </button>
            ))}
          </div>

          {/* Scope selector */}
          <div className="form-group">
            <span className="label">Quando ricordarlo</span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={scope === 'all' ? 'btn-tonal' : 'btn-ghost'}
                style={{ flex: 1, padding: '8px 12px', fontSize: 12, whiteSpace: 'nowrap' }}
                onClick={() => setScope('all')}
              >
                Ogni lezione
              </button>
              <button
                type="button"
                className={scope === 'slot' ? 'btn-tonal' : 'btn-ghost'}
                style={{ flex: 1, padding: '8px 12px', fontSize: 12, whiteSpace: 'nowrap' }}
                onClick={() => setScope('slot')}
              >
                Giorno / ora
              </button>
            </div>
          </div>

          {scope === 'slot' && (
            <div className="form-row">
              <div className="form-group">
                <label className="label" htmlFor="bp-scope-day">Giorno</label>
                <select id="bp-scope-day" value={scopeDay} onChange={e => setScopeDay(e.target.value)}>
                  {schoolDays.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="label" htmlFor="bp-scope-hour">Ora (opzionale)</label>
                <select id="bp-scope-hour" value={scopeHour} onChange={e => setScopeHour(e.target.value)}>
                  <option value="">Tutte le ore</option>
                  {hours.map(h => <option key={h} value={h}>{h}ª ora</option>)}
                </select>
              </div>
            </div>
          )}

          <button
            type="submit"
            className="btn-primary"
            disabled={!canSubmit}
            style={{ width: '100%', padding: 12 }}
          >
            {busy ? 'Salvataggio...' : 'Aggiungi allo zaino'}
          </button>
        </form>
      </div>

      {/* Configured materials grouped by subject */}
      <div style={{
        fontFamily: 'var(--mono)', fontSize: 10, letterSpacing: '0.12em',
        color: 'var(--text3)', fontWeight: 600, marginBottom: 12,
      }}>
        MATERIALE PER MATERIA ({materials.length})
      </div>

      {groupedMaterials.length === 0 ? (
        <div className="empty-state">
          Non hai ancora salvato nessun materiale da portare.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {groupedMaterials.map(group => (
            <div key={group.subject} className="card-surface" style={{ padding: '14px 16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <span style={{
                  width: 12, height: 12, borderRadius: '50%',
                  background: group.color, flexShrink: 0,
                }} />
                <span style={{ fontSize: 15, fontWeight: 600 }}>{group.subject}</span>
                <span style={{
                  fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--text3)',
                  background: 'var(--surface-container-highest)', padding: '2px 7px',
                  borderRadius: 'var(--radius-full)',
                }}>
                  {group.items.length}
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {group.items.map(m => (
                  <div key={m.id} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                    background: 'var(--surface-container-low)', borderRadius: 'var(--radius-md)',
                    padding: '8px 12px',
                  }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--text)' }}>{m.item}</div>
                      <div style={{ fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--text3)', marginTop: 2 }}>
                        {m.day
                          ? `${m.day}${m.hour ? ` · ${m.hour}ª ora` : ' · tutte le ore'}`
                          : 'Ogni lezione'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn-icon"
                      onClick={() => onDeleteMaterial(m.id)}
                      title={`Elimina ${m.item}`}
                      aria-label={`Elimina ${m.item}`}
                      style={{ color: 'var(--danger)', minWidth: 34, minHeight: 34 }}
                    >
                      <span className="icon" style={{ fontSize: 18 }}>delete</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
