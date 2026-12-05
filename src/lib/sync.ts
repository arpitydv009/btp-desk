// Cloud synchronisation: local entries -> Supabase, plus cached reference data.
import { supabase } from './supabase';
import * as db from './db';
import type { LocalEntry, Photographer, Student } from './types';

function isLegacyResponseCheckError(error: string | null): boolean {
  return error === 'submit_entry did not confirm the original submission ID; this entry remains local.'
    || Boolean(error?.startsWith('submit_entry succeeded but returned an unexpected '));
}

function errorDetails(error: unknown): { message: string; status?: number } {
  if (error instanceof Error) return { message: error.message };
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { message?: unknown; status?: unknown; code?: unknown };
    const status = typeof candidate.status === 'number' ? candidate.status : undefined;
    const code = typeof candidate.code === 'string' ? ` (${candidate.code})` : '';
    return {
      message: `${typeof candidate.message === 'string' ? candidate.message : 'Synchronization request failed'}${code}`,
      status,
    };
  }
  return { message: typeof error === 'string' ? error : 'Unexpected synchronization error' };
}

function isNetworkError(error: unknown): boolean {
  const { message, status } = errorDetails(error);
  return !navigator.onLine
    || (status !== undefined && (status === 408 || status === 429 || status >= 500))
    || /failed to fetch|network|load failed|fetch|timeout|temporar/i.test(message);
}

async function findRosterStudentByRoll(rollNumber: string): Promise<Student | null> {
  const students = await lookupStudent(rollNumber.slice(-4));
  return students.find((student) => student.roll_number === rollNumber) ?? null;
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
    if (isNetworkError(error)) return db.findStudentsByLast4(last4);
    throw error;
  }

  const students = ((data ?? []) as Student[]).map((student) => ({
    ...student,
    email: student.email ?? null,
  }));
  await Promise.all(students.map((student) => db.putStudent(student)));
  return students;
}

async function syncEntries(deviceId: string): Promise<string[]> {
  const queue = (await db.listEntriesForDevice(deviceId))
    .filter((entry) => entry.sync_status === 'pending'
      || (entry.sync_status === 'failed' && isLegacyResponseCheckError(entry.error)))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const errors: string[] = [];

  for (const entry of queue) {
    if (!navigator.onLine) break;
    try {
      let studentId = entry.student_id;
      if (entry.is_custom) {
        const rosterStudent = await findRosterStudentByRoll(entry.roll_number);
        if (!rosterStudent) {
          await db.updateEntry(entry.entry_id, {
            sync_status: 'roster_required',
            error: 'Roster Required / Local Only. Add this student to the roster, then select Retry.',
          });
          continue;
        }
        studentId = rosterStudent.student_id;
      }

      const request = {
        p_entry_id: entry.entry_id,
        p_student_id: studentId,
        p_photographer_id: entry.photographer_id,
        p_device_id: entry.device_id,
        p_branch: entry.branch,
        p_photo_ids: entry.photo_ids,
        p_photo_ids_raw: entry.photo_ids_raw,
        p_kind: 'entry',
        p_created_at_client: entry.created_at,
      };
      const result = await supabase.rpc('submit_entry', request);
      if (result.error) {
        if (result.error.code !== 'PGRST202') throw result.error;
        const matches = await lookupStudent(entry.last4);
        if (matches.length !== 1 || matches[0].student_id !== studentId) {
          throw new Error(
            'The configured submit_entry function only accepts the last four digits, which do not uniquely identify this student. Update the Supabase RPC to the 9-argument contract before syncing this entry.',
          );
        }
        const compatibilityResult = await supabase.rpc('submit_entry', {
          p_submission_id: entry.entry_id,
          p_last4: entry.last4,
          p_photographer_id: entry.photographer_id,
          p_branch: entry.branch,
          p_photo_ids: entry.photo_ids,
        });
        if (compatibilityResult.error) {
          throw new Error(
            `submit_entry failed for both supported RPC signatures. ${result.error.message}; ${compatibilityResult.error.message}`,
          );
        }
      }

      await db.updateEntry(entry.entry_id, {
        student_id: studentId,
        sync_status: 'synced',
        synced_at: new Date().toISOString(),
        error: null,
      });
    } catch (error) {
      const details = errorDetails(error);
      const temporary = isNetworkError(error);
      await db.updateEntry(entry.entry_id, {
        sync_status: temporary ? 'pending' : 'failed',
        error: details.message,
        attempts: entry.attempts + 1,
      });
      errors.push(`${entry.student_name} (${entry.last4}): ${details.message}`);
    }
  }

  return errors;
}

let running: Promise<void> | null = null;
let rerunRequested = false;

export function syncPending(deviceId: string): Promise<void> {
  if (running) {
    rerunRequested = true;
    return running;
  }
  running = (async () => {
    const errors: string[] = [];
    try {
      do {
        rerunRequested = false;
        const run = typeof navigator.locks?.request === 'function'
          ? await navigator.locks.request('btp-sync', () => syncEntries(deviceId))
          : await syncEntries(deviceId);
        errors.push(...run);
      } while (rerunRequested);
      if (errors.length > 0) throw new Error(errors.join('\n'));
    } finally {
      running = null;
      rerunRequested = false;
    }
  })();
  return running;
}

export async function retryFailed(deviceId: string): Promise<void> {
  const entries = await db.listEntriesForDevice(deviceId);
  for (const entry of entries.filter((candidate) =>
    candidate.sync_status === 'failed' || candidate.sync_status === 'roster_required')) {
    await db.updateEntry(entry.entry_id, { sync_status: 'pending', error: null });
  }
  await syncPending(deviceId);
}

export function startSyncLoop(deviceId: string, onError: (message: string) => void): () => void {
  const tick = () => {
    if (navigator.onLine) {
      void syncPending(deviceId).catch((error: unknown) => onError(errorDetails(error).message));
    }
  };
  tick();
  const intervalId = window.setInterval(tick, 20_000);
  window.addEventListener('online', tick);
  return () => {
    window.clearInterval(intervalId);
    window.removeEventListener('online', tick);
  };
}
