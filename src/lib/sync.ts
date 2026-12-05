// Cloud synchronisation: local entries -> Supabase, plus cached reference data.
import { supabase } from './supabase';
import * as db from './db';
import { getDeviceId, getDeviceLabel } from './device';
import type { Photographer, Student } from './types';

const LAST_SYNC_KEY = 'btp_last_sync';
const PAGE = 1000; // Supabase returns at most 1000 rows per request

function isNetworkError(message: string): boolean {
  return !navigator.onLine || /failed to fetch|network|load failed|fetch/i.test(message);
}

/** Downloads photographers and the full student list into IndexedDB so lookups work offline. */
export async function refreshReferenceData(): Promise<void> {
  const ph = await supabase
    .from('photographers')
    .select('photographer_id, photographer_name, camera_code, is_default')
    .order('photographer_name');
  if (ph.error) throw ph.error;
  await db.replacePhotographers((ph.data ?? []) as unknown as Photographer[]);

  const all: Student[] = [];
  for (let from = 0; ; from += PAGE) {
    const res = await supabase
      .from('students')
      .select('student_id, roll_number, last4, name, branch')
      .order('roll_number')
      .range(from, from + PAGE - 1);
    if (res.error) throw res.error;
    const page = (res.data ?? []) as unknown as Student[];
    all.push(...page);
    if (page.length < PAGE) break;
  }
  if (all.length > 0) await db.replaceStudents(all);
}

async function sendHeartbeat(userId: string): Promise<void> {
  const mine = await db.listEntriesForUser(userId);
  const pending = mine.filter((e) => e.sync_status === 'pending').length;
  const failed = mine.filter((e) => e.sync_status === 'failed').length;
  await supabase.rpc('heartbeat', {
    p_device_id: getDeviceId(),
    p_label: getDeviceLabel(),
    p_pending: pending,
    p_failed: failed,
    p_last_sync: localStorage.getItem(LAST_SYNC_KEY),
  });
}

async function runSync(userId: string): Promise<void> {
  const queue = (await db.listEntriesForUser(userId))
    .filter((e) => e.sync_status !== 'synced')
    .sort((a, b) => (a.created_at < b.created_at ? -1 : 1)); // oldest first, so retakes land in order

  for (const e of queue) {
    const { error } = await supabase.rpc('submit_entry', {
      p_entry_id: e.entry_id,
      p_student_id: e.student_id,
      p_photographer_id: e.photographer_id,
      p_device_id: e.device_id,
      p_device_label: getDeviceLabel(),
      p_branch: e.branch,
      p_photo_ids: e.photo_ids,
      p_photo_ids_raw: e.photo_ids_raw,
      p_kind: e.kind,
      p_created_at_client: e.created_at,
    });

    if (error) {
      const offline = isNetworkError(error.message);
      await db.updateEntry(e.entry_id, {
        sync_status: offline ? 'pending' : 'failed',
        error: error.message,
        attempts: e.attempts + 1,
      });
      if (offline) break; // no point trying the rest; wait for the connection
      continue;
    }

    // Only now, after Supabase confirmed the write, is the entry marked synced.
    const now = new Date().toISOString();
    localStorage.setItem(LAST_SYNC_KEY, now);
    await db.updateEntry(e.entry_id, { sync_status: 'synced', synced_at: now, error: null });
  }

  await sendHeartbeat(userId).catch(() => undefined);
}

let running: Promise<void> | null = null;

/** Pushes every pending/failed entry of this user. Safe to call as often as you like. */
export function syncPending(userId: string): Promise<void> {
  if (running) return running;
  running = (async () => {
    try {
      // Web Locks stops two tabs on the same device syncing at once; idempotent ids cover the rest.
      if ('locks' in navigator) {
        await navigator.locks.request('btp-sync', () => runSync(userId));
      } else {
        await runSync(userId);
      }
    } catch {
      // Unexpected failure: entries stay in IndexedDB and the next cycle retries.
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Manual retry: failed entries go back to pending and are sent immediately. */
export async function retryFailed(userId: string): Promise<void> {
  const mine = await db.listEntriesForUser(userId);
  for (const e of mine.filter((x) => x.sync_status === 'failed')) {
    await db.updateEntry(e.entry_id, { sync_status: 'pending' });
  }
  await syncPending(userId);
}

/** Automatic retries: every 20 s, and immediately when the connection returns. */
export function startSyncLoop(userId: string): () => void {
  const tick = () => {
    if (navigator.onLine) void syncPending(userId);
  };
  tick();
  const id = window.setInterval(tick, 20_000);
  window.addEventListener('online', tick);
  return () => {
    window.clearInterval(id);
    window.removeEventListener('online', tick);
  };
}

export interface PreviousEntry {
  entry_id: string;
  photo_ids_raw: string;
  kind: string;
  status: string;
}

/** What is already recorded for this student on any desk. Returns [] when offline. */
export async function fetchStudentEntries(studentId: string): Promise<PreviousEntry[]> {
  const { data, error } = await supabase.rpc('get_student_entries', { p_student_id: studentId });
  if (error || !data) return [];
  return data as unknown as PreviousEntry[];
}
