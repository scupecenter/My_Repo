import { Lock } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalogue, useNotificationsModule, usePolicy, useSaveNotificationsModule, useSetPolicy } from '@/api/settings';
import type { NotificationPolicy, NotificationPolicyRow, NotificationThresholds } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { isLocked, LIMITS, thresholdErrors } from '@/lib/policy';
import { FieldErr } from './Calendar';
import { QueryFallback } from '@/components/States';
import { NotificationEscalationCard } from '@/components/NotificationEscalationCard';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { NotificationPersonalCard } from '@/components/NotificationPersonalCard';
import { InlinePanel } from '@/components/InlinePanel';
import { registerErrorMessage } from '@/lib/registerErrors';
import { useMe } from '@/api/hooks';
import { isAdmin } from '@/lib/perm';

type Draft = { enabled: boolean; timezone: string; digest_hour: number | ''; follow: boolean; work_days: number[]; thresholds: Record<keyof NotificationThresholds, number | ''>; matrix: NotificationPolicyRow[] };
const fromPolicy = (p: NotificationPolicy): Draft => ({ enabled: p.enabled, timezone: p.timezone, digest_hour: p.digest_hour, follow: p.work_days_follow_calendar, work_days: p.work_days, thresholds: { ...p.thresholds }, matrix: p.matrix.map((r) => ({ ...r, channels: { ...r.channels }, cells: r.cells.map((c) => ({ ...c })) })) });

/** ENG-24 (3030): the unified notifications switch, off by default; while off nothing changes anywhere. System Admin only, a reason, a step-up and If-Match. */
function NotificationsModuleCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const admin = isAdmin(useMe(true).data);
  const m = useNotificationsModule();
  const save = useSaveNotificationsModule();
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  if (!m.data) return <QueryFallback queries={[m]} testid="npm-loading" />;
  const on = m.data.enabled;
  return (
    <section className="card space-y-3 p-4" data-testid="npm-module">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-bold">{t('np.module_title')}</h2>
          <p className="text-sm text-mute">{t('np.module_note')}</p>
          <p className="mt-1 text-sm" data-testid="npm-state">{t(on ? 'np.module_on' : 'np.module_off')}</p>
        </div>
        {admin && <button className="btn" data-testid="npm-edit" onClick={() => { setEnabled(on); setOpen(true); save.reset(); }}>{t('common.edit')}</button>}
      </div>
      {open && enabled !== null && (
        <InlinePanel testid="npm-panel" title={t('np.module_title')} onClose={() => setOpen(false)} busy={save.isPending} disabled={enabled === on}
          error={save.isError ? registerErrorMessage(t, save.error) : null}
          onSubmit={(reason) => save.mutate({ version: m.data.version, enabled, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })}>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" data-testid="npm-enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            {t('np.module_enabled')}
          </label>
          <p className="text-xs text-mute">{t('np.module_help')}</p>
        </InlinePanel>
      )}
    </section>
  );
}

