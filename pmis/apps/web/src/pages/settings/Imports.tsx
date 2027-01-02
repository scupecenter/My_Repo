import { SwitchRow } from '@/components/SwitchRow';
import { SaveModelNote } from '@/components/SaveModelNote';
import { useState } from 'react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useTranslation } from 'react-i18next';
import { useImportsMatch, useImportsMerge, useSetImportsMerge, useSiteMergeLog, useImportsSettings, useImportsUploadPolicy, useSetImportsMatch, useSetImportsSettings, useTestImportsMatch, useSetImportsUploadPolicy, useSetTemplateNoticeSettings, useTemplateNoticeSettings, useExcelSecuritySettings, useSetExcelSecuritySettings, type ImportsUploadPolicy } from '@/api/settings';
import { useEmailInboxSettings, useSetEmailInboxSettings } from '@/api/emailIntake';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { QueryFallback } from '@/components/States';
import { Select } from '@/components/ui/Select';

const MIN = 10;
const MAX = 500;

/**
 * Settings, Imports / Background processing (contract 0.14.6, migration 0075): the number of rows above which a send or a decision of a batch (New sites, register,
 * stream, and each staged batch of a Master import apply) runs in the background. Every signed-in user sees the value; a System Admin or a delegate of settings edit
 * for all regions changes it, with a reason (audited). The range is 10 to 500 rows, checked here and again by the database.
 */
export function Imports() {
  return (
    <div className="space-y-4">
      <ImportsThreshold />
      <UploadPolicy />
      <MatchSettings />
      <MergeSettings />
      <ExcelSecurity />
      <EmailInboxSettings />
    </div>
  );
}

/**
 * Settings, Imports / Upload policy (contract 0.15.322, migration 0492, D49 part 3): what the Master import apply does with incomplete data. Enforce (default) changes
 * nothing; Accept incomplete opens the sites of the file first (unlock right, reason, step-up, audited). Only the modes the server enforces are offered.
 */
