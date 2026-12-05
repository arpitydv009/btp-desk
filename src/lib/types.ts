export type SyncStatus = 'pending' | 'synced' | 'failed';
export type EntryKind = 'entry' | 'retake';

export interface Student {
  student_id: string;
  roll_number: string;
  last4: string;
  name: string;
  branch: string | null;
}

export interface Photographer {
  photographer_id: string;
  photographer_name: string;
  camera_code: string | null;
  is_default: boolean;
}

/** One submission, as stored on the device. entry_id is generated here and reused as the cloud id. */
export interface LocalEntry {
  entry_id: string;
  user_id: string;
  device_id: string;
  student_id: string;
  last4: string;
  student_name: string;
  roll_number: string;
  photographer_id: string;
  photographer_name: string;
  branch: string;
  photo_ids: number[];
  photo_ids_raw: string;
  kind: EntryKind;
  created_at: string;
  sync_status: SyncStatus;
  synced_at: string | null;
  error: string | null;
  attempts: number;
}
