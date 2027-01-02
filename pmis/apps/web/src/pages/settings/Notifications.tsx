import { Lock } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalogue, useNotificationsModule, usePolicy, useSaveNotificationsModule, useSetPolicy } from '@/api/settings';
import type { NotificationPolicy, NotificationPolicyRow, NotificationThresholds } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { SwitchRow } from '@/components/SwitchRow';
import { SaveModelNote } from '@/components/SaveModelNote';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { isLocked, LIMITS, thresholdErrors } from '@/lib/policy';
import { FieldErr } from './Calendar';
import { QueryFallback } from '@/components/States';
import { NotificationEscalationCard } from '@/components/NotificationEscalationCard';
import { NotificationPersonalCard } from '@/components/NotificationPersonalCard';
import { DueDatesTab } from './DueDatesTab';
import { DueDateEscalationPanel } from './DueDateEscalationPanel';
import { InlinePanel } from '@/components/InlinePanel';
import { registerErrorMessage } from '@/lib/registerErrors';
import { useMe } from '@/api/hooks';
import { useOutboundChannels } from '@/api/channels';
import { isAdmin } from '@/lib/perm';
import { NotificationQuietSummaryCard } from '@/components/NotificationQuietSummaryCard';
import { NotificationChannelFailureCard } from '@/components/NotificationChannelFailureCard';
import { NotificationAlertDedupeCard } from '@/components/NotificationAlertDedupeCard';
import { NotificationIntelligenceCard } from '@/components/NotificationIntelligenceCard';
import { PmiCommunicationsCard } from '@/components/PmiCommunicationsCard';

