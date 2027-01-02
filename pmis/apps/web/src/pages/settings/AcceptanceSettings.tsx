import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { ACCEPTANCE_SEED, parseGateCodes, type UiAcceptance } from '@/api/acceptance';
import { useSnagSeverities, useSnagTypes } from '@/api/qc';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors, fieldAria } from '@/lib/fields';
import { FieldErr } from './Calendar';
import { Select } from '@/components/ui/Select';

/**
 * Settings > Registers > Acceptance tests (G-2 follow-ups, migration 1421). Three switches, every one off by default:
 * a failed test opens a QC snag, a passed test releases the gates named here, the first-time pass rate joins the contractor performance report.
 * Saved with a reason, If-Match and an audit row like the other interface features (ui.features, section acceptance).
 */
export function AcceptanceSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const types = useSnagTypes(), sev = useSnagSeverities();
  const [f, setF] = useState<UiAcceptance | null>(null);
  const [codes, setCodes] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="acc-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const saved = q.data.sections as unknown as { acceptance?: Partial<UiAcceptance> };
  const v: UiAcceptance = f ?? { ...ACCEPTANCE_SEED, ...saved.acceptance };
  const set = (p: Partial<UiAcceptance>) => setF({ ...v, ...p });
  const codesText = codes ?? v.gate_codes.join(', ');
  const rateBad = v.pass_rate_red > v.pass_rate_amber;
  const snagIncomplete = v.fail_opens_snag && (!v.snag_type_id || !v.snag_severity);
  const dirty = f !== null || codes !== null;
  const num = (k: 'pass_rate_amber' | 'pass_rate_red', id: string) => (
    <input type="number" min={0} max={100} className="input w-24" disabled={!can} data-testid={id} value={v[k]} onChange={(e) => set({ [k]: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) })} />
  );
  return (
    <section className="card space-y-4 p-4" data-testid="page-acc">
      <div><h2 className="font-bold">{t('acc.title')}</h2><p className="text-sm text-mute">{t('acc.note')}</p></div>

      <div className="space-y-2">
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" disabled={!can} data-testid="acc-fail-snag" checked={v.fail_opens_snag} onChange={(e) => set({ fail_opens_snag: e.target.checked })} />
          {t('acc.fail_opens_snag')}
        </label>
        <p className="text-xs text-mute">{t('acc.fail_opens_snag_hint')}</p>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Select className="input" disabled={!can || !v.fail_opens_snag} data-testid="acc-snag-type" aria-label={t('acc.snag_type')} value={v.snag_type_id} onChange={(e) => set({ snag_type_id: e.target.value })}>
            <option value="">{t('acc.snag_type')}</option>
            {(types.data ?? []).filter((x) => x.is_active).map((x) => <option key={x.id} value={x.id}>{x.name_en}</option>)}
          </Select>
          <Select className="input" disabled={!can || !v.fail_opens_snag} data-testid="acc-snag-severity" aria-label={t('acc.snag_severity')} value={v.snag_severity} onChange={(e) => set({ snag_severity: e.target.value })}>
            <option value="">{t('acc.snag_severity')}</option>
            {(sev.data?.items ?? []).filter((x) => x.is_active).map((x) => <option key={x.code} value={x.code}>{x.name_en}</option>)}
          </Select>
          <Select className="input" disabled={!can || !v.fail_opens_snag} data-testid="acc-snag-scope" aria-label={t('acc.snag_scope')} value={v.snag_scope} onChange={(e) => set({ snag_scope: e.target.value === 'CW' ? 'CW' : 'TE' })}>
            <option value="TE">TE</option>
            <option value="CW">CW</option>
          </Select>
        </div>
        {snagIncomplete && <p role="alert" className="text-sm text-lateInk" data-testid="acc-snag-incomplete">{t('acc.snag_incomplete')}</p>}
      </div>

      <div className="space-y-2">
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" disabled={!can} data-testid="acc-gate" checked={v.gate_requires_pass} onChange={(e) => set({ gate_requires_pass: e.target.checked })} />
          {t('acc.gate_requires_pass')}
        </label>
        <p className="text-xs text-mute">{t('acc.gate_hint')}</p>
        <input className="input w-full max-w-md" disabled={!can || !v.gate_requires_pass} data-testid="acc-gate-codes" aria-label={t('acc.gate_codes')} placeholder={t('acc.gate_codes')} value={codesText}
          onChange={(e) => { setCodes(e.target.value); setF({ ...v, gate_codes: parseGateCodes(e.target.value) }); }}  {...fieldAria(errs, '/sections/acceptance/gate_codes')}/>
        <FieldErr errs={errs} path="/sections/acceptance/gate_codes" />
      </div>

      <div className="space-y-2">
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" disabled={!can} data-testid="acc-rate" checked={v.pass_rate_in_report} onChange={(e) => set({ pass_rate_in_report: e.target.checked })} />
          {t('acc.pass_rate_in_report')}
        </label>
        <p className="text-xs text-mute">{t('acc.pass_rate_hint')}</p>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="flex items-center gap-1">{t('acc.amber_below')} {num('pass_rate_amber', 'acc-amber')} %</label>
          <label className="flex items-center gap-1">{t('acc.red_below')} {num('pass_rate_red', 'acc-red')} %</label>
        </div>
        {rateBad && <p role="alert" className="text-sm text-lateInk" data-testid="acc-rate-bad">{t('acc.rate_bad')}</p>}
      </div>

      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="acc-save" disabled={!dirty || rateBad || snagIncomplete} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="acc-discard" disabled={!dirty} onClick={() => { setF(null); setCodes(null); }}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="acc-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="acc-dialog" title={t('acc.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections: { ...UI_FEATURES_SEED, ...q.data.sections, acceptance: v } as never, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); setCodes(null); } })} />
      )}
    </section>
  );
}
