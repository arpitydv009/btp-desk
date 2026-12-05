// Local database (IndexedDB). Every submission lands here first.
import type { LocalEntry, Photographer, Student } from './types';

const DB_NAME = 'btp-desk';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        const entries = db.createObjectStore('entries', { keyPath: 'entry_id' });
        entries.createIndex('by_user', 'user_id');
        entries.createIndex('by_student', 'student_id');
        const students = db.createObjectStore('students', { keyPath: 'student_id' });
        students.createIndex('by_last4', 'last4');
        db.createObjectStore('photographers', { keyPath: 'photographer_id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function reqP<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** Resolves only when the transaction has been committed to disk. */
function txDone(t: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error('Local write was aborted'));
  });
}

// ---- change notifications (this tab + other tabs on the same device) -------
const listeners = new Set<() => void>();
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('btp-desk') : null;
channel?.addEventListener('message', () => listeners.forEach((l) => l()));

function notify() {
  listeners.forEach((l) => l());
  channel?.postMessage('changed');
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

// ---- entries ---------------------------------------------------------------

/**
 * Saves a new entry. The returned promise resolves only after the browser confirms the
 * write is committed, so callers may show "saved" strictly after it resolves.
 */
export async function saveEntryLocal(entry: LocalEntry): Promise<void> {
  const db = await open();
  const t = db.transaction('entries', 'readwrite', { durability: 'strict' });
  t.objectStore('entries').add(entry); // add (not put): never overwrites an existing entry
  await txDone(t);
  notify();
}

export async function updateEntry(entryId: string, patch: Partial<LocalEntry>): Promise<void> {
  const db = await open();
  const t = db.transaction('entries', 'readwrite', { durability: 'strict' });
  const store = t.objectStore('entries');
  const current = (await reqP(store.get(entryId))) as LocalEntry | undefined;
  if (current) store.put({ ...current, ...patch });
  await txDone(t);
  notify();
}

export async function listEntriesForUser(userId: string): Promise<LocalEntry[]> {
  const db = await open();
  const rows = (await reqP(
    db.transaction('entries').objectStore('entries').index('by_user').getAll(IDBKeyRange.only(userId)),
  )) as LocalEntry[];
  return rows.sort((a, b) => (a.created_at < b.created_at ? 1 : -1)); // newest first
}

export async function listEntriesForStudent(studentId: string, userId: string): Promise<LocalEntry[]> {
  const db = await open();
  const rows = (await reqP(
    db.transaction('entries').objectStore('entries').index('by_student').getAll(IDBKeyRange.only(studentId)),
  )) as LocalEntry[];
  return rows.filter((e) => e.user_id === userId).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
}

// ---- students and photographers (cached copies of the cloud tables) -------

export async function replaceStudents(students: Student[]): Promise<void> {
  const db = await open();
  const t = db.transaction('students', 'readwrite');
  const store = t.objectStore('students');
  store.clear();
  for (const s of students) store.put(s);
  await txDone(t);
}

export async function findStudentsByLast4(last4: string): Promise<Student[]> {
  const db = await open();
  return (await reqP(
    db.transaction('students').objectStore('students').index('by_last4').getAll(IDBKeyRange.only(last4)),
  )) as Student[];
}

export async function countStudents(): Promise<number> {
  const db = await open();
  return reqP(db.transaction('students').objectStore('students').count());
}

export async function replacePhotographers(list: Photographer[]): Promise<void> {
  const db = await open();
  const t = db.transaction('photographers', 'readwrite');
  const store = t.objectStore('photographers');
  store.clear();
  for (const p of list) store.put(p);
  await txDone(t);
}

export async function getPhotographers(): Promise<Photographer[]> {
  const db = await open();
  const rows = (await reqP(db.transaction('photographers').objectStore('photographers').getAll())) as Photographer[];
  return rows.sort((a, b) => a.photographer_name.localeCompare(b.photographer_name));
}