type Draft = { enabled: boolean; timezone: string; digest_hour: number | ''; follow: boolean; work_days: number[]; thresholds: Record<keyof NotificationThresholds, number | ''>; matrix: NotificationPolicyRow[] };
/** The eight channels of the matrix (migration 9623): in-app and email as before, plus sms, whatsapp, telegram, web push, webhook and chat. All six new ones are off by default. */
const MATRIX_CHANNELS = ['in_app', 'email', 'sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat'] as const;
type MatrixChannel = (typeof MATRIX_CHANNELS)[number];
const CHANNEL_DEFAULTS: Record<MatrixChannel, boolean> = { in_app: true, email: false, sms: false, whatsapp: false, telegram: false, web_push: false, webhook: false, chat: false };
/** The record each type notifies about, and its deep-link pattern where the code fixes one (a task link is '/tasks/{id}'; other rows show the record kind and the notice itself carries the link). */
const TYPE_RECORD: Record<string, { en: string; ar: string; link?: string }> = {
  task_submitted_review: { en: 'Task', ar: 'مهمة', link: '/tasks/{id}' },
  task_submitted_approval: { en: 'Task', ar: 'مهمة', link: '/tasks/{id}' },
  approval_overdue_reminder: { en: 'Task or register record waiting for approval', ar: 'مهمة أو سجل بانتظار الاعتماد', link: '/tasks/{id}' },
  approval_overdue_escalation: { en: 'Task or register record waiting for approval', ar: 'مهمة أو سجل بانتظار الاعتماد', link: '/tasks/{id}' },
  no_holder: { en: 'Approval level with no holder (task or register record)', ar: 'مستوى اعتماد بلا صاحب صلاحية (مهمة أو سجل)', link: '/tasks/{id}' },
  task_rejected: { en: 'Task', ar: 'مهمة', link: '/tasks/{id}' },
  task_idle: { en: 'Task', ar: 'مهمة', link: '/tasks/{id}' },
  assignee_absent: { en: 'Task', ar: 'مهمة', link: '/tasks/{id}' },
  holder_deactivated: { en: 'Task', ar: 'مهمة', link: '/tasks/{id}' },
  sla_near_max: { en: 'Task', ar: 'مهمة', link: '/tasks/{id}' },
  sla_exceeded: { en: 'Task', ar: 'مهمة', link: '/tasks/{id}' },
  batch_upload_pending: { en: 'Upload batch', ar: 'دفعة رفع' },
  batch_upload_result: { en: 'Upload batch', ar: 'دفعة رفع' },
  snag_opened: { en: 'Snag on a register record', ar: 'ملاحظة جودة على سجل' },
  snag_closed: { en: 'Snag on a register record', ar: 'ملاحظة جودة على سجل' },
  pac_blocked_by_snags: { en: 'Register record (PAC)', ar: 'سجل (PAC)' },
  holiday_tentative_reminder: { en: 'Holiday (calendar)', ar: 'عطلة (التقويم)' },
  structural_freeze_lifted: { en: 'Structural freeze', ar: 'تجميد التغييرات الهيكلية' },
  repeated_failed_sign_in: { en: 'Sign-in event', ar: 'حدث دخول' },
  callback_account_mismatch: { en: 'Sign-in event', ar: 'حدث دخول' },
  audit_integrity_failure: { en: 'Audit log', ar: 'سجل التدقيق' },
  retention_reduced: { en: 'Log retention setting', ar: 'إعداد الاحتفاظ بالسجلات' },
  mfa_exemption_granted: { en: 'MFA exemption', ar: 'إعفاء من التحقق الثنائي' },
  mfa_exemption_revoked: { en: 'MFA exemption', ar: 'إعفاء من التحقق الثنائي' },
  admin_override_used: { en: 'Admin override', ar: 'تجاوز إداري' },
};
const recordOf = (code: string) => TYPE_RECORD[code] ?? { en: 'Record', ar: 'سجل' };
const fromPolicy = (p: NotificationPolicy): Draft => ({ enabled: p.enabled, timezone: p.timezone, digest_hour: p.digest_hour, follow: p.work_days_follow_calendar, work_days: p.work_days, thresholds: { ...p.thresholds }, matrix: p.matrix.map((r) => ({ ...r, channels: { ...CHANNEL_DEFAULTS, ...r.channels }, cells: r.cells.map((c) => ({ ...c })) })) });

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
  const pol = usePolicy(), cat = useCatalogue(), save = useSetPolicy(), chq = useOutboundChannels();
  const customCols = (chq.data?.channels ?? []).filter((c) => c.channel.startsWith('custom_'));
  const customLabel = (c: (typeof customCols)[number]) => (arLabel(c) || c.channel);
  const arLabel = (c: (typeof customCols)[number]) => (i18n.language === 'ar' ? c.definition?.label_ar : c.definition?.label_en);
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
  const groups = [...new Set(cat.data.map((c) => c.category))];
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
  return (
    <div className="space-y-4" data-testid="page-notifications">
    <SaveModelNote model="button" />
      <NotificationsModuleCard />
      <section className="card space-y-3 p-4">
        <SwitchRow label={t('np.enabled')} checked={d.enabled} testid="np-enabled" onChange={(on) => set({ enabled: on })} />
        <p className="text-xs text-mute">{t('np.enabled_note')}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm font-semibold">{t('np.timezone')}<input className="input mt-1 font-normal" dir="ltr" data-testid="np-timezone" value={d.timezone} onChange={(e) => set({ timezone: e.target.value })} /><FieldErr errs={errs} path="/timezone" /></label>
          <label className="text-sm font-semibold">{t('np.digest_hour')}<input type="number" min={0} max={23} className="input mt-1 font-normal" data-testid="np-digest" value={d.digest_hour} onChange={(e) => set({ digest_hour: e.target.value === '' ? '' : Number(e.target.value) })} /><span className="text-xs font-normal text-mute">{t('rules.range', { min: 0, max: 23 })}</span><FieldErr errs={errs} path="/digest_hour" /></label>
        </div>
        <fieldset><legend className="text-sm font-semibold">{t('np.work_days')}</legend>
          <SwitchRow label={t('np.follow_calendar')} checked={d.follow} testid="np-follow" onChange={(on) => set({ follow: on })} />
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
      <section className="card overflow-x-auto p-4" role="region" tabIndex={0} aria-label={t('np.matrix')}>
        <h2 className="mb-2 font-bold">{t('np.matrix')}</h2>
        {matrixErrs.length > 0 && <ul role="alert" className="mb-2 text-xs text-lateInk" data-testid="np-matrix-errors">{matrixErrs.map(([k, c]) => <li key={k}>{k}: {t(`fieldError.${c}`, { defaultValue: c })}</li>)}</ul>}
        <table className="w-full text-sm">
          <thead className="text-mute"><tr><th className="p-2 text-start">{t('np.type')}</th><th className="p-2 text-start">{t('np.record')}</th>{MATRIX_CHANNELS.map((ch) => <th key={ch} className="p-2">{t(`np.ch_${ch}`)}</th>)}{customCols.map((c) => <th key={c.channel} className="p-2" data-testid={`np-custom-col-${c.channel}`}>{customLabel(c)}</th>)}{p.columns.map((c) => <th key={c.id} className="p-2 text-start">{c.name}</th>)}</tr></thead>
          <tbody>
            {groups.map((g) => (
              <Fragment key={g}>
                <tr className="bg-card2"><td colSpan={10 + customCols.length + p.columns.length} className="p-2 text-xs font-bold text-mute">{t(`np.cat_${g}`)}</td></tr>
                {cat.data.filter((c) => c.category === g).map((c) => {
                  const r = rowOf(c.code); if (!r) return null;
                  const lock = isLocked(c);
                  return (
                    <tr key={c.code} className="border-t border-line" data-testid={`np-row-${c.code}`} data-locked={lock}>
                      <td className="p-2">{lock && <Lock size={12} className="me-1 inline" aria-label={t('np.locked')} data-testid={`np-lock-${c.code}`} />}{ar ? c.label_ar : c.label_en}{c.system_admins_only && <span className="ms-2 text-xs text-mute">{t('np.admins_only')}</span>}</td>
                      <td className="p-2 text-xs text-mute" data-testid={`np-record-${c.code}`}>{ar ? recordOf(c.code).ar : recordOf(c.code).en}{recordOf(c.code).link && <span className="mono block" dir="ltr">{recordOf(c.code).link}</span>}</td>
                      {MATRIX_CHANNELS.map((ch) => (
                        <td key={ch} className="p-2 text-center"><input type="checkbox" aria-label={`${c.label_en} ${ch}`} data-testid={`np-ch-${c.code}-${ch}`} disabled={lock && !!c.default_channels[ch]} checked={r.channels[ch] ?? false} onChange={(e) => patchRow(c.code, (x) => ({ ...x, channels: { ...x.channels, [ch]: e.target.checked } }))} /></td>))}
                      {customCols.map((cc) => (
                        <td key={cc.channel} className="p-2 text-center"><input type="checkbox" aria-label={`${c.label_en} ${customLabel(cc)}`} data-testid={`np-ch-${c.code}-${cc.channel}`} disabled={lock} checked={(r.channels as Record<string, boolean>)[cc.channel] ?? false} onChange={(e) => patchRow(c.code, (x) => ({ ...x, channels: { ...x.channels, [cc.channel]: e.target.checked } as typeof x.channels }))} /></td>))}
                      {p.columns.map((col) => (
                        <td key={col.id} className="p-2">
                          {c.system_admins_only && col.kind !== 'group' ? <span className="text-mute">—</span>
                            : <input type="checkbox" aria-label={`${c.label_en} ${col.name}`} data-testid={`np-cell-${c.code}-${col.id}`} disabled={lock} checked={r.cells.find((x) => x.id === col.id)?.on ?? false} onChange={(e) => setCell(c.code, col, e.target.checked)} />}
                        </td>))}
                    </tr>);
                })}
              </Fragment>))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-mute">{t('np.sensitive_note')}</p>
        <p className="mt-1 text-xs text-mute" data-testid="np-matrix-channels-note">{t('np.matrix_channels_note')}</p>
        <p className="mt-1 text-xs text-mute" data-testid="np-matrix-chat-note">{t('np.matrix_chat_note')}</p>
      </section>
      <NotificationPersonalCard />
      <NotificationEscalationCard />
      <DueDatesTab />
      <DueDateEscalationPanel />
      <NotificationQuietSummaryCard />
      <NotificationChannelFailureCard />
      <NotificationIntelligenceCard />
      <PmiCommunicationsCard />
      <NotificationAlertDedupeCard />
      <div className="flex gap-2">
        <button className="btn btn-accent" data-testid="np-save" data-sui-save="" disabled={Object.keys(local).length > 0} onClick={() => setOpen(true)}>{t('common.save')}</button>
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
