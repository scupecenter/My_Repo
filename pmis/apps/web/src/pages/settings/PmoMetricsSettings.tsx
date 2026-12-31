import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useDeletePmoMetric, usePmoMetrics, usePmoReportSettings, useSavePmoMetric, useSetPmoReportSettings,
  type PmoMetric, type PmoReportSettings,
} from '@/api/pmoReports';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';
import { useEngineSetting, useSaveEngineSetting } from '@/api/pmoCore';

const UNITS = ['count', 'percent', 'ratio', 'days', 'sites', 'currency', 'score'] as const;
const KINDS = ['direct', 'weighted', 'derived'] as const;
const SOURCES = ['sites', 'dash_project_status', 'dictionary'] as const;
const DRILLS = ['sites', 'values', 'none'] as const;
const COMPUTABLE = ['sites_active', 'sites_cancelled', 'sites_with_phase', 'sites_without_progress',
  'portfolio_progress', 'portfolio_planned', 'portfolio_ahead', 'metrics_coverage'];
const SETTING_BOOLS = ['enabled', 'odata_enabled', 'scheduled_enabled', 'unattended', 'notify_on_run', 'notify_on_failure'] as const;
const SETTING_NUMS = [
  ['default_window_days', 1, 90], ['max_rows', 10, 500], ['drill_limit', 1, 500],
  ['max_schedules_per_owner', 1, 100], ['run_retention_days', 30, 3650],
] as const;

type Draft = Omit<PmoMetric, 'inputs'> & { inputsText: string };
const toDraft = (m: PmoMetric): Draft => ({ ...m, inputsText: m.inputs.map((i) => `${i.name}:${i.source}`).join('\n') });
const blank = (): Draft => ({
  key: '', title_en: '', title_ar: '', definition_en: '', definition_ar: '', kind: 'derived',
  formula: '', inputsText: '', source: 'dictionary', drill: 'values', unit: 'count', active: false,
});

/** Client-side mirror of the database door's validation; the door stays the authority and its errors are shown. */
function draftError(d: Draft): string | null {
  if (!/^[a-z][a-z0-9_]{0,59}$/.test(d.key)) return 'key';
  if (!d.title_en.trim() || !d.title_ar.trim() || !d.definition_en.trim() || !d.definition_ar.trim() || !d.formula.trim()) return 'required';
  const names = d.inputsText.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => l.split(':')[0]?.trim() ?? '');
  if (names.some((n) => !/^[a-z][a-z0-9_]{0,59}$/.test(n))) return 'inputs';
  if (new Set(names).size !== names.length) return 'inputs_duplicate';
  if (d.active && names.length === 0) return 'inputs_required';
  if (d.active && d.kind !== 'derived' && !COMPUTABLE.includes(d.key)) return 'not_computable';
  return null;
}

/**
 * Settings > Data > PMO metrics (9649): the metrics dictionary (the tables are
 * the single source when present; the setting is the write-through adapter)
 * and the full pmo.reports settings. Admin chooses/activates/adds data only;
 * every save carries a reason and is audited by the database door.
 */
