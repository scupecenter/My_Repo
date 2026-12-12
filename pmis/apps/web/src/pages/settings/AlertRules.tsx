import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getAlertRuleLog, useAlertRules, useAlertRuleRuns, useCreateAlertRule, useUpdateAlertRule } from '@/api/settings';
import type { AlertRuleLog } from '@/api/settings';
import type { AlertRule, AlertRuleInput } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { alertRuleTargetHref } from '@/lib/alertRuleTargets';
import { fmtDateTime } from '@/lib/time';
import { QueryFallback } from '@/components/States';

/**
 * Settings, Alerts, Rules (admin only): the generic if/then alert rules (contract 0.15.242, migration 0342; item 13 of the 2026-11-27
 * improvement research). A rule notifies, and (migration 8201, GAP2-01) it can also run actions when it fires — email, webhook,
 * assign, transition (entry/review only), create and fill — each OFF by default until an admin enables it. The database owns the closed kinds,
 * params, audiences and templates; this screen only shapes the form and shows the field errors the database answers.
 */
interface Form {
  id: string | null;
  version: number;
  code: string;
  kind: string;
  register_key: string;
  date_field: string;
  state: string;
  days: string;
  field_code: string;
  type_code: string;
  repeat_weekly: boolean;
  min_rows: string;
  fail_values: string;
  snag_field: string;
  auto_snag: boolean;
  as_type: string;
  as_severity: string;
  as_scope: string;
  draft_pr: boolean;
  points: string;
  min_rej: string;
  factor: string;
  party_type: string;
  min_late_days: string;
  min_snags: string;
  audience: string;
  module: string;
  title_en: string;
  title_ar: string;
  body_en: string;
  body_ar: string;
  link: string;
  enabled: boolean;
  kpi: string;
  op: string;
  value: string;
  locked: boolean;
  act_email: boolean;
  act_webhook: boolean;
  act_assign: string;
  act_transition: '' | 'entry' | 'review';
  act_create: string;
  act_fill_field: string;
  act_fill_value: string;
}

const EMPTY: Form = {
  id: null, version: 0, code: '', kind: 'weekly_status_missing', register_key: '', date_field: '', state: '', days: '7', field_code: '', type_code: '', repeat_weekly: false, min_rows: '1', party_type: '', min_late_days: '1', min_snags: '1', fail_values: '', snag_field: '', auto_snag: false, as_type: '', as_severity: '', as_scope: 'CW', draft_pr: false, points: '2', min_rej: '3', factor: '2',
  audience: 'system_admin', module: '', title_en: '', title_ar: '', body_en: '', body_ar: '', link: '', enabled: true,
  kpi: '', op: 'above', value: '', locked: false, act_email: false, act_webhook: false, act_assign: '', act_transition: '', act_create: '', act_fill_field: '', act_fill_value: '',
};

const toForm = (r: AlertRule): Form => ({
  id: r.id, version: r.version, code: r.code, kind: r.kind,
  register_key: String(r.params.register_key ?? ''), date_field: String(r.params.date_field ?? ''), state: String(r.params.state ?? ''), days: String((r.kind === 'date_approaching' || r.kind === 'dlp_ending') ? (r.params.days_before ?? '7') : (r.params.days ?? '7')), field_code: String(r.params.field_code ?? ''), type_code: String(r.params.type_code ?? ''), min_rows: String(r.params.min_rows ?? '1'),
  fail_values: Array.isArray(r.params.fail_values) ? (r.params.fail_values as unknown[]).map(String).join(', ') : '', snag_field: String(r.params.snag_field ?? ''),
  auto_snag: typeof r.params.auto_snag === 'object' && r.params.auto_snag !== null,
  as_type: String((r.params.auto_snag as Record<string, unknown> | undefined)?.snag_type ?? ''), as_severity: String((r.params.auto_snag as Record<string, unknown> | undefined)?.severity ?? ''), as_scope: String((r.params.auto_snag as Record<string, unknown> | undefined)?.scope ?? 'CW'),
  draft_pr: r.params.draft_pr === true,
  points: String(r.params.points ?? '2'), min_rej: String(r.params.min_rejections ?? '3'), factor: String(r.params.factor ?? '2'),
  repeat_weekly: r.params.repeat_weekly === true, party_type: String(r.params.party_type ?? ''), min_late_days: String(r.params.min_late_days ?? '1'), min_snags: String(r.params.min_snags ?? '1'),
  audience: String(r.audience.type ?? 'system_admin'), module: String(r.audience.module ?? ''),
  title_en: r.title_en, title_ar: r.title_ar, body_en: r.body_en, body_ar: r.body_ar, link: r.link ?? '', enabled: r.enabled,
  kpi: String(r.params.kpi ?? ''), op: String(r.params.op ?? 'above'), value: r.params.value === undefined ? '' : String(r.params.value), locked: r.locked,
  act_email: (r.actions ?? []).some((a) => a.type === 'email'), act_webhook: (r.actions ?? []).some((a) => a.type === 'webhook'),
  act_assign: String((r.actions ?? []).find((a) => a.type === 'assign')?.user_id ?? ''),
  act_transition: (r.actions ?? []).find((a) => a.type === 'transition')?.to_state ?? '',
  act_create: String((r.actions ?? []).find((a) => a.type === 'create')?.register_key ?? ''),
  act_fill_field: String((r.actions ?? []).find((a) => a.type === 'fill')?.field ?? ''),
  act_fill_value: String((r.actions ?? []).find((a) => a.type === 'fill')?.value ?? ''),
});

