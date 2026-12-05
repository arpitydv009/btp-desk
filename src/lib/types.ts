export type SyncStatus = 'pending' | 'synced' | 'failed';

export interface Student {
  student_id: string;
  roll_number: string;
  last4: string;
  branch: string | null;
}

export interface Photographer {
  photographer_id: string;
  photographer_name: string;
}

export interface LocalEntry {
  entry_id: string;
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
  created_at: string;
  sync_status: SyncStatus;
  synced_at: string | null;
  error: string | null;
  attempts: number;
}
