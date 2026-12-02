import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

/**
 * The open Change Control drafts of a site (name, Arabic name, coordinates, region, cluster, rule fields): what was proposed, in which state, and the
 * L2 note of a return. Read only, from GET /sites/{id}/pending-changes (DAY1-4). A returned draft shows its note until a new draft or the approval replaces it.
 */
export type PendingChange = { record_id: string; field_item: string; state: string; old_value: unknown; new_value: unknown; returned: boolean; return_note: string | null };

export function usePendingSiteChanges(siteId: string) {
  return useQuery({
    queryKey: ['site-pending-changes', siteId],
    queryFn: () => api.get<{ count: number; items: PendingChange[] }>(`/sites/${siteId}/pending-changes`),
  });
}

/** A small badge with the number of changes waiting for approval; nothing when there are none. */
export function PendingChangesBadge({ siteId }: { siteId: string }) {
  const { t } = useTranslation();
  const n = usePendingSiteChanges(siteId).data?.count ?? 0;
  if (!n) return null;
  return <span className="chip bg-waitBg text-waitInk" data-testid="site-pending-badge" title={t('pendingChanges.badge_hint')}>{t('pendingChanges.badge', { count: n })}</span>;
}

export function SitePendingChanges({ siteId }: { siteId: string }) {
  const { t } = useTranslation();
  const q = usePendingSiteChanges(siteId);
  const rows = q.data?.items ?? [];
  if (!rows.length) return null;
  return (
    <ul className="my-2 space-y-1 text-sm" data-testid="site-pending-changes" aria-label={t('pendingChanges.title')}>
      {rows.map((r) => {
        const item = r.field_item;
        const label = r.returned ? t('pendingChanges.returned') : r.state === 'entry' ? t('pendingChanges.draft') : t('pendingChanges.waiting');
        return (
          <li key={r.record_id} className="flex flex-wrap items-center gap-2 rounded-md bg-waitBg px-2 py-1 text-waitInk" data-testid={`site-pending-${item}`} data-state={r.state}>
            <span className="chip border border-line bg-card">{label}</span>
            <b>{t(`pendingChanges.item.${item.replace('site.', '')}`, { defaultValue: item })}</b>
            <span>{String(r.old_value ?? '')} → {String(r.new_value ?? '')}</span>
            {r.returned && <span data-testid={`site-pending-note-${item}`}>{t('pendingChanges.note', { note: r.return_note })}</span>}
          </li>
        );
      })}
    </ul>
  );
}