const toBody = (f: Form): AlertRuleInput => ({
  code: f.code.trim(),
  kind: f.kind as AlertRuleInput['kind'],
  params: f.kind === 'record_idle' ? { register_key: f.register_key, state: f.state.trim(), days: Number(f.days) }
    : f.kind === 'sla_breach' ? { ...(f.party_type.trim() ? { party_type: f.party_type.trim() } : {}), min_late_days: Number(f.min_late_days), min_snags: Number(f.min_snags) }
    : (f.kind === 'link_orphans' || f.kind === 'link_empty' || f.kind === 'link_conflict') ? { ...(f.register_key ? { register_key: f.register_key } : {}), ...(f.register_key && f.field_code.trim() ? { field_code: f.field_code.trim() } : {}), min_rows: Number(f.min_rows) }
    : f.kind === 'company_doc_expiry' ? { ...(f.type_code.trim() ? { type_code: f.type_code.trim() } : {}), ...(f.days.trim() !== '' ? { days: Number(f.days) } : {}), ...(f.repeat_weekly ? { repeat_weekly: true } : {}) }
    : f.kind === 'stock_below_reorder' ? (f.draft_pr ? { draft_pr: true } : {})
    : f.kind === 'date_approaching' ? { register_key: f.register_key, date_field: f.date_field, days_before: Number(f.days) }
    : f.kind === 'region_progress_drop' ? { points: Number(f.points), days: Number(f.days) }
    : f.kind === 'stuck_site' ? { days: Number(f.days) }
    : f.kind === 'dlp_ending' ? { days_before: Number(f.days) }
    : f.kind === 'result_failed' ? { register_key: f.register_key, field_code: f.field_code.trim(), fail_values: f.fail_values.split(',').map((x) => x.trim()).filter(Boolean), ...(f.snag_field.trim() ? { snag_field: f.snag_field.trim() } : {}), ...(f.auto_snag ? { auto_snag: { snag_type: f.as_type.trim(), severity: f.as_severity.trim(), scope: f.as_scope } } : {}) }
    : f.kind === 'contractor_rejection_spike' ? { days: Number(f.days), min_rejections: Number(f.min_rej), factor: Number(f.factor) }
    : (f.kind === 'advance_unsettled' || f.kind === 'invoice_due_soon') && f.days.trim() !== '' ? { days: Number(f.days) }
    : f.kind === 'kpi_threshold' ? { kpi: f.kpi, op: f.op, value: Number(f.value) } : {},
  audience: f.audience === 'module' ? { type: 'module', module: f.module } : { type: 'system_admin' },
  title_en: f.title_en.trim(), title_ar: f.title_ar.trim(), body_en: f.body_en.trim(), body_ar: f.body_ar.trim(),
  link: f.link.trim() === '' ? null : f.link.trim(),
  enabled: f.enabled,
  locked: f.locked,
  actions: [...(f.act_email ? [{ type: 'email' as const }] : []), ...(f.act_webhook ? [{ type: 'webhook' as const }] : []),
    ...(f.act_assign.trim() ? [{ type: 'assign' as const, user_id: f.act_assign.trim() }] : []),
    ...(f.act_transition ? [{ type: 'transition' as const, to_state: f.act_transition }] : []),
    ...(f.act_create.trim() ? [{ type: 'create' as const, register_key: f.act_create.trim() }] : []),
    ...(f.act_fill_field.trim() ? [{ type: 'fill' as const, field: f.act_fill_field.trim(), value: f.act_fill_value }] : [])],
});

/**
 * AT-02 (deep review 2026-12-05): the firing journal of one rule, read from the existing log endpoint (GET
 * /settings/alert-rules/{id}/log, migration 1478 — the runs and firings of one rule, newest first). Each firing's target
 * links to the record or page it names (alertRuleTargetHref); a target that names nothing linkable stays plain text.
 * Read only: nothing is sent and no journal row is written.
 */