export function Notifications() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const pol = usePolicy(), cat = useCatalogue(), save = useSetPolicy();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!pol.data || !cat.data) return <QueryFallback queries={[pol, cat]} testid="np-loading" />;
  const p = pol.data;
  const d = draft ?? fromPolicy(p);
  const ar = i18n.language === 'ar';
  const set = (patch: Partial<Draft>) => setDraft({ ...d, ...patch });
  const local: Record<string, string> = { ...thresholdErrors(d.thresholds), ...(d.digest_hour === '' || d.digest_hour < 0 || d.digest_hour > 23 ? { '/digest_hour': 'out_of_range' } : {}) };
  const server = fieldErrors(save.error);
  const errs = { ...server, ...local };
  const rowOf = (code: string) => d.matrix.find((r) => r.type_code === code);
  const patchRow = (code: string, fn: (r: NotificationPolicyRow) => NotificationPolicyRow) => set({ matrix: d.matrix.map((r) => (r.type_code === code ? fn(r) : r)) });
  const setCell = (code: string, c: { kind: 'role' | 'group'; id: string }, on: boolean) =>
    patchRow(code, (r) => ({ ...r, cells: r.cells.some((x) => x.id === c.id) ? r.cells.map((x) => (x.id === c.id ? { ...x, on } : x)) : [...r.cells, { kind: c.kind, id: c.id, on }] }));
  const body = (reason: string) => ({
    reason, enabled: d.enabled, timezone: d.timezone.trim(), digest_hour: Number(d.digest_hour), work_days_follow_calendar: d.follow, ...(d.follow ? {} : { work_days: d.work_days }),
    thresholds: Object.fromEntries(Object.entries(d.thresholds).map(([k, v]) => [k, Number(v)])) as unknown as NotificationThresholds,
    matrix: d.matrix.map(({ type_code, channels, cells }) => ({ type_code, channels, cells })),
  });
  const matrixErrs = Object.entries(server).filter(([k]) => k.startsWith('/matrix'));
  const rows = cat.data.filter((c) => rowOf(c.code));
  const cols: StdCol<(typeof rows)[number]>[] = [
    { id: 'category', label: t('np.category'), w: 120, off: true, text: (c) => t(`np.cat_${c.category}`), cell: (c) => t(`np.cat_${c.category}`) },
    { id: 'type', label: t('np.type'), w: 240, card: 'title', text: (c) => (ar ? c.label_ar : c.label_en),
      cell: (c) => {
        const lock = isLocked(c);
        return (<>{lock && <Lock size={12} className="me-1 inline" aria-label={t('np.locked')} data-testid={`np-lock-${c.code}`} />}{ar ? c.label_ar : c.label_en}{c.system_admins_only && <span className="ms-2 text-xs text-mute">{t('np.admins_only')}</span>}</>);
      } },
    { id: 'in_app', label: t('np.ch_in_app'), w: 90, edit: true, text: (c) => (rowOf(c.code)?.channels.in_app ? 'yes' : 'no'),
      cell: (c) => {
        const r = rowOf(c.code)!, lock = isLocked(c);
        return <input type="checkbox" aria-label={`${c.label_en} in_app`} data-testid={`np-ch-${c.code}-in_app`} disabled={lock && c.default_channels.in_app} checked={r.channels.in_app} onChange={(e) => patchRow(c.code, (x) => ({ ...x, channels: { ...x.channels, in_app: e.target.checked } }))} />;
      } },
    { id: 'email', label: t('np.ch_email'), w: 90, edit: true, text: (c) => (rowOf(c.code)?.channels.email ? 'yes' : 'no'),
      cell: (c) => {
        const r = rowOf(c.code)!, lock = isLocked(c);
        return <input type="checkbox" aria-label={`${c.label_en} email`} data-testid={`np-ch-${c.code}-email`} disabled={lock && c.default_channels.email} checked={r.channels.email} onChange={(e) => patchRow(c.code, (x) => ({ ...x, channels: { ...x.channels, email: e.target.checked } }))} />;
      } },
    ...p.columns.map((col): StdCol<(typeof rows)[number]> => ({
      id: `col:${col.id}`, label: col.name ?? '', w: 130, edit: true,
      text: (c) => (c.system_admins_only && col.kind !== 'group' ? '' : (rowOf(c.code)?.cells.find((x) => x.id === col.id)?.on ? 'yes' : 'no')),
      cell: (c) => {
        const r = rowOf(c.code)!, lock = isLocked(c);
        if (c.system_admins_only && col.kind !== 'group') return <span className="text-mute">—</span>;
        return <input type="checkbox" aria-label={`${c.label_en} ${col.name}`} data-testid={`np-cell-${c.code}-${col.id}`} disabled={lock} checked={r.cells.find((x) => x.id === col.id)?.on ?? false} onChange={(e) => setCell(c.code, col, e.target.checked)} />;
      },
    })),
  ];
  return (
    <div className="space-y-4" data-testid="page-notifications">
      <NotificationsModuleCard />
      <section className="card space-y-3 p-4">
        <label className="flex items-center gap-2 font-semibold"><input type="checkbox" data-testid="np-enabled" checked={d.enabled} onChange={(e) => set({ enabled: e.target.checked })} />{t('np.enabled')}</label>
        <p className="text-xs text-mute">{t('np.enabled_note')}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm font-semibold">{t('np.timezone')}<input className="input mt-1 font-normal" dir="ltr" data-testid="np-timezone" value={d.timezone} onChange={(e) => set({ timezone: e.target.value })} /><FieldErr errs={errs} path="/timezone" /></label>
          <label className="text-sm font-semibold">{t('np.digest_hour')}<input type="number" min={0} max={23} className="input mt-1 font-normal" data-testid="np-digest" value={d.digest_hour} onChange={(e) => set({ digest_hour: e.target.value === '' ? '' : Number(e.target.value) })} /><span className="text-xs font-normal text-mute">{t('rules.range', { min: 0, max: 23 })}</span><FieldErr errs={errs} path="/digest_hour" /></label>
        </div>
        <fieldset><legend className="text-sm font-semibold">{t('np.work_days')}</legend>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="np-follow" checked={d.follow} onChange={(e) => set({ follow: e.target.checked })} />{t('np.follow_calendar')}</label>
          <div className="mt-1 flex flex-wrap gap-3 text-sm">{[0, 1, 2, 3, 4, 5, 6].map((x) => <label key={x} className="flex items-center gap-1"><input type="checkbox" data-testid={`np-day-${x}`} disabled={d.follow} checked={(d.follow ? p.work_days : d.work_days).includes(x)} onChange={(e) => set({ work_days: e.target.checked ? [...d.work_days, x] : d.work_days.filter((y) => y !== x) })} />{t(`weekday.${x}`)}</label>)}</div>
          <FieldErr errs={errs} path="/work_days" />
        </fieldset>
      </section>
      <section className="card p-4" data-testid="np-thresholds">
        <h2 className="mb-2 font-bold">{t('np.thresholds')}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {(Object.keys(LIMITS) as (keyof NotificationThresholds)[]).map((k) => (
            <label key={k} className="text-sm font-semibold">{t(`np.th_${k}`)}
              <input type="number" className="input mt-1 font-normal" aria-invalid={!!errs[`/thresholds/${k}`]} data-testid={`np-th-${k}`} value={d.thresholds[k]} onChange={(e) => set({ thresholds: { ...d.thresholds, [k]: e.target.value === '' ? '' : Number(e.target.value) } })} />
              <span className="text-xs font-normal text-mute" data-testid={`np-range-${k}`}>{t('rules.range', { min: LIMITS[k][0], max: LIMITS[k][1] })}</span>
              <FieldErr errs={errs} path={`/thresholds/${k}`} />
            </label>))}
        </div>
      </section>
      <section className="card overflow-x-auto p-4" tabIndex={0} aria-label={t('np.matrix')}>
        <h2 className="mb-2 font-bold">{t('np.matrix')}</h2>
        {matrixErrs.length > 0 && <ul role="alert" className="mb-2 text-xs text-lateInk" data-testid="np-matrix-errors">{matrixErrs.map(([k, c]) => <li key={k}>{k}: {t(`fieldError.${c}`, { defaultValue: c })}</li>)}</ul>}
        <StandardTable screen="notif-matrix" testid="np-table" ariaLabel={t('np.matrix')} cols={cols} rows={rows} rowId={(c) => c.code} rowTestId={(c) => `np-row-${c.code}`} rowAttrs={(c) => ({ 'data-locked': String(isLocked(c)) })} groupBy="category" noun="items" exportName="notification-matrix" />
        <p className="mt-2 text-xs text-mute">{t('np.sensitive_note')}</p>
      </section>
      <NotificationPersonalCard />
      <NotificationEscalationCard />
      <div className="flex gap-2">
        <button className="btn btn-accent" data-testid="np-save" disabled={Object.keys(local).length > 0} onClick={() => setOpen(true)}>{t('common.save')}</button>
        {draft && <button className="btn" onClick={() => setDraft(null)}>{t('common.cancel')}</button>}
      </div>
      <UnsavedGuard scope="settings" dirty={!!draft} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: p.version, body: body(reason) }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="np-dialog" title={t('np.title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: p.version, body: body(reason) }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); }, onError: (e) => { if (e.status === 422) setOpen(false); } })} />
      )}
    </div>
  );
}
