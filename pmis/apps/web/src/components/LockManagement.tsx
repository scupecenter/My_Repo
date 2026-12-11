import { Download, Lock, Unlock } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBulkLock, useLockStats, useStaleLocks, type BulkKind } from '@/api/lockManagement';
import { api } from '@/api/client';
import { FormDialog, errText } from './FormDialog';

/**
 * Contract 0.15.10442 (migration 10442, C4-3): lock management — bulk lock/unlock,
 * the count widget, the follow-up dashboard stats, and the stale review.
 * A bulk action is atomic: either every record locks, or the whole action is refused
 * with the per-record report. It never bypasses a lock expiry.
 */

/** The count widget: how many records are locked, by kind, with a link to the central list. */
export function LockCountWidget({ testid }: { testid: string }) {
  const { t } = useTranslation();
  const stats = useLockStats();
  const total = stats.data?.total_open ?? 0;
  return (
    <section className="rounded border border-line p-3" data-testid={testid} aria-label={t('lock_management.count_title')}>
      <p className="text-sm text-mute">{t('lock_management.count_title')}</p>
      <p className="text-2xl font-semibold" data-testid={`${testid}-total`}>{total}</p>
      <ul className="mt-1 space-y-0.5 text-sm">
        {(stats.data?.by_kind ?? []).map((k) => (
          <li key={k.kind} data-testid={`${testid}-kind-${k.kind}`}>{k.kind}: {k.count}</li>
        ))}
      </ul>
    </section>
  );
}

/** The follow-up dashboard stats section: totals, the oldest lock, the top lockers, the stale list. */
export function LockStatsSection({ testid }: { testid: string }) {
  const { t } = useTranslation();
  const stats = useLockStats();
  const stale = useStaleLocks();
  const oldest = stats.data?.oldest;
  const doExport = async () => {
    const r = await api.get<{ format: string; filename: string; content: string }>('/lock-management/export', { query: { format: 'csv' } });
    const blob = new Blob([r.content], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = r.filename;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <section className="my-3 rounded border border-line p-3" data-testid={testid} aria-label={t('lock_management.stats_title')}>
      <h3 className="mb-2 text-sm font-semibold">{t('lock_management.stats_title')}</h3>
      <p className="text-sm">{t('lock_management.total_open', { count: stats.data?.total_open ?? 0 })} — {t('lock_management.column_open', { count: stats.data?.column_locks_open ?? 0 })}</p>
      {oldest && <p className="mt-1 text-sm text-mute" data-testid={`${testid}-oldest`}>{t('lock_management.oldest', { kind: oldest.kind, at: oldest.locked_at })} — {oldest.reason}</p>}
      <ul className="mt-1 space-y-0.5 text-sm">
        {(stats.data?.top_lockers ?? []).map((l, i) => (
          <li key={i}>{l.locked_by ?? t('lock_management.unknown')}: {l.count}</li>
        ))}
      </ul>
      <p className="mt-2 text-sm" data-testid={`${testid}-stale`}>{t('lock_management.stale_count', { days: stale.data?.days ?? 90, count: (stale.data?.stale ?? []).length })}</p>
      <ul className="mt-1 space-y-0.5 text-sm">
        {(stale.data?.stale ?? []).slice(0, 10).map((s) => (
          <li key={s.id} data-testid={`${testid}-stale-${s.id}`}>{s.kind} — {s.label ?? s.id}: {s.reason}</li>
        ))}
      </ul>
      <button className="btn mt-2 inline-flex items-center gap-1" data-testid={`${testid}-export`} onClick={() => void doExport()}><Download size={14} /> {t('lock_management.export')}</button>
    </section>
  );
}

/** Bulk lock/unlock from the central locks list: pick records, one reason, step-up, confirm. */
export function BulkLockPanel({ kind, targets, testid }: { kind: BulkKind; targets: { id: string; label: string }[]; testid: string }) {
  const { t } = useTranslation();
  const bulk = useBulkLock();
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [dlg, setDlg] = useState<{ locked: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ids = targets.filter((x) => picked[x.id]).map((x) => x.id);
  const toggle = (id: string) => setPicked((p) => ({ ...p, [id]: !p[id] }));
  return (
    <section className="my-3 rounded border border-line p-3" data-testid={testid} aria-label={t('lock_management.bulk_title')}>
      <h3 className="mb-2 text-sm font-semibold">{t('lock_management.bulk_title')}</h3>
      <p className="mb-2 text-sm text-mute">{t('lock_management.bulk_note')}</p>
      <ul className="space-y-1 text-sm">
        {targets.map((x) => (
          <li key={x.id} className="flex items-center gap-2">
            <input type="checkbox" data-testid={`${testid}-pick-${x.id}`} checked={picked[x.id] === true} onChange={() => toggle(x.id)} />
            <span>{x.label}</span>
          </li>
        ))}
        {!targets.length && <li className="text-mute">{t('lock_management.bulk_none')}</li>}
      </ul>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className="btn" data-testid={`${testid}-lock`} disabled={!ids.length} onClick={() => { setErr(null); setDlg({ locked: true }); }}><Lock size={14} /> {t('lock_management.bulk_lock')}</button>
        <button className="btn" data-testid={`${testid}-unlock`} disabled={!ids.length} onClick={() => { setErr(null); setDlg({ locked: false }); }}><Unlock size={14} /> {t('lock_management.bulk_unlock')}</button>
      </div>
      {dlg && (
        <FormDialog open onClose={() => setDlg(null)} testid={`${testid}-dialog`} busy={bulk.isPending} error={err} title={t(dlg.locked ? 'lock_management.bulk_lock' : 'lock_management.bulk_unlock')}
          onSubmit={(reason) => bulk.mutate({ kind, targets: ids, reason, locked: dlg.locked }, { onSuccess: () => { setDlg(null); setPicked({}); }, onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm">{t('lock_management.bulk_confirm', { count: ids.length })}</p>
        </FormDialog>
      )}
    </section>
  );
}
