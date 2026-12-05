import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent } from 'react';
import { supabase } from '../lib/supabase';
import * as db from '../lib/db';
import { parsePhotoIds } from '../lib/parseIds';
import { getDeviceId } from '../lib/device';
import { fetchStudentEntries, refreshReferenceData, retryFailed, startSyncLoop, syncPending } from '../lib/sync';
import type { EntryKind, LocalEntry, Photographer, Student } from '../lib/types';
import { PendingPanel, SyncedPanel } from './Panels';

interface Props {
  userId: string;
  email: string;
  isAdmin: boolean;
}

interface Previous {
  entry_id: string;
  raw: string;
}

const PHOTOGRAPHER_KEY = 'btp_photographer';

function useOnline(): boolean {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return online;
}

export default function EntryScreen({ userId, email, isAdmin }: Props) {
  const [photographers, setPhotographers] = useState<Photographer[]>([]);
  const [photographerId, setPhotographerId] = useState('');
  const [digits, setDigits] = useState('');
  const [student, setStudent] = useState<Student | null>(null);
  const [branch, setBranch] = useState('');
  const [idsText, setIdsText] = useState('');
  const [mode, setMode] = useState<EntryKind>('entry');
  const [previous, setPrevious] = useState<Previous[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [showTick, setShowTick] = useState(false);
  const [entries, setEntries] = useState<LocalEntry[]>([]);
  const [studentCount, setStudentCount] = useState<number | null>(null);
  const [candidates, setCandidates] = useState<Student[]>([]);

  const online = useOnline();
  const savingRef = useRef(false);
  const lookupToken = useRef(0);
  const tickTimer = useRef<number | undefined>(undefined);
  const digitsRef = useRef<HTMLInputElement>(null);
  const idsRef = useRef<HTMLInputElement>(null);

  // ---- reference data: photographers (default selection) and student cache ----
  const applyPhotographers = useCallback((list: Photographer[]) => {
    setPhotographers(list);
    setPhotographerId((current) => {
      if (current && list.some((p) => p.photographer_id === current)) return current;
      const saved = localStorage.getItem(PHOTOGRAPHER_KEY);
      if (saved && list.some((p) => p.photographer_id === saved)) return saved;
      return list.find((p) => p.is_default)?.photographer_id ?? list[0]?.photographer_id ?? '';
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      applyPhotographers(await db.getPhotographers());
      setStudentCount(await db.countStudents());
      try {
        await refreshReferenceData();
      } catch {
        // Offline or temporary error: the cached copy is used.
      }
      if (cancelled) return;
      applyPhotographers(await db.getPhotographers());
      setStudentCount(await db.countStudents());
    })();
    return () => {
      cancelled = true;
    };
  }, [applyPhotographers]);

  // ---- this user's local entries, kept live ----
  const reload = useCallback(async () => setEntries(await db.listEntriesForUser(userId)), [userId]);
  useEffect(() => {
    void reload();
    return db.subscribe(() => void reload());
  }, [reload]);

  // ---- automatic sync retries ----
  useEffect(() => startSyncLoop(userId), [userId]);

  useEffect(() => () => window.clearTimeout(tickTimer.current), []);

  // ---- student lookup ----
  function clearStudent() {
    lookupToken.current++;
    setCandidates([]);
    setStudent(null);
    setBranch('');
    setPrevious([]);
    setMode('entry');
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
    const found = await db.findStudentsByLast4(digits);
    if (found.length === 0) {
      setMessage(studentCount === 0 ? 'Student list not loaded yet. Check the connection.' : `No student ends in ${digits}`);
      return;
    }
    if (found.length > 1) {
      // A few last-4 codes belong to two students (e.g. 8001). Let the operator pick.
      setCandidates(found);
      setMessage(null);
      return;
    }
    await selectStudent(found[0]);
  }

  async function selectStudent(s: Student) {
    setCandidates([]);
    setStudent(s);
    setBranch(s.branch ?? '');
    setMessage(null);
    setMode('entry');
    requestAnimationFrame(() => idsRef.current?.focus());

    const token = ++lookupToken.current;
    const local = await db.listEntriesForStudent(s.student_id, userId);
    const merged = new Map<string, Previous>();
    for (const e of local) merged.set(e.entry_id, { entry_id: e.entry_id, raw: e.photo_ids_raw });
    if (token === lookupToken.current) setPrevious([...merged.values()]);
    const remote = await fetchStudentEntries(s.student_id);
    for (const r of remote) if (r.status === 'active') merged.set(r.entry_id, { entry_id: r.entry_id, raw: r.photo_ids_raw });
    if (token === lookupToken.current) setPrevious([...merged.values()]);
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
        user_id: userId,
        device_id: getDeviceId(),
        student_id: student.student_id,
        last4: student.last4,
        student_name: student.name,
        roll_number: student.roll_number,
        photographer_id: photographer.photographer_id,
        photographer_name: photographer.photographer_name,
        branch: branch.trim() || student.branch || '',
        photo_ids: parsed.ids,
        photo_ids_raw: idsText.trim(),
        kind: mode,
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
      void syncPending(userId); // cloud sync runs on its own; the operator does not wait for it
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

  function onPhotographer(e: ChangeEvent<HTMLSelectElement>) {
    setPhotographerId(e.target.value);
    localStorage.setItem(PHOTOGRAPHER_KEY, e.target.value);
  }

  const lookedUp = student !== null;

  return (
    <div className="stage">
      <aside className="panel-left">
        <PendingPanel entries={entries} onRetry={() => void retryFailed(userId)} />
      </aside>

      <main className="main">
        <div className="topbar">
          <div className="brand">
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M7 0 14 7 7 14 0 7Z" fill="currentColor" />
            </svg>
            <span>BTP DESK</span>
          </div>
          <div className="meta">
            <span className={`dot ${online ? 'on' : 'off'}`} aria-hidden="true" />
            <span>{online ? 'Online' : 'Offline, saving here'}</span>
            <span className="sep">·</span>
            <span title={email}>{email.split('@')[0]}</span>
            {isAdmin && <a href="#/admin">Admin</a>}
            <button type="button" className="link" onClick={() => void supabase.auth.signOut()}>Sign out</button>
          </div>
        </div>

        <div className="row split">
          <label htmlFor="photographer" className="label">PHOTOGRAPHER</label>
          <select id="photographer" className="select" value={photographerId} onChange={onPhotographer}>
            {photographers.length === 0 && <option value="">No photographers yet</option>}
            {photographers.map((p) => (
              <option key={p.photographer_id} value={p.photographer_id}>
                {p.photographer_name}
                {p.camera_code ? ` (${p.camera_code})` : ''}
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
                  <span className="choose-name">{c.name}</span>
                  <span className="choose-meta">{c.roll_number} · {c.branch ?? ''}</span>
                </button>
              ))}
            </div>
          )}
          <div className="student" aria-live="polite">
            <div className="who">
              <span className="name">{student ? student.name : ' '}</span>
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

          {student && previous.length > 0 && (
            <div className="prev">
              <span className="prev-text">
                Already has: {previous.slice(0, 4).map((p) => p.raw).join(' · ')}
                {previous.length > 4 ? ` +${previous.length - 4}` : ''}
              </span>
              <div className="seg" role="group" aria-label="Entry type">
                <button type="button" aria-pressed={mode === 'entry'} onClick={() => setMode('entry')}>Add photos</button>
                <button type="button" aria-pressed={mode === 'retake'} onClick={() => setMode('retake')}>Retake</button>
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

        <button type="button" className="save" onClick={() => void submit()}>Save ↵</button>

        <div>
          {/* Kept from the reference design. Its behaviour has not been specified yet. */}
          <button type="button" className="ghost" aria-disabled="true" title="Not set up yet">Custom +</button>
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
