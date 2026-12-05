import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent } from 'react';
import * as db from '../lib/db';
import { parsePhotoIds } from '../lib/parseIds';
import { getDeviceId } from '../lib/device';
import { lookupStudent, refreshReferenceData, retryFailed, startSyncLoop, syncPending } from '../lib/sync';
import type { LocalEntry, Photographer, Student } from '../lib/types';
import { PendingPanel, SyncedPanel } from './Panels';

export default function EntryScreen() {
  const deviceId = getDeviceId();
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
  const [customOpen, setCustomOpen] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customRoll, setCustomRoll] = useState('');

  const savingRef = useRef(false);
  const tickTimer = useRef<number | undefined>(undefined);
  const digitsRef = useRef<HTMLInputElement>(null);
  const idsRef = useRef<HTMLInputElement>(null);
  const branchRef = useRef<HTMLInputElement>(null);
  const customNameRef = useRef<HTMLInputElement>(null);
  const customRollRef = useRef<HTMLInputElement>(null);

  // ---- reference data: photographers and individually cached students ----
  const applyPhotographers = useCallback((list: Photographer[]) => {
    setPhotographers(list);
    setPhotographerId((current) => current && list.some((p) => p.photographer_id === current) ? current : '');
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        applyPhotographers(await db.getPhotographers());
        await refreshReferenceData();
      } catch (error) {
        if (!cancelled && navigator.onLine) {
          setMessage(`Could not refresh reference data: ${error instanceof Error ? error.message : 'connection error'}. Using this device's cached copy.`);
        }
      }
      if (cancelled) return;
      try {
        applyPhotographers(await db.getPhotographers());
      } catch (error) {
        setMessage(`Local reference data is unavailable: ${error instanceof Error ? error.message : 'database error'}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyPhotographers]);

  // ---- this desk's local entries, kept live ----
  const reload = useCallback(async () => {
    try {
      setEntries(await db.listEntriesForDevice(deviceId));
    } catch (error) {
      setMessage(`Could not read local entries: ${error instanceof Error ? error.message : 'database error'}`);
    }
  }, [deviceId]);
  useEffect(() => {
    void reload();
    return db.subscribe(() => void reload());
  }, [reload]);

  // ---- automatic sync retries ----
  useEffect(() => startSyncLoop(deviceId), [deviceId]);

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
    try {
      const found = await lookupStudent(digits);
      if (found.length === 0) {
        setMessage(`No student ends in ${digits}. Use Custom + if this student is not in the roster.`);
        return;
      }
      if (found.length > 1) {
        setCandidates(found);
        setMessage(null);
        return;
      }
      selectStudent(found[0]);
    } catch (error) {
      setMessage(`Student lookup failed: ${error instanceof Error ? error.message : 'local database error'}`);
    }
  }

  function selectStudent(s: Student) {
    setCandidates([]);
    setStudent(s);
    setBranch(s.branch ?? '');
    setMessage(null);
    requestAnimationFrame(() => idsRef.current?.focus());
  }

  function openCustom() {
    clearStudent();
    setDigits('');
    setMessage(null);
    setCustomName('');
    setCustomRoll('');
    setCustomOpen(true);
    requestAnimationFrame(() => customNameRef.current?.focus());
  }

  function closeCustom() {
    setCustomOpen(false);
    setMessage(null);
    requestAnimationFrame(() => digitsRef.current?.focus());
  }

  async function confirmCustom() {
    const name = customName.replace(/\s+/g, ' ').trim();
    const roll = customRoll.replace(/\s+/g, '').toUpperCase();
    if (!name) {
      setMessage('Enter the name');
      customNameRef.current?.focus();
      return;
    }
    if (!/^[A-Z0-9]{5,20}$/.test(roll) || !/\d{4}$/.test(roll)) {
      setMessage('Enter a valid full roll number ending in 4 digits');
      customRollRef.current?.focus();
      return;
    }

    try {
      const known = (await lookupStudent(roll.slice(-4))).find((candidate) => candidate.roll_number === roll);
      if (known) {
        setCustomOpen(false);
        setDigits(known.last4);
        selectStudent(known);
        setMessage(`${roll} is already in the roster. Selected ${known.student_name}.`);
        return;
      }
    } catch (error) {
      if (navigator.onLine) {
        setMessage(`Could not check the roster: ${error instanceof Error ? error.message : 'lookup failed'}`);
        return;
      }
    }

    const customStudent: Student = {
      student_id: crypto.randomUUID(),
      roll_number: roll,
      last4: roll.slice(-4),
      student_name: name,
      email: null,
      branch: roll.slice(-6, -4),
      local_only: true,
    };
    setCustomOpen(false);
    setDigits(customStudent.last4);
    setStudent(customStudent);
    setBranch(customStudent.branch ?? '');
    setMessage(null);
    requestAnimationFrame(() => branchRef.current?.focus());
  }

  function onCustomKey(e: KeyboardEvent<HTMLInputElement>, next: 'roll' | 'confirm') {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeCustom();
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (e.repeat) return;
    if (next === 'roll') customRollRef.current?.focus();
    else void confirmCustom();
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
        device_id: deviceId,
        student_id: student.student_id,
        last4: student.last4,
        student_name: student.student_name,
        roll_number: student.roll_number,
        photographer_id: photographer.photographer_id,
        photographer_name: photographer.photographer_name,
        branch: branch.trim() || student.branch || '',
        photo_ids: parsed.ids,
        photo_ids_raw: idsText.trim(),
        is_custom: student.local_only === true,
        created_at: new Date().toISOString(),
        sync_status: 'pending',
        synced_at: null,
        error: null,
        attempts: 0,
      };

      await db.saveEntryLocal(entry); // resolves only after the write is committed
      if (student.local_only) {
        void db.putStudent(student).catch((error: unknown) => {
          console.error('Could not cache the locally entered student.', error);
        });
      }

      // From here on the entry is safely on this device, so (and only so) we confirm.
      setShowTick(true);
      window.clearTimeout(tickTimer.current);
      tickTimer.current = window.setTimeout(() => setShowTick(false), 1100);
      setDigits('');
      setIdsText('');
      clearStudent();
      setPhotographerId('');
      setMessage(null);
      digitsRef.current?.focus();
      void syncPending(deviceId); // cloud sync runs on its own; the operator does not wait for it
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
        <PendingPanel
          entries={entries}
          onRetry={() => void retryFailed(deviceId).catch((error: unknown) => {
            setMessage(`Retry failed: ${error instanceof Error ? error.message : 'local database error'}`);
          })}
        />
      </aside>

      <main className="main">
        <div className="row split">
          <label htmlFor="photographer" className="label">PHOTOGRAPHER</label>
          <select
            id="photographer"
            className="select"
            value={photographerId}
            onChange={(event) => setPhotographerId(event.target.value)}
          >
            <option value="" disabled>{photographers.length === 0 ? 'No photographers available' : 'Select photographer'}</option>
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
                  <span className="choose-name">{c.student_name}</span>
                  <span className="choose-meta">{c.roll_number} · {c.branch ?? ''}</span>
                </button>
              ))}
            </div>
          )}
          {customOpen ? (
            <div className="custom" role="group" aria-label="Custom entry">
              <div className="custom-head">
                <span className="label small gold">CUSTOM ENTRY</span>
                <button type="button" className="link" onClick={closeCustom}>Cancel (Esc)</button>
              </div>
              <div className="custom-grid">
                <label className="field">
                  <span className="label small">NAME</span>
                  <input
                    ref={customNameRef}
                    className="plain"
                    autoComplete="off"
                    value={customName}
                    onChange={(event) => { setCustomName(event.target.value); setMessage(null); }}
                    onKeyDown={(event) => onCustomKey(event, 'roll')}
                  />
                </label>
                <label className="field">
                  <span className="label small">ROLL NUMBER</span>
                  <input
                    ref={customRollRef}
                    className="plain mono"
                    autoComplete="off"
                    value={customRoll}
                    onChange={(event) => { setCustomRoll(event.target.value); setMessage(null); }}
                    onKeyDown={(event) => onCustomKey(event, 'confirm')}
                  />
                </label>
              </div>
            </div>
          ) : (
          <div className="student" aria-live="polite">
            <div className="who">
              <span className="name">
                {student ? student.student_name : ' '}
                {student?.local_only && <span className="tag">custom</span>}
              </span>
              <span className="roll-full">{student ? student.roll_number : ' '}</span>
            </div>
            <div className="branch">
              <label htmlFor="branch" className="label small">BRANCH</label>
              <input
                id="branch"
                ref={branchRef}
                className="plain dark"
                maxLength={200}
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
            maxLength={10_000}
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

        <button type="button" className="save" onClick={() => void submit()} disabled={!photographerId}>Save ↵</button>

        <div>
          <button type="button" className="ghost" onClick={openCustom}>Custom +</button>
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
