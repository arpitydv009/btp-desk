import type { LocalEntry } from '../lib/types';

/** Left panel: entries saved on this device but not yet confirmed by Supabase. */
export function PendingPanel({ entries, onRetry }: { entries: LocalEntry[]; onRetry: () => void }) {
  const list = entries.filter((e) => e.sync_status !== 'synced');
  const hasFailed = list.some((e) => e.sync_status === 'failed');
  return (
    <section className="panel" aria-label="Pending entries">
      <header>
        <h2>PENDING <span className="count">{list.length}</span></h2>
        {hasFailed && (
          <button type="button" className="mini" onClick={onRetry}>Retry</button>
        )}
      </header>
      {list.length === 0 ? (
        <p className="empty">Nothing waiting</p>
      ) : (
        <ul>
          {list.map((e) => (
            <li key={e.entry_id} title={e.error ?? undefined}>
              <span className="roll">{e.last4}</span>
              <span className="ids">{e.photo_ids_raw}</span>
              <span className={`chip ${e.sync_status}`}>{e.sync_status === 'failed' ? 'Failed' : 'Pending'}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Right panel: entries Supabase has confirmed. */
export function SyncedPanel({ entries }: { entries: LocalEntry[] }) {
  const list = entries.filter((e) => e.sync_status === 'synced');
  return (
    <section className="panel" aria-label="Synced entries">
      <header>
        <h2>SYNCED <span className="count">{list.length}</span></h2>
      </header>
      {list.length === 0 ? (
        <p className="empty">Nothing synced yet</p>
      ) : (
        <ul>
          {list.slice(0, 50).map((e) => (
            <li key={e.entry_id}>
              <span className="roll">{e.last4}</span>
              <span className="ids">{e.photo_ids_raw}</span>
              <span className="chip synced">Synced</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
