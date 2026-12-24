import { useQuery } from '@tanstack/react-query';
import { CloudOff, RefreshCw, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import type { FieldAction } from '@/lib/fieldOutbox';
import { offlineSyncCounts } from '@/lib/offlineFirst';

/**
 * Item 85: sync-status UI for the offline-first queue (daily_plan, quality,
 * permits_hse, field_assignments). Local counts come from the encrypted
 * IndexedDB queue; the server status door adds the flag state, open conflict
 * reviews and the last applied op. Conflicts point at the unified review task,
 * never at a silent overwrite. While the flag is OFF the panel says so.
 */
interface OfflineStatus {
  settings?: { enabled?: boolean; conflict_policy?: string };
  ops?: { applying: number; done: number; conflict: number; attention: number };
  open_reviews?: number;
  last_op_at?: string | null;
  device?: { revoked?: boolean; wipe_requested?: boolean } | null;
}

export function SyncStatusPanel({ queue, online }: { queue: FieldAction[]; online: boolean }) {
  const { t } = useTranslation();
  const counts = offlineSyncCounts(queue);
  const statusQ = useQuery({
    queryKey: ['mobile-offline-status'],
    queryFn: () => api.get<OfflineStatus>('/connect-mobile/offline/status'),
    enabled: online,
    retry: false,
  });
  const status = statusQ.data;
  const enabled = status?.settings?.enabled === true;
  return (
    <section className="space-y-2 rounded border border-line p-3" data-testid="sync-status-panel">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{t('field.sync_status_title')}</h3>
        {!online && (
          <span className="chip bg-waitBg text-waitInk">
            <CloudOff size={12} aria-hidden /> {t('field.offline')}
          </span>
        )}
        {online && status && !enabled && (
          <span className="chip bg-card text-ink" data-testid="sync-status-off">{t('field.sync_status_off')}</span>
        )}
        {enabled && (
          <span className="chip bg-card text-ink" data-testid="sync-status-policy">
            {t('field.sync_status_policy', { policy: status?.settings?.conflict_policy ?? 'manual_review' })}
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-2 text-sm">
        <span className="chip bg-waitBg text-waitInk" data-testid="sync-status-waiting">
          <RefreshCw size={12} aria-hidden /> {t('field.sync_status_waiting', { count: counts.waiting })}
        </span>
        <span className="chip bg-card text-ink" data-testid="sync-status-done">
          {t('field.sync_status_done', { count: status?.ops?.done ?? counts.done })}
        </span>
        {counts.attention > 0 && (
          <span className="chip bg-lateBg text-lateInk" data-testid="sync-status-attention">
            <TriangleAlert size={12} aria-hidden /> {t('field.sync_status_attention', { count: counts.attention })}
          </span>
        )}
        {(counts.conflicts > 0 || (status?.open_reviews ?? 0) > 0) && (
          <span className="chip bg-lateBg text-lateInk" data-testid="sync-status-conflicts">
            <TriangleAlert size={12} aria-hidden />{' '}
            {t('field.sync_status_conflicts', { count: Math.max(counts.conflicts, status?.open_reviews ?? 0) })}
          </span>
        )}
      </div>
      {status?.last_op_at && (
        <p className="text-xs text-mute" data-testid="sync-status-last">
          {t('field.sync_status_last', { at: new Date(status.last_op_at).toLocaleString() })}
        </p>
      )}
      {status?.device?.wipe_requested && (
        <p className="text-sm text-lateInk" role="alert" data-testid="sync-status-wipe">{t('field.sync_status_wipe')}</p>
      )}
    </section>
  );
}