export function PmoMetricsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const dict = usePmoMetrics();
  const settings = usePmoReportSettings();
  const saveMetric = useSavePmoMetric();
  const deleteMetric = useDeletePmoMetric();
  const saveSettings = useSetPmoReportSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirmMetric, setConfirmMetric] = useState(false);
  const [deleteKey, setDeleteKey] = useState<string | null>(null);
  const [cfgDraft, setCfgDraft] = useState<PmoReportSettings | null>(null);
  const [confirmCfg, setConfirmCfg] = useState(false);
  if (!dict.data || !settings.data) {
    return <section className="card p-4" data-testid="page-pmo-metrics-settings"><QueryFallback queries={[dict, settings]} testid="pmo-metrics-loading" /></section>;
  }
  const canEdit = dict.data.can_edit !== false;
  const items = [...dict.data.items, ...(dict.data.stored_items ?? [])];
  const cfg = cfgDraft ?? settings.data;
  const ar = i18n.language === 'ar';
  const err = draft ? draftError(draft) : null;
  const submitMetric = (reason: string) => {
    if (!draft || err) return;
    const inputs = draft.inputsText.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const [name, source] = l.split(':').map((x) => x.trim());
      return { name: name ?? '', source: (SOURCES.includes(source as never) ? source : 'dictionary') as PmoMetric['source'] };
    });
    const { key, inputsText, ...rest } = draft;
    void inputsText;
    saveMetric.mutate({ key, version: dict.data.version, body: { ...rest, inputs, reason } }, {
      onSuccess: () => { toast(t('pmoMetrics.saved')); setConfirmMetric(false); setDraft(null); },
    });
  };
  return (
    <section className="card space-y-5 p-4" data-testid="page-pmo-metrics-settings">
      <div>
        <h2 className="font-bold">{t('pmoMetrics.title')}</h2>
        <p className="text-sm text-mute">{t('pmoMetrics.note')}</p>
        <p className="text-xs text-mute" data-testid="pmo-metrics-source">
          {t(dict.data.source === 'dictionary_tables' ? 'pmoMetrics.source_tables' : 'pmoMetrics.source_setting')}
        </p>
      </div>

      <div>
        <h3 className="font-bold">{t('pmoMetrics.dictionary')}</h3>
        <ul className="mt-2 space-y-2" data-testid="pmo-metrics-list">
          {items.map((m) => (
            <li key={m.key} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`pmo-metric-${m.key}`}>
              <span className="font-mono text-xs">{m.key}</span>
              <span>{ar ? m.title_ar : m.title_en}</span>
              <span className="chip bg-card2 text-mute">{t(`pmoMetrics.kind_${m.kind}`)}</span>
              <span className="chip bg-card2 text-mute">{m.unit}</span>
              <span className="chip bg-card2 text-mute">{t(m.active ? 'pmoMetrics.active' : 'pmoMetrics.inactive')}</span>
              {canEdit && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`pmo-metric-edit-${m.key}`} onClick={() => setDraft(toDraft(m))}>{t('common.edit')}</button>}
              {canEdit && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`pmo-metric-delete-${m.key}`} onClick={() => setDeleteKey(m.key)}>{t('pmoMetrics.delete')}</button>}
            </li>
          ))}
        </ul>
        {canEdit && <button type="button" className="btn mt-2" data-testid="pmo-metric-new" onClick={() => setDraft(blank())}>{t('pmoMetrics.new_metric')}</button>}
      </div>

      {draft && (
        <div className="space-y-2 rounded-md border border-line p-3" data-testid="pmo-metric-form">
          <h3 className="font-bold">{t('pmoMetrics.edit_metric')}</h3>
          {(['key', 'title_en', 'title_ar', 'definition_en', 'definition_ar', 'formula'] as const).map((f) => (
            <div key={f}>
              <label className="block text-sm font-semibold" htmlFor={`pm-${f}`}>{t(`pmoMetrics.${f}`)}</label>
              <input id={`pm-${f}`} data-testid={`pm-${f}`} className="input" value={draft[f]}
                onChange={(e) => setDraft({ ...draft, [f]: e.target.value })} />
            </div>
          ))}
          <div>
            <label className="block text-sm font-semibold" htmlFor="pm-inputs">{t('pmoMetrics.inputs')}</label>
            <textarea id="pm-inputs" data-testid="pm-inputs" className="input" rows={3} value={draft.inputsText}
              placeholder={'progress_pct:dash_project_status'} onChange={(e) => setDraft({ ...draft, inputsText: e.target.value })} />
            <p className="text-xs text-mute">{t('pmoMetrics.inputs_hint')}</p>
          </div>
          {([['kind', KINDS], ['source', SOURCES], ['drill', DRILLS], ['unit', UNITS]] as const).map(([f, opts]) => (
            <div key={f}>
              <label className="block text-sm font-semibold" htmlFor={`pm-${f}`}>{t(`pmoMetrics.${f}`)}</label>
              <Select id={`pm-${f}`} data-testid={`pm-${f}`} className="input" value={draft[f]}
                onChange={(e) => setDraft({ ...draft, [f]: e.target.value } as Draft)}>
                {opts.map((o) => <option key={o} value={o}>{o}</option>)}
              </Select>
            </div>
          ))}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid="pm-active" checked={draft.active}
              onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />{t('pmoMetrics.active')}
          </label>
          {err && <p className="text-sm text-dangerText" data-testid="pm-error">{t(`pmoMetrics.err_${err}`)}</p>}
          <div className="flex gap-2">
            <button type="button" className="btn btn-accent" data-testid="pm-save" disabled={!!err} onClick={() => setConfirmMetric(true)}>{t('common.save')}</button>
            <button type="button" className="btn" data-testid="pm-cancel" onClick={() => setDraft(null)}>{t('common.cancel')}</button>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <h3 className="font-bold">{t('pmoMetrics.settings')}</h3>
        {SETTING_BOOLS.map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`pms-${k}`} checked={cfg[k]} disabled={!canEdit}
              onChange={(e) => setCfgDraft({ ...cfg, [k]: e.target.checked })} />{t(`pmoMetrics.${k}`)}
          </label>
        ))}
        {SETTING_NUMS.map(([k, lo, hi]) => (
          <div key={k}>
            <label className="block text-sm font-semibold" htmlFor={`pms-${k}`}>{t(`pmoMetrics.${k}`)} ({lo}–{hi})</label>
            <input id={`pms-${k}`} data-testid={`pms-${k}`} className="input" type="number" min={lo} max={hi} value={cfg[k]} disabled={!canEdit}
              onChange={(e) => setCfgDraft({ ...cfg, [k]: Number(e.target.value) })} />
          </div>
        ))}
        {canEdit && <button type="button" className="btn btn-accent" data-testid="pms-save" onClick={() => setConfirmCfg(true)}>{t('common.save')}</button>}
      </div>

      <FormDialog open={confirmMetric} onClose={() => setConfirmMetric(false)} title={t('pmoMetrics.edit_metric')} testid="pm-save-dialog"
        busy={saveMetric.isPending} error={saveMetric.error ? errText(saveMetric.error, t) : null} onSubmit={submitMetric}>
        <p className="text-sm">{t('pmoMetrics.confirm')}</p>
      </FormDialog>
      <FormDialog open={deleteKey !== null} onClose={() => setDeleteKey(null)} title={t('pmoMetrics.delete_metric')} testid="pm-delete-dialog"
        busy={deleteMetric.isPending} error={deleteMetric.error ? errText(deleteMetric.error, t) : null}
        onSubmit={(reason) => { if (deleteKey) deleteMetric.mutate({ key: deleteKey, version: dict.data.version, reason }, { onSuccess: () => { toast(t('pmoMetrics.saved')); setDeleteKey(null); } }); }}>
        <p className="text-sm">{t('pmoMetrics.confirm')}</p>
      </FormDialog>
      <FormDialog open={confirmCfg} onClose={() => setConfirmCfg(false)} title={t('pmoMetrics.settings')} testid="pms-save-dialog"
        busy={saveSettings.isPending} error={saveSettings.error ? errText(saveSettings.error, t) : null}
        onSubmit={(reason) => {
          const { version, ...body } = cfg;
          void version;
          saveSettings.mutate({ version: settings.data.version, body: { ...body, reason } }, {
            onSuccess: () => { toast(t('pmoMetrics.saved')); setConfirmCfg(false); setCfgDraft(null); },
          });
        }}>
        <p className="text-sm">{t('pmoMetrics.confirm')}</p>
      </FormDialog>
      <TelecomMetricsCard />
      <UnsavedGuard scope="settings" dirty={!!draft || !!cfgDraft} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => {
          if (draft && !err) { submitMetric(reason); res(true); }
          else if (cfgDraft) {
            const { version, ...body } = cfg; void version;
            saveSettings.mutate({ version: settings.data.version, body: { ...body, reason } },
              { onSuccess: () => { setCfgDraft(null); res(true); }, onError: () => res(false) });
          } else res(false);
        })} />
    </section>
  );
}