function UploadPolicy() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useImportsUploadPolicy(), set = useSetImportsUploadPolicy();
  const [draft, setDraft] = useState<ImportsUploadPolicy['policy'] | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="upload-policy-loading" />;
  const cur = q.data;
  const pick = draft ?? cur.policy;
  const dirty = pick !== cur.policy;
  return (
    <section className="card space-y-3 p-4" data-testid="page-upload-policy">
      <h2 className="font-bold">{t('importsSettings.policy_title')}</h2>
      <p className="text-sm text-mute">{t('importsSettings.policy_note')}</p>
      <fieldset className="space-y-2" disabled={!cur.can_edit}>
        {cur.policies.map((p) => (
          <label key={p} aria-label={t(`importsSettings.policy_${p}`)} className="flex items-start gap-2 text-sm">
            <input type="radio" name="upload-policy" className="mt-1" data-testid={`upload-policy-${p}`} checked={pick === p} onChange={() => setDraft(p)} />
            <span><span className="font-semibold">{t(`importsSettings.policy_${p}`)}</span><br /><span className="text-mute">{t(`importsSettings.policy_${p}_hint`)}</span></span>
          </label>
        ))}
      </fieldset>
      <p className="text-sm" data-testid="upload-policy-current">{t('importsSettings.policy_current', { policy: t(`importsSettings.policy_${cur.policy}`) })}</p>
      {cur.can_edit
        ? <button className="btn btn-accent" data-testid="upload-policy-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('importsSettings.policy_save')}</button>
        : <p className="text-sm text-mute" data-testid="upload-policy-readonly">{t('importsSettings.readonly')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="upload-policy-dialog" title={t('importsSettings.policy_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, policy: pick, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="upload-policy-confirm">{t('importsSettings.policy_confirm', { from: t(`importsSettings.policy_${cur.policy}`), to: t(`importsSettings.policy_${pick}`) })}</p>
        </FormDialog>
      )}
    </section>
  );
}

/**
 * Settings, Imports / Matching (contract 0.15.931, migration 0931, DI-2): the score thresholds of the match engine for written names, and a box that tries names
 * against it. The engine only labels (match, review, none); it links and changes nothing. Changing the thresholds: System Admin or a delegate of settings edit for
 * all regions, with a reason (audited). The test box needs the same right as the import aliases.
 */
function MatchSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useImportsMatch(), set = useSetImportsMatch(), test = useTestImportsMatch();
  const [draft, setDraft] = useState<{ auto: string; review: string; gap: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'site' | 'contractor' | 'user'>('site');
  const [names, setNames] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="match-loading" />;
  const cur = q.data;
  const v = draft ?? { auto: String(cur.auto), review: String(cur.review), gap: String(cur.gap) };
  const num = (s: string) => (/^[0-9]+$/.test(s.trim()) ? Number(s) : Number.NaN);
  const a = num(v.auto), r = num(v.review), g = num(v.gap);
  const invalid = !(a >= 50 && a <= 100) || !(r >= 10 && r <= a) || !(g >= 0 && g <= 50);
  const dirty = draft !== null && !invalid && (a !== cur.auto || r !== cur.review || g !== cur.gap);
  const field = (key: 'auto' | 'review' | 'gap', min: number, max: number) => (
    <label className="text-sm" key={key}>{t(`importsSettings.match_${key}`)}
      <input className="input mt-1 block w-24" type="number" inputMode="numeric" min={min} max={max} step={1} dir="ltr" data-testid={`match-${key}`} value={v[key]} disabled={!cur.can_edit}
        onChange={(e) => setDraft({ ...v, [key]: e.target.value })} />
    </label>
  );
  const list = names.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 50);
  return (
    <section className="card space-y-3 p-4" data-testid="page-match-settings">
      <h2 className="font-bold">{t('importsSettings.match_title')}</h2>
      <p className="text-sm text-mute">{t('importsSettings.match_note')}</p>
      <div className="flex flex-wrap gap-3">{field('auto', 50, 100)}{field('review', 10, a >= 50 && a <= 100 ? a : 100)}{field('gap', 0, 50)}</div>
      <p className="text-xs text-mute">{t('importsSettings.match_hint', { auto: cur.defaults.auto, review: cur.defaults.review, gap: cur.defaults.gap })}</p>
      {invalid && <p role="alert" className="text-sm text-lateInk" data-testid="match-error">{t('importsSettings.match_range')}</p>}
      {cur.can_edit
        ? <button className="btn btn-accent" data-testid="match-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
        : <p className="text-sm text-mute" data-testid="match-readonly">{t('importsSettings.readonly')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="match-dialog" title={t('importsSettings.match_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, auto: a, review: r, gap: g, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('importsSettings.match_confirm', { auto: a, review: r, gap: g })}</p>
        </FormDialog>
      )}
      <div className="space-y-2 border-t border-line pt-3">
        <h3 className="text-sm font-semibold">{t('importsSettings.match_test')}</h3>
        <div className="flex flex-wrap items-start gap-2">
          <Select className="input" data-testid="match-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            {(['site', 'contractor', 'user'] as const).map((k) => <option key={k} value={k}>{t(`importsSettings.match_kind_${k}`)}</option>)}
          </Select>
          <textarea className="input min-h-20 w-72" data-testid="match-names" aria-label={t('importsSettings.match_names')} placeholder={t('importsSettings.match_names')} value={names} onChange={(e) => setNames(e.target.value)} />
          <button className="btn" data-testid="match-run" disabled={!list.length || test.isPending} onClick={() => test.mutate({ kind, values: list })}>{t('importsSettings.match_run')}</button>
        </div>
        {test.isError && <p role="alert" className="text-sm text-lateInk" data-testid="match-test-error">{errText(test.error, t)}</p>}
        {test.data && (
          <table className="w-full text-sm" data-testid="match-results">
            <caption className="sr-only">{t('importsSettings.match_test')}</caption>
            <thead className="bg-card2 text-mute"><tr>{['name', 'decision', 'best'].map((c) => <th key={c} className="p-2 text-start">{t(`importsSettings.match_col_${c}`)}</th>)}</tr></thead>
            <tbody>
              {test.data.results.map((x, i) => (
                <tr key={`${i}-${x.value}`} className="border-t border-line" data-testid={`match-row-${i}`} data-decision={x.decision}>
                  <td className="p-2">{x.value}</td>
                  <td className="p-2">{t(`importsSettings.match_decision_${x.decision}`)}</td>
                  <td className="p-2">{x.candidates.length ? x.candidates.map((c) => `${c.label} (${c.score}, ${t(`importsSettings.match_reason_${c.reason}`)})`).join('; ') : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

function ImportsThreshold() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useImportsSettings(), set = useSetImportsSettings();
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="imports-loading" />;
  const cur = q.data;
  const text = draft ?? String(cur.async_rows);
  const n = Number(text);
  const invalid = !/^[0-9]+$/.test(text.trim()) || n < MIN || n > MAX;
  const dirty = draft !== null && !invalid && n !== cur.async_rows;
  const server = fieldErrors(set.error)['/async_rows'];
  const when = cur.updated_at ? new Date(cur.updated_at).toLocaleString(i18n.language === 'ar' ? 'ar-LY-u-nu-latn' : 'en-GB') : null;
  return (
    <section className="card space-y-3 p-4" data-testid="page-imports-settings">
      <h2 className="font-bold">{t('importsSettings.title')}</h2>
      <p className="text-sm text-mute">{t('importsSettings.note')}</p>
      <div>
        <label htmlFor="imports-async-rows" className="text-sm font-semibold">{t('importsSettings.field')}</label>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <input id="imports-async-rows" className="input w-28" type="number" inputMode="numeric" min={MIN} max={MAX} step={1} dir="ltr" data-testid="imports-async-rows"
            value={text} disabled={!cur.can_edit} aria-invalid={invalid} aria-describedby="imports-async-rows-hint" onChange={(e) => setDraft(e.target.value)} />
          <span className="text-sm text-mute">{t('importsSettings.rows')}</span>
        </div>
        <p id="imports-async-rows-hint" className="mt-1 text-xs text-mute" data-testid="imports-async-rows-hint">{t('importsSettings.hint', { min: MIN, max: MAX, def: cur.default_async_rows })}</p>
        {invalid && <p role="alert" className="mt-1 text-sm text-lateInk" data-testid="imports-async-rows-error">{t('importsSettings.range', { min: MIN, max: MAX })}</p>}
        {server && <p role="alert" className="mt-1 text-sm text-lateInk" data-testid="err-async_rows">{t(`fieldError.${server}`, { defaultValue: t('importsSettings.range', { min: MIN, max: MAX }) })}</p>}
      </div>
      <p className="text-sm" data-testid="imports-current">{t('importsSettings.current', { n: cur.async_rows, def: cur.default_async_rows })}</p>
      <p className="text-xs text-mute" data-testid="imports-updated">
        {cur.updated_by && when ? t('importsSettings.updated', { name: cur.updated_by.display_name, id: cur.updated_by.employee_id ?? '', when }) : t('importsSettings.never')}
      </p>
      {cur.can_edit
        ? <button className="btn btn-accent" data-testid="imports-save" data-sui-save="" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
        : <p className="text-sm text-mute" data-testid="imports-readonly">{t('importsSettings.readonly')}</p>}
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, async_rows: n, reason }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="imports-dialog" title={t('importsSettings.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, async_rows: n, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="imports-confirm">{t('importsSettings.confirm', { from: cur.async_rows, to: n })}</p>
        </FormDialog>
      )}
    </section>
  );
}

/** P3 (migration 0367): the notice of a new template version. On or off, and how many days after the version is issued people are still told. Audited, with a reason. */
export function TemplateNoticeCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useTemplateNoticeSettings(), set = useSetTemplateNoticeSettings();
  const [on, setOn] = useState<boolean | null>(null);
  const [days, setDays] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="tplnotice-loading" />;
  const cur = q.data;
  const enabled = on ?? cur.enabled;
  const text = days ?? String(cur.days);
  const n = Number(text);
  const invalid = !/^[0-9]+$/.test(text.trim()) || n < cur.min || n > cur.max;
  const dirty = (on !== null || days !== null) && !invalid && (enabled !== cur.enabled || n !== cur.days);
  return (
    <section className="card mt-4 space-y-3 p-4" data-testid="page-tplnotice-settings">
      <h2 className="font-bold">{t('tplNoticeSettings.title')}</h2>
      <SaveModelNote model="button" />
      <p className="text-sm text-mute">{t('tplNoticeSettings.note')}</p>
      <SwitchRow label={t('tplNoticeSettings.enabled')} checked={enabled} disabled={!cur.can_edit} testid="tplnotice-enabled" onChange={(on) => setOn(on)} />
      <div>
        <label htmlFor="tplnotice-days" className="text-sm font-semibold">{t('tplNoticeSettings.days')}</label>
        <div className="mt-1 flex items-center gap-2">
          <input id="tplnotice-days" className="input w-24" type="number" min={cur.min} max={cur.max} step={1} dir="ltr" data-testid="tplnotice-days" value={text} disabled={!cur.can_edit || !enabled}
            aria-invalid={invalid} onChange={(e) => setDays(e.target.value)} />
          <span className="text-sm text-mute">{t('tplNoticeSettings.unit')}</span>
        </div>
        <p className="mt-1 text-xs text-mute">{t('tplNoticeSettings.hint', { min: cur.min, max: cur.max, def: cur.default_days })}</p>
        {invalid && <p role="alert" className="mt-1 text-sm text-lateInk" data-testid="tplnotice-error">{t('importsSettings.range', { min: cur.min, max: cur.max })}</p>}
      </div>
      {cur.can_edit
        ? <button className="btn btn-accent" data-testid="tplnotice-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
        : <p className="text-sm text-mute" data-testid="tplnotice-readonly">{t('importsSettings.readonly')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="tplnotice-dialog" title={t('tplNoticeSettings.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, enabled, days: n, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setOn(null); setDays(null); } })}>
          <p className="text-sm text-mute">{t('tplNoticeSettings.confirm', { state: enabled ? t('tplNoticeSettings.on') : t('tplNoticeSettings.off'), days: n })}</p>
        </FormDialog>
      )}
    </section>
  );
}

/**
 * Settings, Imports / Who may merge duplicate sites (DI-5, migration 0935, contract 0.15.935): the System Admin always may; a holder of templates edit may while this is on.
 * No new permission: the setting only reads the existing rights. Changed by a System Admin (reason, If-Match, audited). Below it, the log of the merges.
 */
function MergeSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useImportsMerge(), set = useSetImportsMerge();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const log = useSiteMergeLog(!!q.data?.can_merge);
  if (!q.data) return <QueryFallback queries={[q]} testid="merge-loading" />;
  const cur = q.data;
  const pick = draft ?? cur.templates_owner;
  return (
    <section className="card space-y-3 p-4" data-testid="page-merge-settings">
      <h2 className="font-bold">{t('importsSettings.merge_title')}</h2>
      <p className="text-sm text-mute">{t('importsSettings.merge_note')}</p>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="merge-templates-owner" checked={pick} disabled={!cur.can_edit} onChange={(e) => setDraft(e.target.checked)} />
        <span>{t('importsSettings.merge_templates_owner')}</span>
      </label>
      {cur.can_edit
        ? <button className="btn btn-accent" data-testid="merge-save" disabled={pick === cur.templates_owner} onClick={() => setOpen(true)}>{t('common.save')}</button>
        : <p className="text-sm text-mute" data-testid="merge-readonly">{t('importsSettings.readonly')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="merge-dialog" title={t('importsSettings.merge_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, templates_owner: pick, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t(pick ? 'importsSettings.merge_confirm_on' : 'importsSettings.merge_confirm_off')}</p>
        </FormDialog>
      )}
      {cur.can_merge && (
        <div data-testid="merge-log">
          <h3 className="text-sm font-semibold">{t('importsSettings.merge_log')}</h3>
          {(log.data?.items ?? []).map((m) => (
            <p key={m.duplicate_id} className="text-sm text-mute">{t('importsSettings.merge_log_row', { dup: m.duplicate_code, keep: m.keep_code, by: m.merged_by ?? '—', at: m.merged_at ? m.merged_at.slice(0, 10) : '—' })}</p>
          ))}
          {log.data && !log.data.items.length && <p className="text-sm text-mute">{t('importsSettings.merge_log_none')}</p>}
        </div>
      )}
    </section>
  );
}

const EXCEL_TOGGLES = ['enabled', 'require_signed_template', 'allow_legacy_unsigned', 'accept_compatible_versions', 'worker_enabled', 'virus_scan_required', 'audit_rejections', 'audit_acceptances'] as const;
const EXCEL_NUMBERS: { key: string; min: number; max: number }[] = [
  { key: 'max_file_bytes', min: 1024, max: 52428800 },
  { key: 'max_uncompressed_bytes', min: 1024, max: 209715200 },
  { key: 'max_entries', min: 10, max: 2000 },
  { key: 'max_sheets', min: 1, max: 512 },
  { key: 'max_rows_per_sheet', min: 100, max: 1048576 },
  { key: 'max_columns_per_sheet', min: 10, max: 16384 },
  { key: 'max_cell_chars', min: 100, max: 32767 },
  { key: 'max_cells_total', min: 1000, max: 20000000 },
  { key: 'worker_timeout_ms', min: 1000, max: 120000 },
  { key: 'worker_cpu_ms', min: 100, max: 120000 },
  { key: 'worker_memory_mb', min: 64, max: 2048 },
  { key: 'worker_rss_mb', min: 128, max: 4096 },
  { key: 'worker_max_concurrent', min: 1, max: 16 },
  { key: 'worker_queue_max', min: 0, max: 256 },
  { key: 'worker_queue_timeout_ms', min: 0, max: 120000 },
  { key: 'rate_limit_per_minute', min: 0, max: 600 },
  { key: 'download_rate_limit_per_minute', min: 0, max: 600 },
  { key: 'retention_days', min: 1, max: 3650 },
  { key: 'compatible_version_lag', min: 0, max: 100 },
];

/**
 * Settings, Imports / Excel security (migration 10910, items 4-9): activation, signed-template
 * requirement, every size/sheet/row/column/cell limit, the isolated worker, the virus scan and its
 * failure mode, the upload rate limit, retention and audit. Read by every signed-in user; changed by
 * a System Admin or a settings-edit delegate for all regions, with a reason and If-Match, audited.
 * The same bounds are checked again by the API and the database door.
 */
function ExcelSecurity() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useExcelSecuritySettings(), set = useSetExcelSecuritySettings();
  const [draft, setDraft] = useState<Record<string, string | boolean> | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="excel-security-loading" />;
  const cur = q.data;
  const val = (key: string): string | boolean => draft?.[key] ?? (cur as unknown as Record<string, string | boolean>)[key]!;
  const patch = (key: string, v: string | boolean) => setDraft({ ...(draft ?? {}), [key]: v });
  const num = (key: string) => Number(val(key));
  const invalid = EXCEL_NUMBERS.some(({ key, min, max }) => !Number.isInteger(num(key)) || num(key) < min || num(key) > max);
  const dirty = draft !== null && Object.entries(draft).some(([k, v]) => String(v) !== String((cur as unknown as Record<string, unknown>)[k]));
  const submit = (reason: string) => {
    const body = { version: cur.version, reason } as Record<string, unknown>;
    for (const k of EXCEL_TOGGLES) body[k] = val(k) === true;
    for (const { key } of EXCEL_NUMBERS) body[key] = num(key);
    body.scan_failure = val('scan_failure');
    set.mutate(body as never, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } });
  };
  return (
    <section className="card space-y-3 p-4" data-testid="page-excel-security">
      <h2 className="font-bold">{t('importsSettings.excel_title')}</h2>
      <p className="text-sm text-mute">{t('importsSettings.excel_note')}</p>
      <fieldset className="grid gap-2 sm:grid-cols-2" disabled={!cur.can_edit}>
        {EXCEL_TOGGLES.map((k) => (
          <label key={k} className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" data-testid={`excel-${k}`} checked={val(k) === true} onChange={(e) => patch(k, e.target.checked)} />
            <span>{t(`importsSettings.excel_${k}`)}</span>
          </label>
        ))}
        <label className="text-sm">{t('importsSettings.excel_scan_failure')}
          <Select className="input mt-1 block" data-testid="excel-scan_failure" value={String(val('scan_failure'))} onChange={(e) => patch('scan_failure', e.target.value)}>
            <option value="fail_closed">{t('importsSettings.excel_fail_closed')}</option>
            <option value="fail_open">{t('importsSettings.excel_fail_open')}</option>
          </Select>
        </label>
      </fieldset>
      <div className="flex flex-wrap gap-3">
        {EXCEL_NUMBERS.map(({ key, min, max }) => (
          <label key={key} className="text-sm">{t(`importsSettings.excel_${key}`)}
            <input className="input mt-1 block w-36" type="number" inputMode="numeric" min={min} max={max} step={1} dir="ltr"
              data-testid={`excel-${key}`} value={String(val(key))} disabled={!cur.can_edit}
              onChange={(e) => patch(key, e.target.value)} />
          </label>
        ))}
      </div>
      {invalid && <p role="alert" className="text-sm text-lateInk" data-testid="excel-error">{t('importsSettings.excel_range')}</p>}
      {cur.can_edit
        ? <button className="btn btn-accent" data-testid="excel-save" disabled={!dirty || invalid} onClick={() => setOpen(true)}>{t('common.save')}</button>
        : <p className="text-sm text-mute" data-testid="excel-readonly">{t('importsSettings.readonly')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="excel-dialog" title={t('importsSettings.excel_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={submit}>
          <p className="text-sm text-mute">{t('importsSettings.excel_confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}

/**
 * Settings, Imports / Email inbox (C5-7, migration 10520): the dedicated mailbox that receives forwarded mail with a
 * spreadsheet attachment. Off by default. The sender allowlist is full addresses or @domains; the mailbox address empty
 * means any address the gateway accepts. Changed by a System Admin or a delegate of settings edit for all regions, with
 * a reason (audited). The gateway token itself lives in Settings > Security > Email-in (migration 0901).
 */
function EmailInboxSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useEmailInboxSettings(), set = useSetEmailInboxSettings();
  const [draft, setDraft] = useState<{ enabled: boolean; mailbox_address: string; allowed_senders: string; max_attachment_mb: string; reply_on_reject: boolean; quarantine_on_reject: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="email-inbox-loading" />;
  const cur = q.data;
  const v = draft ?? {
    enabled: cur.enabled, mailbox_address: cur.mailbox_address, allowed_senders: cur.allowed_senders.join('\n'),
    max_attachment_mb: String(cur.max_attachment_mb), reply_on_reject: cur.reply_on_reject, quarantine_on_reject: cur.quarantine_on_reject,
  };
  const patch = (p: Partial<typeof v>) => setDraft({ ...v, ...p });
  const senders = v.allowed_senders.split('\n').map((x) => x.trim().toLowerCase()).filter(Boolean);
  const senderOk = senders.every((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x.toLowerCase()) || /^@[^@\s]+\.[^@\s]+$/.test(x.toLowerCase()));
  const mailOk = v.mailbox_address.trim() === '' || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.mailbox_address.trim().toLowerCase());
  const max = Number(v.max_attachment_mb);
  const maxOk = /^[0-9]+$/.test(v.max_attachment_mb.trim()) && max >= 1 && max <= 50;
  const invalid = !senderOk || !mailOk || !maxOk;
  const dirty = draft !== null && !invalid && (v.enabled !== cur.enabled || v.mailbox_address.trim().toLowerCase() !== cur.mailbox_address
    || JSON.stringify(senders) !== JSON.stringify(cur.allowed_senders) || max !== cur.max_attachment_mb
    || v.reply_on_reject !== cur.reply_on_reject || v.quarantine_on_reject !== cur.quarantine_on_reject);
  return (
    <section className="card space-y-3 p-4" data-testid="page-email-inbox-settings">
      <h2 className="font-bold">{t('emailInbox.title')}</h2>
      <p className="text-sm text-mute">{t('emailInbox.note')}</p>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="email-inbox-enabled" checked={v.enabled} disabled={!cur.can_edit} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span className="font-semibold">{t('emailInbox.enabled')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('emailInbox.mailbox_address')}
        <input className="input mt-1 block w-80 max-w-full" dir="ltr" data-testid="email-inbox-mailbox" value={v.mailbox_address} disabled={!cur.can_edit} onChange={(e) => patch({ mailbox_address: e.target.value })} />
      </label>
      <p className="text-xs text-mute">{t('emailInbox.mailbox_address_hint')}</p>
      {v.mailbox_address.trim() !== '' && !mailOk && <p role="alert" className="text-sm text-lateInk">{t('emailInbox.mailbox_address_hint')}</p>}
      <label className="block text-sm font-semibold">{t('emailInbox.allowed_senders')}
        <textarea className="input mt-1 block w-80 max-w-full" rows={3} dir="ltr" data-testid="email-inbox-senders" value={v.allowed_senders} disabled={!cur.can_edit} onChange={(e) => patch({ allowed_senders: e.target.value })} />
      </label>
      <p className="text-xs text-mute">{t('emailInbox.allowed_senders_hint')}</p>
      {!senderOk && <p role="alert" className="text-sm text-lateInk">{t('emailInbox.allowed_senders_hint')}</p>}
      <label className="block w-40 text-sm font-semibold">{t('emailInbox.max_attachment_mb')}
        <input type="number" min={1} max={50} className="input mt-1 w-full" dir="ltr" data-testid="email-inbox-max-mb" value={v.max_attachment_mb} disabled={!cur.can_edit} onChange={(e) => patch({ max_attachment_mb: e.target.value })} />
      </label>
      <p className="text-xs text-mute">{t('emailInbox.max_attachment_hint')}</p>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="email-inbox-reply" checked={v.reply_on_reject} disabled={!cur.can_edit} onChange={(e) => patch({ reply_on_reject: e.target.checked })} />
        <span>{t('emailInbox.reply_on_reject')}</span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="email-inbox-quarantine" checked={v.quarantine_on_reject} disabled={!cur.can_edit} onChange={(e) => patch({ quarantine_on_reject: e.target.checked })} />
        <span>{t('emailInbox.quarantine_on_reject')}</span>
      </label>
      {cur.can_edit
        ? <button className="btn btn-accent" data-testid="email-inbox-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
        : <p className="text-sm text-mute" data-testid="email-inbox-readonly">{t('importsSettings.readonly')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="email-inbox-dialog" title={t('emailInbox.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, enabled: v.enabled, mailbox_address: v.mailbox_address.trim().toLowerCase(), allowed_senders: senders, max_attachment_mb: max, reply_on_reject: v.reply_on_reject, quarantine_on_reject: v.quarantine_on_reject, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('emailInbox.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
