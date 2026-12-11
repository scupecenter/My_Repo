import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PMO_TYPES, usePmoType, useSavePmoType, type PmoType } from '@/api/pmoType';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { fieldErrors } from '@/lib/fields';

/**
 * Settings > Data > PMO type (PMO-13, decision PMO-D01): the PMO type setting. Supportive, Controlling,
 * Directive or Strategic; the system starts in Controlling. The type changes governance behavior only —
 * who approves, whether compliance is mandatory, whether the office manages directly — and never the
 * feature set: every feature and every setting stays available in every type. Switching the type is a
 * setting change like any other: a reason, one audit row, and nothing is lost.
 */
export function PmoType() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePmoType(), save = useSavePmoType();
  const [pick, setPick] = useState<PmoType | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-pmo-type"><QueryFallback queries={[q]} testid="pmo-loading" /></section>;
  const current = q.data.type;
  const chosen = pick ?? current;
  const can = q.data.can_edit;
  const errs = fieldErrors(save.error);
  const gov = (type: PmoType) => q.data.types.find((g) => g.type === type);
  return (
    <section className="card space-y-3 p-4" data-testid="page-pmo-type">
      <h2 className="font-bold">{t('pmoType.title')}</h2>
      <p className="text-sm text-mute">{t('pmoType.note')}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-start"><th className="text-start">{t('pmoType.col_type')}</th><th className="text-start">{t('pmoType.col_approval')}</th><th className="text-start">{t('pmoType.col_compliance')}</th><th className="text-start">{t('pmoType.col_direct')}</th><th className="text-start">{t('pmoType.col_decisions')}</th><th className="text-start">{t('pmoType.col_current')}</th></tr></thead>
          <tbody>
            {PMO_TYPES.map((type) => {
              const g = gov(type);
              return (
                <tr key={type} data-testid={`pmo-row-${type}`}>
                  <td>
                    <label className="flex items-center gap-2">
                      <input type="radio" name="pmo-type" disabled={!can} data-testid={`pmo-pick-${type}`} checked={chosen === type} onChange={() => setPick(type)} />
                      <span className="font-semibold">{t(`pmoType.type_${type}`)}</span>
                    </label>
                    <span className="block text-xs text-mute">{t(`pmoType.desc_${type}`)}</span>
                  </td>
                  <td>{g ? t(`pmoType.approval_${g.approval_routing}`) : '-'}</td>
                  <td>{g ? (g.compliance_mandatory ? t('pmoType.yes') : t('pmoType.no')) : '-'}</td>
                  <td>{g ? (g.direct_management ? t('pmoType.yes') : t('pmoType.no')) : '-'}</td>
                  <td>{g ? t(`pmoType.decision_${g.decision_rights}`) : '-'}</td>
                  <td>{type === current ? <span data-testid="pmo-current">{t('pmoType.current')}</span> : null}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-mute">{t('pmoType.source', { source: q.data.source })}</p>
      {Object.entries(errs).map(([p, c]) => <p key={p} role="alert" className="text-xs text-lateInk">{p}: {t(`fieldError.${c}`, { defaultValue: c })}</p>)}
      <button className="btn btn-accent" data-testid="pmo-save" disabled={!can || !pick || pick === current} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <UnsavedGuard scope="settings" dirty={!!pick && pick !== current} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ reason, type: chosen }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="pmo-dialog" title={t('pmoType.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ reason, type: chosen }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setPick(null); } })} />
      )}
    </section>
  );
}
