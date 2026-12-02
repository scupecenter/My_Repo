import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSnapshot, useSnapshotCatalogue, useTakeSnapshot, type SnapshotItem } from '@/api/settings';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { errText } from '@/components/FormDialog';

export const SNAPSHOT_KINDS = ['site_snapshot', 'progress', 'dash_run', 'plan_freeze', 'company_score', 'baseline', 'document_record', 'document_task', 'manual_plan', 'manual'] as const;
const stamp = (iso: string | null) => (iso ? iso.slice(0, 16).replace('T', ' ') : '');

/**
 * The one "History as of" picker (U-10): a select over the snapshot catalogue. A screen that reads a snapshot passes the kind it needs; the value is the
 * snapshot's `ref` (a date, an id, a version or a period, as the source's own reader takes it). Empty means the latest.
 */
export function SnapshotPicker({ kind, value, onChange }: { kind: string; value: string; onChange: (ref: string, item: SnapshotItem | null) => void }) {
  const { t } = useTranslation();
  const q = useSnapshotCatalogue(kind, '', '');
  const items = q.data?.items ?? [];
  return (
    <label className="flex items-center gap-2 text-sm">
      {t('snapshotsPage.picker')}
      <select className="input" value={value} data-testid="snap-picker" onChange={(e) => onChange(e.target.value, items.find((i) => i.ref === e.target.value) ?? null)}>
        <option value="">{t('snapshotsPage.picker_none')}</option>
        {items.map((i) => <option key={`${i.source_table}:${i.ref}`} value={i.ref}>{stamp(i.taken_at)} {i.scope}</option>)}
      </select>
    </label>
  );
}

/**
 * Settings, Data, Snapshots (admin only; contract 0.15.3951, migration 3951, U-10). Lists every snapshot the system keeps in one shape and takes manual
 * snapshots into the append-only table. The other sources keep their own jobs and readers; nothing here changes them.
 */
export function SnapshotsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const [kind, setKind] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const q = useSnapshotCatalogue(kind, from, to);
  const one = useSnapshot(open);
  const take = useTakeSnapshot();
  const [tkind, setTkind] = useState<'manual' | 'settings' | 'report'>('manual');
  const [scope, setScope] = useState('');
  const [json, setJson] = useState('{}');
  const [reason, setReason] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="snap-loading" />;
  let payload: Record<string, unknown> | null = null;
  try { const p: unknown = JSON.parse(json); if (p && typeof p === 'object' && !Array.isArray(p)) payload = p as Record<string, unknown>; } catch { payload = null; }
  const canTake = scope.trim().length > 0 && reason.trim().length >= 3 && payload !== null && !take.isPending;
  return (
    <section className="space-y-4" data-testid="snapshots-page">
      <header>
        <h2 className="text-lg font-semibold">{t('snapshotsPage.title')}</h2>
        <p className="text-sm text-mute">{t('snapshotsPage.intro')}</p>
      </header>
      <div className="flex flex-wrap items-center gap-3">
        <select className="input" value={kind} aria-label={t('snapshotsPage.col_kind')} data-testid="snap-kind" onChange={(e) => setKind(e.target.value)}>
          <option value="">{t('snapshotsPage.all_kinds')}</option>
          {SNAPSHOT_KINDS.map((k) => <option key={k} value={k}>{t(`snapshotsPage.kind.${k}`)}</option>)}
        </select>
        <label className="text-sm">{t('snapshotsPage.from')} <input type="date" className="input" value={from} data-testid="snap-from" onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-sm">{t('snapshotsPage.to')} <input type="date" className="input" value={to} data-testid="snap-to" onChange={(e) => setTo(e.target.value)} /></label>
        <span className="text-sm text-mute" data-testid="snap-total">{t('snapshotsPage.total', { n: q.data.total })}</span>
      </div>
      {q.data.items.length === 0 ? <p className="text-sm text-mute" data-testid="snap-empty">{t('snapshotsPage.empty')}</p> : (
        <table className="w-full text-sm" data-testid="snap-table">
          <thead>
            <tr className="text-mute">
              <th className="text-start">{t('snapshotsPage.col_kind')}</th><th className="text-start">{t('snapshotsPage.col_scope')}</th><th className="text-start">{t('snapshotsPage.col_taken')}</th>
              <th className="text-start">{t('snapshotsPage.col_by')}</th><th className="text-start">{t('snapshotsPage.col_rows')}</th><th className="text-start">{t('snapshotsPage.col_source')}</th><th />
            </tr>
          </thead>
          <tbody>
            {q.data.items.map((s) => (
              <tr key={`${s.source_table}:${s.ref}`} className="border-t border-line" data-testid={`snap-row-${s.kind}-${s.ref}`}>
                <td>{t(`snapshotsPage.kind.${s.kind}`)}</td>
                <td dir="ltr">{s.scope}</td>
                <td dir="ltr">{stamp(s.taken_at)}</td>
                <td>{s.taken_by ?? ''}</td>
                <td>{s.row_count}</td>
                <td dir="ltr" className="text-mute">{s.source_table}</td>
                <td>{s.kind === 'manual' && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`snap-view-${s.ref}`} onClick={() => setOpen(open === s.ref ? null : s.ref)}>{t('snapshotsPage.view')}</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open && (
        <div className="rounded bg-hover p-3 text-sm" data-testid="snap-payload">
          <p className="font-semibold">{t('snapshotsPage.payload')}</p>
          {one.data ? <pre className="mt-1 max-h-64 overflow-auto text-xs" dir="ltr">{JSON.stringify(one.data.payload, null, 2)}</pre> : <QueryFallback queries={[one]} testid="snap-payload-loading" />}
        </div>
      )}
      <form className="space-y-2 rounded border border-line p-3" data-testid="snap-take" onSubmit={(e) => {
        e.preventDefault();
        if (!canTake || !payload) return;
        take.mutate({ kind: tkind, scope: scope.trim(), payload, reason: reason.trim() }, { onSuccess: () => { setScope(''); setReason(''); setJson('{}'); }, onError: (err) => toast(errText(err, t), 'err') });
      }}>
        <h3 className="font-semibold">{t('snapshotsPage.take_title')}</h3>
        <select className="input" value={tkind} aria-label={t('snapshotsPage.take_kind')} data-testid="snap-take-kind" onChange={(e) => setTkind(e.target.value as 'manual' | 'settings' | 'report')}>
          {(['manual', 'settings', 'report'] as const).map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
        <input className="input w-full" value={scope} placeholder={t('snapshotsPage.take_scope')} aria-label={t('snapshotsPage.take_scope')} data-testid="snap-take-scope" maxLength={200} onChange={(e) => setScope(e.target.value)} />
        <textarea className="input w-full font-mono text-xs" rows={4} dir="ltr" value={json} aria-label={t('snapshotsPage.take_payload')} data-testid="snap-take-json" onChange={(e) => setJson(e.target.value)} />
        {payload === null && <p className="text-xs text-err">{t('snapshotsPage.bad_json')}</p>}
        <input className="input w-full" value={reason} placeholder={t('snapshotsPage.take_reason')} aria-label={t('snapshotsPage.take_reason')} data-testid="snap-take-reason" onChange={(e) => setReason(e.target.value)} />
        <button type="submit" className="btn" disabled={!canTake} data-testid="snap-take-go">{t('snapshotsPage.take')}</button>
      </form>
    </section>
  );
}
