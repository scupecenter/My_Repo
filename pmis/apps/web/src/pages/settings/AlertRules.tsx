import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getAlertRuleLog, getDeviationScope, useAlertRules, useAlertRuleRuns, useCreateAlertRule, useDeleteAlertRule, useSaveDeviationScope, useTestDeviationAlert, useUpdateAlertRule, type DeviationAlertScope } from '@/api/settings';
import type { AlertRuleLog } from '@/api/settings';
import type { AlertRule, AlertRuleInput } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { SwitchRow } from '@/components/SwitchRow';
import { SaveModelNote } from '@/components/SaveModelNote';
import { useToast } from '@/components/Toast';
import { fieldErrors, fieldErrorId } from '@/lib/fields';
import { alertRuleTargetHref } from '@/lib/alertRuleTargets';
import { fmtDateTime } from '@/lib/time';
import { QueryFallback } from '@/components/States';
import { Select } from '@/components/ui/Select';

/**
 * Settings, Alerts, Rules (admin only): the generic if/then alert rules (contract 0.15.242, migration 0342; item 13 of the 2026-11-27
 * improvement research). NOTIFICATIONS ONLY: a rule never changes a record, a state or a holder. The database owns the closed kinds,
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
  overdue_days: string;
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
  od_late: string;
  od_repeat: string;
  od_holders: boolean;
}

const EMPTY: Form = {
  id: null, version: 0, code: '', kind: 'weekly_status_missing', register_key: '', date_field: '', state: '', days: '7', field_code: '', type_code: '', repeat_weekly: false, min_rows: '1', overdue_days: '0', party_type: '', min_late_days: '1', min_snags: '1', fail_values: '', snag_field: '', auto_snag: false, as_type: '', as_severity: '', as_scope: 'CW', draft_pr: false, points: '2', min_rej: '3', factor: '2',
  audience: 'system_admin', module: '', title_en: '', title_ar: '', body_en: '', body_ar: '', link: '', enabled: true,
  kpi: '', op: 'above', value: '', locked: false, od_late: '1', od_repeat: '7', od_holders: true,
};

const toForm = (r: AlertRule): Form => ({
  id: r.id, version: r.version, code: r.code, kind: r.kind,
  register_key: String(r.params.register_key ?? ''), date_field: String(r.params.date_field ?? ''), state: String(r.params.state ?? ''), days: String((r.kind === 'date_approaching' || r.kind === 'dlp_ending') ? (r.params.days_before ?? '7') : (r.params.days ?? '7')), field_code: String(r.params.field_code ?? ''), type_code: String(r.params.type_code ?? ''), min_rows: String(r.params.min_rows ?? r.params.min_sites ?? '1'), overdue_days: String(r.params.overdue_days ?? '0'),
  fail_values: Array.isArray(r.params.fail_values) ? (r.params.fail_values as unknown[]).map(String).join(', ') : '', snag_field: String(r.params.snag_field ?? ''),
  auto_snag: typeof r.params.auto_snag === 'object' && r.params.auto_snag !== null,
  as_type: String((r.params.auto_snag as Record<string, unknown> | undefined)?.snag_type ?? ''), as_severity: String((r.params.auto_snag as Record<string, unknown> | undefined)?.severity ?? ''), as_scope: String((r.params.auto_snag as Record<string, unknown> | undefined)?.scope ?? 'CW'),
  draft_pr: r.params.draft_pr === true,
  points: String(r.params.points ?? '2'), min_rej: String(r.params.min_rejections ?? '3'), factor: String(r.params.factor ?? '2'),
  repeat_weekly: r.params.repeat_weekly === true, party_type: String(r.params.party_type ?? ''), min_late_days: String(r.params.min_late_days ?? '1'), min_snags: String(r.params.min_snags ?? '1'),
  audience: String(r.audience.type ?? 'system_admin'), module: String(r.audience.module ?? ''),
  title_en: r.title_en, title_ar: r.title_ar, body_en: r.body_en, body_ar: r.body_ar, link: r.link ?? '', enabled: r.enabled,
  kpi: String(r.params.kpi ?? ''), op: String(r.params.op ?? 'above'), value: r.params.value === undefined ? '' : String(r.params.value), locked: r.locked,
  od_late: String(r.params.days_late ?? '1'), od_repeat: String(r.params.repeat_days ?? '7'), od_holders: r.params.holders !== false,
});

const toBody = (f: Form): AlertRuleInput => ({
  code: f.code.trim(),
  kind: f.kind as AlertRuleInput['kind'],
  params: f.kind === 'record_idle' ? { register_key: f.register_key, state: f.state.trim(), days: Number(f.days) }
    : f.kind === 'sla_breach' ? { ...(f.party_type.trim() ? { party_type: f.party_type.trim() } : {}), min_late_days: Number(f.min_late_days), min_snags: Number(f.min_snags) }
    : (f.kind === 'link_orphans' || f.kind === 'link_empty' || f.kind === 'link_conflict') ? { ...(f.register_key ? { register_key: f.register_key } : {}), ...(f.register_key && f.field_code.trim() ? { field_code: f.field_code.trim() } : {}), min_rows: Number(f.min_rows) }
    : f.kind === 'data_gaps' ? { min_sites: Number(f.min_rows) }
    : f.kind === 'company_doc_expiry' ? { ...(f.type_code.trim() ? { type_code: f.type_code.trim() } : {}), ...(f.days.trim() !== '' ? { days: Number(f.days) } : {}), ...(f.repeat_weekly ? { repeat_weekly: true } : {}) }
    : f.kind === 'stock_below_reorder' ? (f.draft_pr ? { draft_pr: true } : {})
    : f.kind === 'date_approaching' ? { register_key: f.register_key, date_field: f.date_field, days_before: Number(f.days), ...(Number(f.overdue_days) > 0 ? { overdue_days: Number(f.overdue_days) } : {}) }
    : f.kind === 'region_progress_drop' ? { points: Number(f.points), days: Number(f.days) }
    : f.kind === 'stuck_site' ? { days: Number(f.days) }
    : f.kind === 'task_overdue' ? { days_late: Number(f.od_late), repeat_days: Number(f.od_repeat), holders: f.od_holders }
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


const DEVIATION_KINDS = ['report_threshold', 'pmo_evm_variance', 'pmo_risk_threshold', 'pmo_gate_due', 'pmo_benefits_review_due', 'pmo_budget_overrun', 'pmo_capacity_crisis'];

/** DIRECT-ACT-49 (9995): explicit project scope, exception-report link, central-matrix type, test alert and delete for one deviation rule. No channel secret field exists here. */
function DeviationPanel({ rule }: { rule: AlertRule }) {
  const { t } = useTranslation();
  const toast = useToast();
  const saveScope = useSaveDeviationScope();
  const testAlert = useTestDeviationAlert();
  const deleteRule = useDeleteAlertRule();
  const [scope, setScope] = useState<DeviationAlertScope | null>(null);
  const [projectId, setProjectId] = useState('');
  const [reportKey, setReportKey] = useState('exception');
  const [notifType, setNotifType] = useState('alert_rule');
  const [reason, setReason] = useState('');
  useEffect(() => { let live = true; getDeviationScope(rule.id).then((sc) => { if (!live) return; setScope(sc); setProjectId(sc.project_id ?? ''); setReportKey(sc.exception_report_key); setNotifType(sc.notification_type); }).catch(() => undefined); return () => { live = false; }; }, [rule.id]);
  const ready = reason.trim().length >= 3;
  return (
    <div className="space-y-2 rounded border border-line p-3" data-testid={`ar-deviation-${rule.code}`}>
      <div className="font-semibold">{t('alertRules.deviation_title')}</div>
      <p className="text-mute">{t('alertRules.deviation_note')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm font-semibold">{t('alertRules.deviation_project')}
          <input className="input mt-1 font-normal" dir="ltr" data-testid={`ar-dev-project-${rule.code}`} value={projectId} onChange={(e) => setProjectId(e.target.value)} placeholder={t('alertRules.deviation_project_hint')} /></label>
        <label className="text-sm font-semibold">{t('alertRules.deviation_report')}
          <input className="input mt-1 font-normal" dir="ltr" data-testid={`ar-dev-report-${rule.code}`} value={reportKey} onChange={(e) => setReportKey(e.target.value)} /></label>
        <label className="text-sm font-semibold">{t('alertRules.deviation_type')}
          <input className="input mt-1 font-normal" dir="ltr" data-testid={`ar-dev-type-${rule.code}`} value={notifType} onChange={(e) => setNotifType(e.target.value)} /></label>
        <label className="text-sm font-semibold">{t('alertRules.deviation_reason')}
          <input className="input mt-1 font-normal" maxLength={1000} data-testid={`ar-dev-reason-${rule.code}`} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      </div>
      {scope?.link && <p className="text-sm"><Link className="underline" to={scope.link} data-testid={`ar-dev-link-${rule.code}`}>{t('alertRules.deviation_open_report')}</Link></p>}
      {scope?.last_test_status && <p className="text-sm" data-testid={`ar-dev-last-test-${rule.code}`}>{t('alertRules.deviation_last_test', { status: scope.last_test_status })}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" disabled={!ready || saveScope.isPending} data-testid={`ar-dev-save-${rule.code}`}
          onClick={() => saveScope.mutate({ id: rule.id, project_id: projectId.trim() || null, exception_report_key: reportKey.trim(), notification_type: notifType.trim(), reason: reason.trim() }, { onSuccess: (sc) => { setScope(sc); toast(t('settings.audited')); } })}>{t('alertRules.deviation_save')}</button>
        <button type="button" className="btn" disabled={!ready || testAlert.isPending} data-testid={`ar-dev-test-${rule.code}`}
          onClick={() => testAlert.mutate({ id: rule.id, reason: reason.trim() }, { onSuccess: (r) => { setScope(r); toast(t('alertRules.deviation_test_done', { status: r.test_status })); } })}>{t('alertRules.deviation_test')}</button>
        <button type="button" className="btn" disabled={!ready || deleteRule.isPending} data-testid={`ar-dev-delete-${rule.code}`}
          onClick={() => { if (window.confirm(t('alertRules.deviation_delete_confirm'))) deleteRule.mutate({ id: rule.id, reason: reason.trim() }, { onSuccess: () => toast(t('alertRules.deviation_deleted')) }); }}>{t('alertRules.deviation_delete')}</button>
      </div>
      {(saveScope.error || testAlert.error || deleteRule.error) && <p className="text-bad">{errText(saveScope.error ?? testAlert.error ?? deleteRule.error, t)}</p>}
    </div>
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
  // a report/PMO kind whose source has not landed is visibly awaiting its source, never a silent skip
  const sourceState = new Map((q.data.source_states ?? []).map((s) => [s.kind, s.state]));
  const awaitingKinds = [...sourceState.entries()].filter(([, st]) => st === 'awaiting_source').map(([k]) => k);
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
    || (v.kind === 'data_gaps' && (!/^[0-9]+$/.test(v.min_rows) || Number(v.min_rows) < 1))
    || (v.kind === 'date_approaching' && (v.register_key === '' || v.date_field === '' || !/^[0-9]+$/.test(v.days) || Number(v.days) > 365))
    || (v.kind === 'region_progress_drop' && (v.points.trim() === '' || Number.isNaN(Number(v.points)) || Number(v.points) < 0.1 || Number(v.points) > 100 || !/^[0-9]+$/.test(v.days) || Number(v.days) < 1 || Number(v.days) > 90))
    || (v.kind === 'company_doc_expiry' && v.days.trim() !== '' && (!/^[0-9]+$/.test(v.days) || Number(v.days) > 365))
    || (v.kind === 'dlp_ending' && (!/^[0-9]+$/.test(v.days) || Number(v.days) > 365))
    || (v.kind === 'result_failed' && (v.register_key === '' || v.field_code.trim() === '' || v.fail_values.split(',').map((x) => x.trim()).filter(Boolean).length === 0 || (v.auto_snag && (v.as_type.trim() === '' || v.as_severity.trim() === ''))))
    || (v.kind === 'task_overdue' && (!/^[0-9]+$/.test(v.od_late) || Number(v.od_late) > 365 || !/^[0-9]+$/.test(v.od_repeat) || Number(v.od_repeat) < 1 || Number(v.od_repeat) > 60))
    || (v.kind === 'stuck_site' && (!/^[0-9]+$/.test(v.days) || Number(v.days) < 1 || Number(v.days) > 365))
    || (v.kind === 'contractor_rejection_spike' && (!/^[0-9]+$/.test(v.days) || Number(v.days) < 1 || Number(v.days) > 90 || !/^[0-9]+$/.test(v.min_rej) || Number(v.min_rej) < 1 || Number(v.min_rej) > 1000 || v.factor.trim() === '' || Number.isNaN(Number(v.factor)) || Number(v.factor) < 1 || Number(v.factor) > 100))
    || ((v.kind === 'advance_unsettled' || v.kind === 'invoice_due_soon') && v.days.trim() !== '' && (!/^[0-9]+$/.test(v.days) || Number(v.days) > 365 || (v.kind === 'advance_unsettled' && Number(v.days) < 1)))
    || (v.kind === 'kpi_threshold' && (v.kpi === '' || v.value.trim() === '' || Number.isNaN(Number(v.value)) || Number(v.value) < 0 || Number(v.value) > 100000))
    || (v.audience === 'module' && v.module === '')
    || v.title_en.trim() === '' || v.title_ar.trim() === '' || v.body_en.trim() === '' || v.body_ar.trim() === '';
  const fe = (p: string) => errs[p] ? <p role="alert" id={fieldErrorId(p)} className="text-xs text-lateInk">{t(`fieldError.${errs[p]}`, { defaultValue: errs[p] })}</p> : null;
  const save = (reason: string) => {
    if (!v) return;
    // on a field error the dialog closes so the error shows at its field in the form (a modal would hide it)
    if (v.id) update.mutate({ id: v.id, version: v.version, body: { ...toBody(v), reason } }, { onSuccess: () => { toast(t('settings.audited')); setAskReason(false); setF(null); }, onError: () => setAskReason(false) });
    else create.mutate({ ...toBody(v), reason }, { onSuccess: () => { toast(t('settings.audited')); setAskReason(false); setF(null); }, onError: () => setAskReason(false) });
  };
  return (
    <section className="card space-y-3 p-4" data-testid="page-alert-rules">
      <h2 className="font-bold">{t('alertRules.title')}</h2>
      <SaveModelNote model="button" />
      <p className="text-sm text-mute">{t('alertRules.note')}</p>
      {awaitingKinds.length > 0 && (
        <p className="text-sm text-lateInk" data-testid="ar-awaiting-source">
          {t('alertRules.awaiting_source_note', { kinds: awaitingKinds.map((k) => t(`alertRules.kind_${k}`, { defaultValue: k })).join(', ') })}
        </p>
      )}
      <table className="w-full text-sm">
        <caption className="sr-only">{t('alertRules.title')}</caption>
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
                  <td className="p-1">
                    {t(`alertRules.kind_${r.kind}`)}
                    {sourceState.get(r.kind) === 'awaiting_source' && (
                      <span className="chip ms-2" data-testid={`ar-awaiting-${r.code}`}>{t('alertRules.awaiting_source')}</span>
                    )}
                  </td>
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
                    <td colSpan={7} className="space-y-2 p-2"><RuleLog rule={r} />{DEVIATION_KINDS.includes(r.kind) && <DeviationPanel rule={r} />}</td>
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
              <Select className="input mt-1 font-normal" data-testid="ar-kind" value={v.kind} disabled={v.id !== null}
                onChange={(e) => setF({ ...v, kind: e.target.value, days: e.target.value === 'company_doc_expiry' ? '' : e.target.value === 'stuck_site' ? '14' : e.target.value === 'dlp_ending' ? '30' : '7' })}>
                {catalogue.kinds.map((k) => <option key={k.kind} value={k.kind}>{t(`alertRules.kind_${k.kind}`)}</option>)}
              </Select></label>
            <label className="text-sm font-semibold">{t('alertRules.audience')}
              <Select className="input mt-1 font-normal" data-testid="ar-audience" value={v.audience} onChange={(e) => setF({ ...v, audience: e.target.value })}>
                <option value="system_admin">{t('alertRules.audience_system_admin')}</option>
                <option value="module">{t('alertRules.audience_module')}</option>
              </Select></label>
            {v.audience === 'module' && (
              <label className="text-sm font-semibold">{t('alertRules.module')}
                <Select className="input mt-1 font-normal" data-testid="ar-module" value={v.module} onChange={(e) => setF({ ...v, module: e.target.value })}>
                  <option value="">{t('registers.choose')}</option>
                  {catalogue.modules.map((m) => <option key={m.key} value={m.key}>{m.name_en}</option>)}
                </Select></label>
            )}
          </div>
          {v.kind === 'record_idle' && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold">{t('alertRules.register')}
                <Select className="input mt-1 font-normal" data-testid="ar-register" value={v.register_key} onChange={(e) => setF({ ...v, register_key: e.target.value })}>
                  <option value="">{t('registers.choose')}</option>
                  {catalogue.registers.map((r) => <option key={r.register_key} value={r.register_key}>{i18n.language === 'ar' && r.name_ar ? r.name_ar : r.name_en}</option>)}
                </Select></label>
              <label className="text-sm font-semibold">{t('alertRules.state')}
                <input className="input mt-1 w-36 font-normal" data-testid="ar-state" value={v.state} onChange={(e) => setF({ ...v, state: e.target.value })} /></label>
              <label className="text-sm font-semibold">{t('alertRules.days')}
                <input type="number" min={1} max={3650} className="input mt-1 w-28 font-normal" data-testid="ar-days" value={v.days} onChange={(e) => setF({ ...v, days: e.target.value })} /></label>
            </div>
          )}
          {v.kind === 'date_approaching' && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold">{t('alertRules.register')}
                <Select className="input mt-1 font-normal" data-testid="ar-register" value={v.register_key} onChange={(e) => setF({ ...v, register_key: e.target.value, date_field: '' })}>
                  <option value="">{t('registers.choose')}</option>
                  {catalogue.registers.filter((r) => (catalogue.date_fields ?? []).some((d) => d.register_key === r.register_key)).map((r) => <option key={r.register_key} value={r.register_key}>{i18n.language === 'ar' && r.name_ar ? r.name_ar : r.name_en}</option>)}
                </Select></label>
              <label className="text-sm font-semibold">{t('alertRules.date_field')}
                <Select className="input mt-1 font-normal" data-testid="ar-date-field" value={v.date_field} onChange={(e) => setF({ ...v, date_field: e.target.value })}>
                  <option value="">{t('registers.choose')}</option>
                  {(catalogue.date_fields ?? []).filter((d) => d.register_key === v.register_key).map((d) => <option key={d.code} value={d.code}>{i18n.language === 'ar' && d.label_ar ? d.label_ar : d.label_en}</option>)}
                </Select></label>
              <label className="text-sm font-semibold">{t('alertRules.days_before')}
                <input type="number" min={0} max={365} className="input mt-1 w-28 font-normal" data-testid="ar-days" value={v.days} onChange={(e) => setF({ ...v, days: e.target.value })} /></label>
              <label className="text-sm font-semibold" title={t('alertRules.overdue_days_hint')}>{t('alertRules.overdue_days')}
                <input type="number" min={0} max={365} className="input mt-1 w-28 font-normal" data-testid="ar-overdue-days" value={v.overdue_days} onChange={(e) => setF({ ...v, overdue_days: e.target.value })} /></label>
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
                <Select className="input mt-1 font-normal" data-testid="ar-register" value={v.register_key} onChange={(e) => setF({ ...v, register_key: e.target.value, field_code: '' })}>
                  <option value="">{t('alertRules.any_link')}</option>
                  {catalogue.registers.map((r) => <option key={r.register_key} value={r.register_key}>{i18n.language === 'ar' && r.name_ar ? r.name_ar : r.name_en}</option>)}
                </Select></label>
              {v.register_key !== '' && (
                <label className="text-sm font-semibold">{t('alertRules.field_code')}
                  <input className="input mt-1 w-44 font-normal" dir="ltr" data-testid="ar-field-code" value={v.field_code} onChange={(e) => setF({ ...v, field_code: e.target.value })} /></label>
              )}
              <label className="text-sm font-semibold">{t('alertRules.min_rows')}
                <input type="number" min={1} max={100000} className="input mt-1 w-28 font-normal" data-testid="ar-min-rows" value={v.min_rows} onChange={(e) => setF({ ...v, min_rows: e.target.value })} /></label>
            </div>
          )}
          {v.kind === 'data_gaps' && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold">{t('alertRules.min_sites')}
                <input type="number" min={1} className="input mt-1 w-28 font-normal" data-testid="ar-min-sites" value={v.min_rows} onChange={(e) => setF({ ...v, min_rows: e.target.value })} /></label>
            </div>
          )}
          {v.kind === 'stock_below_reorder' && (
            <SwitchRow label={t('alertRules.draft_pr')} hint={t('alertRules.draft_pr_help')} checked={v.draft_pr} testid="ar-draft-pr" onChange={(on) => setF({ ...v, draft_pr: on })} />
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
                <Select className="input mt-1 font-normal" data-testid="ar-register" value={v.register_key} onChange={(e) => setF({ ...v, register_key: e.target.value })}>
                  <option value="" />
                  {catalogue.registers.map((r) => <option key={r.register_key} value={r.register_key}>{i18n.language === 'ar' && r.name_ar ? r.name_ar : r.name_en}</option>)}
                </Select></label>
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
                      <Select className="input mt-1 font-normal" data-testid="ar-as-scope" value={v.as_scope} onChange={(e) => setF({ ...v, as_scope: e.target.value })}>
                        <option value="CW">CW</option><option value="TE">TE</option></Select></label>
                    <p className="basis-full text-sm text-mute" data-testid="ar-auto-snag-note">{t('alertRules.auto_snag_note')}</p>
                  </div>
                )}
              </div>
            </div>
          )}
          {v.kind === 'task_overdue' && (
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-sm font-semibold">{t('alertRules.od_late')}
                <input type="number" min={0} max={365} className="input mt-1 w-28 font-normal" data-testid="ar-od-late" value={v.od_late} onChange={(e) => setF({ ...v, od_late: e.target.value })} /></label>
              <label className="text-sm font-semibold">{t('alertRules.od_repeat')}
                <input type="number" min={1} max={60} className="input mt-1 w-28 font-normal" data-testid="ar-od-repeat" value={v.od_repeat} onChange={(e) => setF({ ...v, od_repeat: e.target.value })} /></label>
              <label className="flex items-center gap-2 pb-2 text-sm font-semibold">
                <input type="checkbox" data-testid="ar-od-holders" checked={v.od_holders} onChange={(e) => setF({ ...v, od_holders: e.target.checked })} />{t('alertRules.od_holders')}</label>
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
                <Select className="input mt-1 font-normal" data-testid="ar-kpi" value={v.kpi} onChange={(e) => setF({ ...v, kpi: e.target.value })}>
                  <option value="">{t('registers.choose')}</option>
                  {catalogue.kpis.map((k) => <option key={k.code} value={k.code}>{i18n.language === 'ar' ? k.label_ar : k.label_en} ({k.unit})</option>)}
                </Select></label>
              <label className="text-sm font-semibold">{t('alertRules.op')}
                <Select className="input mt-1 font-normal" data-testid="ar-op" value={v.op} onChange={(e) => setF({ ...v, op: e.target.value })}>
                  <option value="above">{t('alertRules.op_above')}</option>
                  <option value="below">{t('alertRules.op_below')}</option>
                </Select></label>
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
            <SwitchRow label={t('alertRules.enabled')} checked={v.enabled} testid="ar-enabled" onChange={(on) => setF({ ...v, enabled: on })} />
            <SwitchRow label={t('alertRules.locked')} checked={v.locked} testid="ar-locked" onChange={(on) => setF({ ...v, locked: on })} />
          </div>
          {['/code', '/kind', '/params/register_key', '/params/date_field', '/params/days_before', '/params/overdue_days', '/params/state', '/params/days', '/params/days_late', '/params/repeat_days', '/params/holders', '/params/field_code', '/params/min_rows', '/params/min_sites', '/params/party_type', '/params/min_late_days', '/params/min_snags', '/params/points', '/params/min_rejections', '/params/factor', '/params/kpi', '/params/op', '/params/value', '/audience', '/title_en', '/title_ar', '/body_en', '/body_ar', '/link', '/locked'].map((p) => <span key={p}>{fe(p)}</span>)}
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