/** PMO-05/10: telecom metrics card — stored pmo.telecom_metrics. */
function TelecomMetricsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useEngineSetting('pmo.telecom_metrics');
  const save = useSaveEngineSetting();
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [reason, setReason] = useState('');
  const v = { enabled: false, forecast_horizon_weeks: 4, trailing_rate_weeks: 4,
    show_not_recomputable: true, ...(q.data?.value ?? {}), ...draft };
  return (
    <div className="space-y-2 border-t border-line pt-3" data-testid="telecom-metrics-card">
      <h3 className="font-semibold">{t('pmoCore.telecom_metrics')}</h3>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={v.enabled === true}
          onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />{t('pmoCore.enabled')}</label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={v.show_not_recomputable === true}
          onChange={(e) => setDraft({ ...draft, show_not_recomputable: e.target.checked })} />
        {t('pmoCore.show_not_recomputable')}</label>
      {(['forecast_horizon_weeks', 'trailing_rate_weeks'] as const).map((k) => (
        <label key={k} className="block text-sm">{t(`pmoCore.${k}`)}
          <input type="number" min={1} max={52} className="input mt-1 block" value={Number(v[k] ?? 4)}
            onChange={(e) => setDraft({ ...draft, [k]: Number(e.target.value) })} /></label>))}
      {(['on_air', 'hoto'] as const).map((k) => (
        <label key={k} className="block text-sm">{t(`pmoCore.milestone_code_${k}`)}
          <select className="input mt-1 block" data-testid={`milestone-code-${k}`}
            value={String(((v.milestone_codes as Record<string, unknown> | undefined)?.[k]) ?? (k === 'on_air' ? 'MS6' : 'MS9'))}
            onChange={(e) => setDraft({ ...draft, milestone_codes: {
              ...((v.milestone_codes as Record<string, unknown>) ?? {}), [k]: e.target.value } })}>
            {Array.from({ length: 10 }, (_, i) => `MS${i + 1}`).map((code) =>
              <option key={code} value={code}>{code}</option>)}
          </select></label>))}
      <label className="block text-sm">{t('pmoCore.reason')}
        <input className="input mt-1 block w-full" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <button type="button" className="btn btn-accent" disabled={reason.trim().length < 3 || save.isPending}
        onClick={() => save.mutate({ key: 'pmo.telecom_metrics', value: v, reason: reason.trim(),
          version: q.data?.version }, { onSuccess: () => toast(t('pmoCore.saved')) })}>
        {t('pmoCore.save')}</button>
      {save.isError && <p role="alert" className="text-sm text-lateInk">{errText(save.error, t)}</p>}
    </div>
  );
}