function RuleLog({ rule }: { rule: AlertRule }) {
  const { t, i18n } = useTranslation();
  const [log, setLog] = useState<AlertRuleLog | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    getAlertRuleLog(rule.id).then((l) => { if (live) setLog(l); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [rule.id]);
  if (failed) return <p role="alert" className="text-xs text-danger" data-testid={`ar-log-failed-${rule.code}`}>{t('alertRules.log_failed')}</p>;
  if (!log) return <p className="text-xs text-mute" data-testid={`ar-log-loading-${rule.code}`}>{t('alertRules.log_loading')}</p>;
  if (log.fires.length === 0) return <p className="text-xs text-mute" data-testid={`ar-log-empty-${rule.code}`}>{t('alertRules.log_empty')}</p>;
  return (
    <ul className="list-disc ps-4 text-xs" data-testid={`ar-log-out-${rule.code}`}>
      {log.fires.slice(0, 8).map((f) => {
        const href = alertRuleTargetHref(rule, f.target);
        return (
          <li key={`${f.period_key}-${f.target}`}>
            {fmtDateTime(f.fired_at, i18n.language)} · {f.period_key} · {href ? <Link className="underline" to={href}>{f.target}</Link> : f.target}
          </li>
        );
      })}
    </ul>
  );
}

export function AlertRules() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useAlertRules();
  const runs = useAlertRuleRuns();
  const [openLog, setOpenLog] = useState<string | null>(null);
  const create = useCreateAlertRule();
  const update = useUpdateAlertRule();
  const [f, setF] = useState<Form | null>(null);
  const [askReason, setAskReason] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-alert-rules"><QueryFallback queries={[q]} testid="ar-loading" /></section>;

  const { rules, catalogue } = q.data;
  // the runs endpoint returns the last 50 runs across all rules, newest first: the first row of a rule is its last run
  const lastRun = (id: string) => runs.data?.runs.find((x) => x.rule_id === id);
  const errs = fieldErrors(create.error ?? update.error);
  const busy = create.isPending || update.isPending;
  const v = f;
  const kindDef = catalogue.kinds.find((k) => k.kind === v?.kind);
  const bad = !v || v.code.trim().length < 2
    || (v.kind === 'record_idle' && (v.register_key === '' || v.state.trim() === '' || !/^[0-9]+$/.test(v.days) || Number(v.days) < 1 || Number(v.days) > 3650))
    || (v.kind === 'sla_breach' && (!/^[0-9]+$/.test(v.min_late_days) || Number(v.min_late_days) < 1 || Number(v.min_late_days) > 100000 || !/^[0-9]+$/.test(v.min_snags) || Number(v.min_snags) < 1 || Number(v.min_snags) > 100000))
    || ((v.kind === 'link_orphans' || v.kind === 'link_empty' || v.kind === 'link_conflict') && (!/^[0-9]+$/.test(v.min_rows) || Number(v.min_rows) < 1 || Number(v.min_rows) > 100000))
    || (v.kind === 'date_approaching' && (v.register_key === '' || v.date_field === '' || !/^[0-9]+$/.test(v.days) || Number(v.days) > 365))
    || (v.kind === 'region_progress_drop' && (v.points.trim() === '' || isNaN(Number(v.points)) || Number(v.points) < 0.1 || Number(v.points) > 100 || !/^[0-9]+$/.test(v.days) || Number(v.days) < 1 || Number(v.days) > 90))
    || (v.kind === 'company_doc_expiry' && v.days.trim() !== '' && (!/^[0-9]+$/.test(v.days) || Number(v.days) > 365))
    || (v.kind === 'dlp_ending' && (!/^[0-9]+$/.test(v.days) || Number(v.days) > 365))
    || (v.kind === 'result_failed' && (v.register_key === '' || v.field_code.trim() === '' || v.fail_values.split(',').map((x) => x.trim()).filter(Boolean).length === 0 || (v.auto_snag && (v.as_type.trim() === '' || v.as_severity.trim() === ''))))
    || (v.kind === 'stuck_site' && (!/^[0-9]+$/.test(v.days) || Number(v.days) < 1 || Number(v.days) > 365))
    || (v.kind === 'contractor_rejection_spike' && (!/^[0-9]+$/.test(v.days) || Number(v.days) < 1 || Number(v.days) > 90 || !/^[0-9]+$/.test(v.min_rej) || Number(v.min_rej) < 1 || Number(v.min_rej) > 1000 || v.factor.trim() === '' || isNaN(Number(v.factor)) || Number(v.factor) < 1 || Number(v.factor) > 100))
    || ((v.kind === 'advance_unsettled' || v.kind === 'invoice_due_soon') && v.days.trim() !== '' && (!/^[0-9]+$/.test(v.days) || Number(v.days) > 365 || (v.kind === 'advance_unsettled' && Number(v.days) < 1)))
    || (v.kind === 'kpi_threshold' && (v.kpi === '' || v.value.trim() === '' || isNaN(Number(v.value)) || Number(v.value) < 0 || Number(v.value) > 100000))
    || (v.audience === 'module' && v.module === '')
    || v.title_en.trim() === '' || v.title_ar.trim() === '' || v.body_en.trim() === '' || v.body_ar.trim() === '';
  const fe = (p: string) => errs[p] ? <p role="alert" className="text-xs text-lateInk">{t(`fieldError.${errs[p]}`, { defaultValue: errs[p] })}</p> : null;
  const save = (reason: string) => {
    if (!v) return;
    // on a field error the dialog closes so the error shows at its field in the form (a modal would hide it)
    if (v.id) update.mutate({ id: v.id, version: v.version, body: { ...toBody(v), reason } }, { onSuccess: () => { toast(t('settings.audited')); setAskReason(false); setF(null); }, onError: () => setAskReason(false) });
    else create.mutate({ ...toBody(v), reason }, { onSuccess: () => { toast(t('settings.audited')); setAskReason(false); setF(null); }, onError: () => setAskReason(false) });
  };
  return (
    <section className="card space-y-3 p-4" data-testid="page-alert-rules">
      <h2 className="font-bold">{t('alertRules.title')}</h2>
      <p className="text-sm text-mute">{t('alertRules.note')}</p>
      <table className="w-full text-sm">
        <thead><tr className="text-start text-mute">
          <th className="p-1 text-start">{t('alertRules.col_code')}</th>
          <th className="p-1 text-start">{t('alertRules.col_kind')}</th>
          <th className="p-1 text-start">{t('alertRules.col_title')}</th>
          <th className="p-1 text-start">{t('alertRules.col_enabled')}</th>
          <th className="p-1 text-start">{t('alertRules.col_locked')}</th>
          <th className="p-1 text-start">{t('alertRules.col_last_fired')}</th>
          <th className="p-1" />
        </tr></thead>
        <tbody>
          {rules.map((r) => {
            const run = lastRun(r.id);
            return (
              <Fragment key={r.id}>
                <tr className="border-t border-line" data-testid={`ar-row-${r.code}`}>
                  <td className="p-1 font-mono text-xs">{r.code}</td>
                  <td className="p-1">{t(`alertRules.kind_${r.kind}`)}</td>
                  <td className="p-1">{i18n.language === 'ar' ? r.title_ar : r.title_en}</td>
                  <td className="p-1">{r.enabled ? t('common.yes') : t('common.no')}</td>
                  <td className="p-1">{r.locked ? t('common.yes') : t('common.no')}</td>
                  <td className="p-1" data-testid={`ar-last-${r.code}`}>
                    {runs.isPending ? '…' : run ? t('alertRules.last_run', { at: fmtDateTime(run.run_at, i18n.language), count: run.fired }) : t('alertRules.never_run')}
                    {' '}
                    <button className="btn px-2 py-0.5 text-xs" data-testid={`ar-log-${r.code}`} onClick={() => setOpenLog(openLog === r.code ? null : r.code)}>
                      {openLog === r.code ? t('alertRules.log_hide') : t('alertRules.log')}
                    </button>
                  </td>
                  <td className="p-1"><button className="btn" data-testid={`ar-edit-${r.code}`} onClick={() => setF(toForm(r))}>{t('common.edit')}</button></td>
                </tr>
                {openLog === r.code && (
                  <tr className="border-t border-line">
                    <td colSpan={7} className="p-2"><RuleLog rule={r} /></td>
                  </tr>
                )}
              </Fragment>
            );
          })}
          {rules.length === 0 && <tr><td colSpan={7} className="p-2 text-center text-mute" data-testid="ar-empty">{t('alertRules.empty')}</td></tr>}
        </tbody>
      </table>
      {!v && <button className="btn btn-accent" data-testid="ar-new" onClick={() => setF(EMPTY)}>{t('alertRules.new')}</button>}
      {v && (
        <fieldset className="space-y-3 rounded border border-line p-3" data-testid="ar-form">
          <legend className="text-sm font-semibold">{v.id ? t('alertRules.edit') : t('alertRules.new')}</legend>
          <div className="flex flex-wrap gap-3">
            <label className="text-sm font-semibold">{t('alertRules.code')}
              <input className="input mt-1 font-normal" data-testid="ar-code" value={v.code} disabled={v.id !== null} onChange={(e) => setF({ ...v, code: e.target.value })} /></label>
            <label className="text-sm font-semibold">{t('alertRules.kind')}
              <select className="input mt-1 font-normal" data-testid="ar-kind" value={v.kind} disabled={v.id !== null}
                onChange={(e) => setF({ ...v, kind: e.target.value, days: e.target.value === 'company_doc_expiry' ? '' : e.target.value === 'stuck_site' ? '14' : e.target.value === 'dlp_ending' ? '30' : '7' })}>
                {catalogue.kinds.map((k) => <option key={k.kind} value={k.kind}>{t(`alertRules.kind_${k.kind}`)}</option>)}
              </select></label>
            <label className="text-sm font-semibold">{t('alertRules.audience')}
              <select className="input mt-1 font-normal" data-testid="ar-audience" value={v.audience} onChange={(e) => setF({ ...v, audience: e.target.value })}>
                <option value="system_admin">{t('alertRules.audience_system_admin')}</option>
                <option value="module">{t('alertRules.audience_module')}</option>
              </select></label>
            {v.audience === 'module' && (
              <label className="text-sm font-semibold">{t('alertRules.module')}
                <select className="input mt-1 font-normal" data-testid="ar-module" value={v.module} onChange={(e) => setF({ ...v, module: e.target.value })}>
                  <option value="">{t('registers.choose')}</option>
                  {catalogue.modules.map((m) => <option key={m.key} value={m.key}>{m.name_en}</option>)}
                </select></label>
            )}
          </div>
          {v.kind === 'record_idle' && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold">{t('alertRules.register')}
                <select className="input mt-1 font-normal" data-testid="ar-register" value={v.register_key} onChange={(e) => setF({ ...v, register_key: e.target.value })}>
                  <option value="">{t('registers.choose')}</option>
                  {catalogue.registers.map((r) => <option key={r.register_key} value={r.register_key}>{i18n.language === 'ar' && r.name_ar ? r.name_ar : r.name_en}</option>)}
                </select></label>
              <label className="text-sm font-semibold">{t('alertRules.state')}
                <input className="input mt-1 w-36 font-normal" data-testid="ar-state" value={v.state} onChange={(e) => setF({ ...v, state: e.target.value })} /></label>
              <label className="text-sm font-semibold">{t('alertRules.days')}
                <input type="number" min={1} max={3650} className="input mt-1 w-28 font-normal" data-testid="ar-days" value={v.days} onChange={(e) => setF({ ...v, days: e.target.value })} /></label>
            </div>
          )}
          {v.kind === 'date_approaching' && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold">{t('alertRules.register')}
                <select className="input mt-1 font-normal" data-testid="ar-register" value={v.register_key} onChange={(e) => setF({ ...v, register_key: e.target.value, date_field: '' })}>
                  <option value="">{t('registers.choose')}</option>
                  {catalogue.registers.filter((r) => (catalogue.date_fields ?? []).some((d) => d.register_key === r.register_key)).map((r) => <option key={r.register_key} value={r.register_key}>{i18n.language === 'ar' && r.name_ar ? r.name_ar : r.name_en}</option>)}
                </select></label>
              <label className="text-sm font-semibold">{t('alertRules.date_field')}
                <select className="input mt-1 font-normal" data-testid="ar-date-field" value={v.date_field} onChange={(e) => setF({ ...v, date_field: e.target.value })}>
                  <option value="">{t('registers.choose')}</option>
                  {(catalogue.date_fields ?? []).filter((d) => d.register_key === v.register_key).map((d) => <option key={d.code} value={d.code}>{i18n.language === 'ar' && d.label_ar ? d.label_ar : d.label_en}</option>)}
                </select></label>
              <label className="text-sm font-semibold">{t('alertRules.days_before')}
                <input type="number" min={0} max={365} className="input mt-1 w-28 font-normal" data-testid="ar-days" value={v.days} onChange={(e) => setF({ ...v, days: e.target.value })} /></label>
            </div>
          )}
          {(v.kind === 'advance_unsettled' || v.kind === 'invoice_due_soon') && (
            <label className="block text-sm font-semibold">{t('alertRules.days')}
              <input type="number" min={v.kind === 'advance_unsettled' ? 1 : 0} max={365} className="input mt-1 w-28 font-normal" data-testid="ar-days" placeholder={v.kind === 'advance_unsettled' ? t('alertRules.days_hub') : '7'} value={v.days} onChange={(e) => setF({ ...v, days: e.target.value })} /></label>
          )}
          {v.kind === 'sla_breach' && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold" title={t('alertRules.party_type_hint')}>{t('alertRules.party_type')}
                <input className="input mt-1 w-44 font-normal" dir="ltr" data-testid="ar-party-type" placeholder={t('alertRules.any_party')} value={v.party_type} onChange={(e) => setF({ ...v, party_type: e.target.value })} /></label>
              <label className="text-sm font-semibold" title={t('alertRules.min_late_days_hint')}>{t('alertRules.min_late_days')}
                <input type="number" min={1} max={100000} className="input mt-1 w-28 font-normal" data-testid="ar-min-late-days" value={v.min_late_days} onChange={(e) => setF({ ...v, min_late_days: e.target.value })} /></label>
              <label className="text-sm font-semibold" title={t('alertRules.min_snags_hint')}>{t('alertRules.min_snags')}
                <input type="number" min={1} max={100000} className="input mt-1 w-28 font-normal" data-testid="ar-min-snags" value={v.min_snags} onChange={(e) => setF({ ...v, min_snags: e.target.value })} /></label>
            </div>
          )}
          {v.kind === 'company_doc_expiry' && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold">{t('alertRules.doc_type')}
                <input className="input mt-1 w-48 font-normal" dir="ltr" data-testid="ar-type-code" placeholder={t('alertRules.any_doc_type')} value={v.type_code} onChange={(e) => setF({ ...v, type_code: e.target.value })} /></label>
              <label className="text-sm font-semibold">{t('alertRules.days')}
                <input type="number" min={0} max={365} className="input mt-1 w-28 font-normal" data-testid="ar-days" placeholder={t('alertRules.days_type_lead')} value={v.days} onChange={(e) => setF({ ...v, days: e.target.value })} /></label>
              <label className="flex items-center gap-2 text-sm font-semibold" title={t('alertRules.repeat_weekly_hint')}>
                <input type="checkbox" data-testid="ar-repeat-weekly" checked={v.repeat_weekly} onChange={(e) => setF({ ...v, repeat_weekly: e.target.checked })} />{t('alertRules.repeat_weekly')}</label>
            </div>
          )}
          {(v.kind === 'link_orphans' || v.kind === 'link_empty' || v.kind === 'link_conflict') && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold">{t('alertRules.register')}
                <select className="input mt-1 font-normal" data-testid="ar-register" value={v.register_key} onChange={(e) => setF({ ...v, register_key: e.target.value, field_code: '' })}>
                  <option value="">{t('alertRules.any_link')}</option>
                  {catalogue.registers.map((r) => <option key={r.register_key} value={r.register_key}>{i18n.language === 'ar' && r.name_ar ? r.name_ar : r.name_en}</option>)}
                </select></label>
              {v.register_key !== '' && (
                <label className="text-sm font-semibold">{t('alertRules.field_code')}
                  <input className="input mt-1 w-44 font-normal" dir="ltr" data-testid="ar-field-code" value={v.field_code} onChange={(e) => setF({ ...v, field_code: e.target.value })} /></label>
              )}
              <label className="text-sm font-semibold">{t('alertRules.min_rows')}
                <input type="number" min={1} max={100000} className="input mt-1 w-28 font-normal" data-testid="ar-min-rows" value={v.min_rows} onChange={(e) => setF({ ...v, min_rows: e.target.value })} /></label>
            </div>
          )}
          {v.kind === 'stock_below_reorder' && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" data-testid="ar-draft-pr" checked={v.draft_pr} onChange={(e) => setF({ ...v, draft_pr: e.target.checked })} />
              <span><span className="font-semibold">{t('alertRules.draft_pr')}</span><span className="block text-xs text-mute">{t('alertRules.draft_pr_help')}</span></span>
            </label>
          )}
          {v.kind === 'region_progress_drop' && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold" title={t('alertRules.points_hint')}>{t('alertRules.points')}
                <input type="number" min={0.1} max={100} step="any" className="input mt-1 w-28 font-normal" data-testid="ar-points" value={v.points} onChange={(e) => setF({ ...v, points: e.target.value })} /></label>
              <label className="text-sm font-semibold" title={t('alertRules.window_hint')}>{t('alertRules.window_days')}
                <input type="number" min={1} max={90} className="input mt-1 w-28 font-normal" data-testid="ar-days" value={v.days} onChange={(e) => setF({ ...v, days: e.target.value })} /></label>
            </div>
          )}
          {v.kind === 'dlp_ending' && (
            <label className="block text-sm font-semibold" title={t('alertRules.dlp_hint')}>{t('alertRules.dlp_days')}
              <input type="number" min={0} max={365} className="input mt-1 w-28 font-normal" data-testid="ar-days" value={v.days} onChange={(e) => setF({ ...v, days: e.target.value })} /></label>
          )}
          {v.kind === 'result_failed' && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold">{t('alertRules.register')}
                <select className="input mt-1 font-normal" data-testid="ar-register" value={v.register_key} onChange={(e) => setF({ ...v, register_key: e.target.value })}>
                  <option value="" />
                  {catalogue.registers.map((r) => <option key={r.register_key} value={r.register_key}>{i18n.language === 'ar' && r.name_ar ? r.name_ar : r.name_en}</option>)}
                </select></label>
              <label className="text-sm font-semibold">{t('alertRules.result_field')}
                <input className="input mt-1 w-40 font-normal" dir="ltr" data-testid="ar-field-code" value={v.field_code} onChange={(e) => setF({ ...v, field_code: e.target.value })} /></label>
              <label className="text-sm font-semibold" title={t('alertRules.fail_values_hint')}>{t('alertRules.fail_values')}
                <input className="input mt-1 w-48 font-normal" dir="ltr" data-testid="ar-fail-values" value={v.fail_values} onChange={(e) => setF({ ...v, fail_values: e.target.value })} /></label>
              <label className="text-sm font-semibold" title={t('alertRules.snag_field_hint')}>{t('alertRules.snag_field')}
                <input className="input mt-1 w-40 font-normal" dir="ltr" data-testid="ar-snag-field" value={v.snag_field} onChange={(e) => setF({ ...v, snag_field: e.target.value })} /></label>
              <div className="basis-full" data-testid="ar-auto-snag-box">
                <label className="flex items-center gap-2 text-sm font-semibold" title={t('alertRules.auto_snag_hint')}>
                  <input type="checkbox" data-testid="ar-auto-snag" checked={v.auto_snag} onChange={(e) => setF({ ...v, auto_snag: e.target.checked })} />{t('alertRules.auto_snag')}</label>
                {v.auto_snag && (
                  <div className="mt-2 flex flex-wrap gap-3">
                    <label className="text-sm font-semibold">{t('alertRules.auto_snag_type')}
                      <input className="input mt-1 w-40 font-normal" dir="ltr" data-testid="ar-as-type" value={v.as_type} onChange={(e) => setF({ ...v, as_type: e.target.value })} /></label>
                    <label className="text-sm font-semibold">{t('alertRules.auto_snag_severity')}
                      <input className="input mt-1 w-40 font-normal" dir="ltr" data-testid="ar-as-severity" value={v.as_severity} onChange={(e) => setF({ ...v, as_severity: e.target.value })} /></label>
                    <label className="text-sm font-semibold">{t('alertRules.auto_snag_scope')}
                      <select className="input mt-1 font-normal" data-testid="ar-as-scope" value={v.as_scope} onChange={(e) => setF({ ...v, as_scope: e.target.value })}>
                        <option value="CW">CW</option><option value="TE">TE</option></select></label>
                    <p className="basis-full text-sm text-mute" data-testid="ar-auto-snag-note">{t('alertRules.auto_snag_note')}</p>
                  </div>
                )}
              </div>
            </div>
          )}
          {v.kind === 'stuck_site' && (
            <label className="block text-sm font-semibold" title={t('alertRules.idle_hint')}>{t('alertRules.idle_days')}
              <input type="number" min={1} max={365} className="input mt-1 w-28 font-normal" data-testid="ar-days" value={v.days} onChange={(e) => setF({ ...v, days: e.target.value })} /></label>
          )}
          {v.kind === 'contractor_rejection_spike' && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold" title={t('alertRules.window_hint')}>{t('alertRules.window_days')}
                <input type="number" min={1} max={90} className="input mt-1 w-28 font-normal" data-testid="ar-days" value={v.days} onChange={(e) => setF({ ...v, days: e.target.value })} /></label>
              <label className="text-sm font-semibold" title={t('alertRules.min_rej_hint')}>{t('alertRules.min_rej')}
                <input type="number" min={1} max={1000} className="input mt-1 w-28 font-normal" data-testid="ar-min-rej" value={v.min_rej} onChange={(e) => setF({ ...v, min_rej: e.target.value })} /></label>
              <label className="text-sm font-semibold" title={t('alertRules.factor_hint')}>{t('alertRules.factor')}
                <input type="number" min={1} max={100} step="any" className="input mt-1 w-28 font-normal" data-testid="ar-factor" value={v.factor} onChange={(e) => setF({ ...v, factor: e.target.value })} /></label>
            </div>
          )}
          {v.kind === 'kpi_threshold' && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold">{t('alertRules.kpi')}
                <select className="input mt-1 font-normal" data-testid="ar-kpi" value={v.kpi} onChange={(e) => setF({ ...v, kpi: e.target.value })}>
                  <option value="">{t('registers.choose')}</option>
                  {catalogue.kpis.map((k) => <option key={k.code} value={k.code}>{i18n.language === 'ar' ? k.label_ar : k.label_en} ({k.unit})</option>)}
                </select></label>
              <label className="text-sm font-semibold">{t('alertRules.op')}
                <select className="input mt-1 font-normal" data-testid="ar-op" value={v.op} onChange={(e) => setF({ ...v, op: e.target.value })}>
                  <option value="above">{t('alertRules.op_above')}</option>
                  <option value="below">{t('alertRules.op_below')}</option>
                </select></label>
              <label className="text-sm font-semibold">{t('alertRules.value')}
                <input type="number" min={0} max={100000} step="any" className="input mt-1 w-28 font-normal" data-testid="ar-value" value={v.value} onChange={(e) => setF({ ...v, value: e.target.value })} /></label>
            </div>
          )}
          {kindDef && <p className="text-xs text-mute">{t(`alertRules.kind_${v.kind}_help`)}</p>}
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-sm font-semibold">{t('alertRules.title_en')}
              <input className="input mt-1 font-normal" data-testid="ar-title_en" dir="ltr" value={v.title_en} onChange={(e) => setF({ ...v, title_en: e.target.value })} /></label>
            <label className="text-sm font-semibold">{t('alertRules.title_ar')}
              <input className="input mt-1 font-normal" data-testid="ar-title_ar" dir="rtl" value={v.title_ar} onChange={(e) => setF({ ...v, title_ar: e.target.value })} /></label>
            <label className="text-sm font-semibold">{t('alertRules.body_en')}
              <textarea className="input mt-1 font-normal" rows={2} data-testid="ar-body_en" dir="ltr" value={v.body_en} onChange={(e) => setF({ ...v, body_en: e.target.value })} /></label>
            <label className="text-sm font-semibold">{t('alertRules.body_ar')}
              <textarea className="input mt-1 font-normal" rows={2} data-testid="ar-body_ar" dir="rtl" value={v.body_ar} onChange={(e) => setF({ ...v, body_ar: e.target.value })} /></label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-sm font-semibold">{t('alertRules.link')}
              <input className="input mt-1 w-64 font-normal" data-testid="ar-link" dir="ltr" placeholder="/registers/issues" value={v.link} onChange={(e) => setF({ ...v, link: e.target.value })} /></label>
            <label className="mt-5 flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid="ar-enabled" checked={v.enabled} onChange={(e) => setF({ ...v, enabled: e.target.checked })} />{t('alertRules.enabled')}</label>
            <label className="mt-5 flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid="ar-locked" checked={v.locked} onChange={(e) => setF({ ...v, locked: e.target.checked })} />{t('alertRules.locked')}</label>
          </div>
          <fieldset className="rounded border border-line p-2" data-testid="ar-actions">
            <legend className="px-1 text-sm font-semibold">{t('alertRules.actions_title')}</legend>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" data-testid="ar-act-email" checked={v.act_email} onChange={(e) => setF({ ...v, act_email: e.target.checked })} />{t('alertRules.action_email')}</label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" data-testid="ar-act-webhook" checked={v.act_webhook} onChange={(e) => setF({ ...v, act_webhook: e.target.checked })} />{t('alertRules.action_webhook')}</label>
            </div>
            <div className="mt-2 grid gap-2 md:grid-cols-2">
              <label className="text-sm">{t('alertRules.action_assign')}
                <input className="input mt-1 font-normal" data-testid="ar-act-assign" dir="ltr" value={v.act_assign} onChange={(e) => setF({ ...v, act_assign: e.target.value })} /></label>
              <label className="text-sm">{t('alertRules.action_transition')}
                <select className="input mt-1 font-normal" data-testid="ar-act-transition" value={v.act_transition} onChange={(e) => setF({ ...v, act_transition: e.target.value as '' | 'entry' | 'review' })}>
                  <option value="">{t('alertRules.action_none')}</option><option value="entry">entry</option><option value="review">review</option>
                </select></label>
              <label className="text-sm">{t('alertRules.action_create')}
                <input className="input mt-1 font-normal" data-testid="ar-act-create" dir="ltr" value={v.act_create} onChange={(e) => setF({ ...v, act_create: e.target.value })} /></label>
              <label className="text-sm">{t('alertRules.action_fill')}
                <span className="mt-1 flex gap-1">
                  <input className="input font-normal" data-testid="ar-act-fill-field" dir="ltr" value={v.act_fill_field} onChange={(e) => setF({ ...v, act_fill_field: e.target.value })} />
                  <input className="input font-normal" data-testid="ar-act-fill-value" value={v.act_fill_value} onChange={(e) => setF({ ...v, act_fill_value: e.target.value })} />
                </span></label>
            </div>
            <p className="mt-1 text-xs text-mute">{t('alertRules.actions_note')}</p>
          </fieldset>
          {['/actions', '/code', '/kind', '/params/register_key', '/params/date_field', '/params/days_before', '/params/state', '/params/days', '/params/field_code', '/params/min_rows', '/params/party_type', '/params/min_late_days', '/params/min_snags', '/params/points', '/params/min_rejections', '/params/factor', '/params/kpi', '/params/op', '/params/value', '/audience', '/title_en', '/title_ar', '/body_en', '/body_ar', '/link', '/locked'].map((p) => <span key={p}>{fe(p)}</span>)}
          <div className="flex gap-2">
            <button className="btn btn-accent" data-testid="ar-save" disabled={bad || busy} onClick={() => setAskReason(true)}>{t('common.save')}</button>
            <button className="btn" data-testid="ar-cancel" onClick={() => setF(null)}>{t('common.cancel')}</button>
          </div>
        </fieldset>
      )}
      {askReason && (
        <FormDialog open onClose={() => setAskReason(false)} testid="ar-dialog" title={t('alertRules.title')} busy={busy}
          error={(create.isError || update.isError) && !Object.keys(errs).length ? errText((create.error ?? update.error)!, t) : null}
          onSubmit={save} />
      )}
    </section>
  );
}
