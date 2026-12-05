// Cloud synchronisation: local entries -> Supabase, plus cached reference data.
import { supabase } from './supabase';
import * as db from './db';
import type { LocalEntry, Photographer, Student } from './types';

function isNetworkError(message: string): boolean {
  return !navigator.onLine || /failed to fetch|network|load failed|fetch/i.test(message);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unexpected synchronization error';
}

export async function refreshReferenceData(): Promise<void> {
  if (!navigator.onLine) return;
  const { data, error } = await supabase.rpc('get_photographers');
  if (error) throw error;
  await db.replacePhotographers((data ?? []) as Photographer[]);
}

export async function lookupStudent(last4: string): Promise<Student[]> {
  if (!navigator.onLine) return db.findStudentsByLast4(last4);

  const { data, error } = await supabase.rpc('lookup_student', { p_last4: last4 });
  if (error) {
    if (isNetworkError(error.message)) return db.findStudentsByLast4(last4);
    throw error;
  }

  const students = ((data ?? []) as Student[]).map((student) => ({
    ...student,
    email: student.email ?? null,
  }));
  await Promise.all(students.map((student) => db.putStudent(student)));
  return students;
}

async function syncEntries(deviceId: string): Promise<void> {
  const queue = (await db.listEntriesForDevice(deviceId))
    .filter((entry) => entry.sync_status !== 'synced')
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  for (const entry of queue) {
    if (entry.is_custom) {
      await db.updateEntry(entry.entry_id, {
        sync_status: 'failed',
        error: 'This student is not in the roster and cannot be submitted through the configured RPC.',
        attempts: entry.attempts + 1,
      });
      continue;
    }

    const { error } = await supabase.rpc('submit_entry', {
      p_submission_id: entry.entry_id,
      p_last4: entry.last4,
      p_photographer_id: entry.photographer_id,
      p_branch: entry.branch,
      p_photo_ids: entry.photo_ids,
    });

    if (error) {
      const offline = isNetworkError(error.message);
      await db.updateEntry(entry.entry_id, {
        sync_status: offline ? 'pending' : 'failed',
        error: error.message,
        attempts: entry.attempts + 1,
      });
      if (offline) break;
      continue;
    }

    await db.updateEntry(entry.entry_id, {
      sync_status: 'synced',
      synced_at: new Date().toISOString(),
      error: null,
    });
  }
}

let running: Promise<void> | null = null;

export function syncPending(deviceId: string): Promise<void> {
  if (running) return running;
  running = (async () => {
    try {
      if ('locks' in navigator) {
        await navigator.locks.request('btp-sync', () => syncEntries(deviceId));
      } else {
        await syncEntries(deviceId);
      }
    } finally {
      running = null;
    }
  })();
  return running;
}

export async function retryFailed(deviceId: string): Promise<void> {
  const entries = await db.listEntriesForDevice(deviceId);
  for (const entry of entries.filter((candidate) => candidate.sync_status === 'failed')) {
    await db.updateEntry(entry.entry_id, { sync_status: 'pending', error: null });
  }
  await syncPending(deviceId);
}

export function startSyncLoop(deviceId: string): () => void {
  const tick = () => {
    if (navigator.onLine) void syncPending(deviceId);
  };
  tick();
  const intervalId = window.setInterval(tick, 20_000);
  window.addEventListener('online', tick);
  return () => {
    window.clearInterval(intervalId);
    window.removeEventListener('online', tick);
  };
}
