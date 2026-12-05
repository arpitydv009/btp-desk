import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent } from 'react';
import * as db from '../lib/db';
import { parsePhotoIds } from '../lib/parseIds';
import { getDeviceId } from '../lib/device';
import { PendingPanel, SyncedPanel } from './Panels';

  const [photographers, setPhotographers] = useState<Photographer[]>([]);
  const [photographerId, setPhotographerId] = useState('');
  const [digits, setDigits] = useState('');
  const [student, setStudent] = useState<Student | null>(null);
  const [branch, setBranch] = useState('');
  const [idsText, setIdsText] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [showTick, setShowTick] = useState(false);
  const [entries, setEntries] = useState<LocalEntry[]>([]);
  const [candidates, setCandidates] = useState<Student[]>([]);

  const savingRef = useRef(false);
  const tickTimer = useRef<number | undefined>(undefined);
  const digitsRef = useRef<HTMLInputElement>(null);
  const idsRef = useRef<HTMLInputElement>(null);

  const applyPhotographers = useCallback((list: Photographer[]) => {
    setPhotographers(list);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
        applyPhotographers(await db.getPhotographers());
        await refreshReferenceData();
      }
      if (cancelled) return;
        applyPhotographers(await db.getPhotographers());
    })();
    return () => {
      cancelled = true;
    };
  }, [applyPhotographers]);

  useEffect(() => {
    void reload();
    return db.subscribe(() => void reload());
  }, [reload]);

  // ---- automatic sync retries ----

  useEffect(() => () => window.clearTimeout(tickTimer.current), []);

  // ---- student lookup ----
  function clearStudent() {
    setCandidates([]);
    setStudent(null);
    setBranch('');
  }

  function onDigitsChange(e: ChangeEvent<HTMLInputElement>) {
    const v = e.target.value.replace(/\D/g, '').slice(0, 4);
    setDigits(v);
    setMessage(null);
    if (student && v !== student.last4) clearStudent();
    if (candidates.length > 0) setCandidates([]);
  }

  async function lookup() {
    if (digits.length !== 4) {
      setMessage('Enter all 4 digits');
      return;
    }
      if (found.length === 0) {
        return;
      }
      if (found.length > 1) {
        setCandidates(found);
        setMessage(null);
        return;
      }
  }

    setCandidates([]);
    setStudent(s);
    setBranch(s.branch ?? '');
    setMessage(null);
    requestAnimationFrame(() => idsRef.current?.focus());

  }

  function onDigitsKey(e: KeyboardEvent<HTMLInputElement>) {
    if (candidates.length > 0 && /^[1-9]$/.test(e.key)) {
      const pick = candidates[Number(e.key) - 1];
      if (pick) {
        e.preventDefault();
        void selectStudent(pick);
      }
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (e.repeat) return;
    if (student && digits === student.last4) idsRef.current?.focus();
    else void lookup();
  }

  // ---- submit: local first, cloud second ----
  async function submit() {
    if (savingRef.current) return; // blocks double Enter / double click while a save is in flight
    if (!student || digits !== student.last4) {
      setMessage('Press Enter on the last 4 digits first');
      digitsRef.current?.focus();
      return;
    }
    const photographer = photographers.find((p) => p.photographer_id === photographerId);
    if (!photographer) {
      setMessage('Select a photographer');
      return;
    }
    const parsed = parsePhotoIds(idsText);
    if (parsed.error) {
      setMessage(parsed.error);
      idsRef.current?.focus();
      return;
    }

    savingRef.current = true;
    try {
      const entry: LocalEntry = {
        entry_id: crypto.randomUUID(),
        student_id: student.student_id,
        last4: student.last4,
        roll_number: student.roll_number,
        photographer_id: photographer.photographer_id,
        photographer_name: photographer.photographer_name,
        branch: branch.trim() || student.branch || '',
        photo_ids: parsed.ids,
        photo_ids_raw: idsText.trim(),
        created_at: new Date().toISOString(),
        sync_status: 'pending',
        synced_at: null,
        error: null,
        attempts: 0,
      };

      await db.saveEntryLocal(entry); // resolves only after the write is committed

      // From here on the entry is safely on this device, so (and only so) we confirm.
      setShowTick(true);
      window.clearTimeout(tickTimer.current);
      tickTimer.current = window.setTimeout(() => setShowTick(false), 1100);
      setDigits('');
      setIdsText('');
      clearStudent();
      setMessage(null);
      digitsRef.current?.focus();
    } catch (err) {
      setMessage(`NOT SAVED: ${err instanceof Error ? err.message : 'local storage error'}. Try again.`);
    } finally {
      savingRef.current = false;
    }
  }

  function onIdsKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (e.repeat) return;
    void submit();
  }

  const lookedUp = student !== null;

  return (
    <div className="stage">
      <aside className="panel-left">
      </aside>

      <main className="main">
        <div className="row split">
          <label htmlFor="photographer" className="label">PHOTOGRAPHER</label>
            {photographers.map((p) => (
              <option key={p.photographer_id} value={p.photographer_id}>
                {p.photographer_name}
              </option>
            ))}
          </select>
        </div>

        <div className="step">
          <div className="step-head">
            <span className={`badge ${lookedUp ? '' : 'active'}`}>1</span>
            <label htmlFor="digits" className={`label ${lookedUp ? '' : 'gold'}`}>LAST 4 DIGITS</label>
          </div>
          <input
            id="digits"
            ref={digitsRef}
            className="digits"
            inputMode="numeric"
            autoComplete="off"
            autoFocus
            maxLength={4}
            value={digits}
            onChange={onDigitsChange}
            onKeyDown={onDigitsKey}
          />
          {candidates.length > 0 && (
            <div className="choose" role="group" aria-label="Pick the student">
              <span className="choose-title">More than one student ends in {digits}. Press the number or click.</span>
              {candidates.map((c, i) => (
                <button key={c.student_id} type="button" onClick={() => void selectStudent(c)}>
                  <span className="choose-n">{i + 1}</span>
                  <span className="choose-meta">{c.roll_number} · {c.branch ?? ''}</span>
                </button>
              ))}
            </div>
          )}
          <div className="student" aria-live="polite">
            <div className="who">
              <span className="roll-full">{student ? student.roll_number : ' '}</span>
            </div>
            <div className="branch">
              <label htmlFor="branch" className="label small">BRANCH</label>
              <input
                id="branch"
                className="plain dark"
                value={branch}
                disabled={!student}
                onChange={(e) => setBranch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    idsRef.current?.focus();
                  }
                }}
              />
            </div>
          </div>
          )}
        </div>

        <div className="step">
          <div className="step-head">
            <span className={`badge ${lookedUp ? 'active' : ''}`}>2</span>
            <label htmlFor="ids" className={`label ${lookedUp ? 'gold' : ''}`}>PHOTO IDS</label>
          </div>
          <input
            id="ids"
            ref={idsRef}
            className="ids-input"
            autoComplete="off"
            placeholder="48-56, 60"
            value={idsText}
            onChange={(e) => {
              setIdsText(e.target.value);
              setMessage(null);
            }}
            onKeyDown={onIdsKey}
          />
        </div>

        {message && (
          <div className="notice" role="alert">{message}</div>
        )}


        <div>
        </div>
      </main>

      <aside className="panel-right">
        <SyncedPanel entries={entries} />
      </aside>

      {showTick && (
        <div className="tick" role="status" aria-live="assertive">
          <div className="tick-circle">
            <svg width="72" height="72" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          </div>
          <span className="tick-text">Saved</span>
        </div>
      )}
    </div>
  );
}
