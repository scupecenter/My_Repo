import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetSystemValues, useSystemValues, type SystemValueData } from '@/api/systemValues';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

/**
 * Settings > Screens > Benefits: the complete benefits-realization settings in their own clear
 * bilingual screen (review cadence, plan required and every other PMO benefit value the server
 * catalogue carries), off by default where a switch, saved with reason, version and audit
 * through the guarded system-values door. Admin chooses/activates/adds data only.
 */
export function PmoBenefitsSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSystemValues('pmo');
  const save = useSetSystemValues('pmo');
  const [draft, setDraft] = useState<Record<string, SystemValueData>>({});
  const [open, setOpen] = useState(false);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="pmo-benefits-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="pmo-benefits-loading" />;
  const items = q.data.items;
  const slug = (key: string) => key.replace(/[^a-z0-9]+/gi, '_');
  return (
    <section className="card space-y-3 p-4" data-testid="page-pmo-benefits-settings">
      <div>
        <h2 className="font-bold">{t('pmoBenefitsSet.title')}</h2>
        <p className="text-sm text-mute">{t('pmoBenefitsSet.note')}</p>
        <p className="text-xs text-mute">{t('pmoBenefitsSet.off_by_default')}</p>
      </div>
      {items.length === 0 && <p className="text-sm text-mute" data-testid="pmo-benefits-empty">{t('pmoBenefitsSet.empty')}</p>}
      {items.map((it) => {
        const cur = (it.key in draft ? draft[it.key] : it.value) as SystemValueData;
        const k = slug(it.key);
        return (
          <label key={it.key} className="block text-sm font-semibold">
            {t(`systemValues.key_${k}`, { defaultValue: it.key })}
            {it.kind === 'bool' ? (
              <input type="checkbox" className="mt-1 block" data-testid={`pmo-benefits-${k}`} checked={cur === true}
                onChange={(e) => setDraft({ ...draft, [it.key]: e.target.checked })} />
            ) : it.kind === 'enum' ? (
              <Select className="input mt-1 w-56 font-normal" data-testid={`pmo-benefits-${k}`} value={typeof cur === 'string' ? cur : ''}
                onChange={(e) => setDraft({ ...draft, [it.key]: e.target.value })}>
                {(it.values ?? []).map((v) => <option key={v} value={v}>{v}</option>)}
              </Select>
            ) : (
              <input type="number" className="input mt-1 w-32 font-normal" min={it.min} max={it.max} data-testid={`pmo-benefits-${k}`}
                value={typeof cur === 'number' ? cur : ''} onChange={(e) => setDraft({ ...draft, [it.key]: Number(e.target.value) })} />
            )}
            <span className="block text-xs font-normal text-mute">{t(`systemValues.hint_${k}`, { defaultValue: '', min: it.min, max: it.max, def: String(it.default) })}</span>
          </label>
        );
      })}
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="pmo-benefits-save" disabled={Object.keys(draft).length === 0} onClick={() => setOpen(true)}>{t('common.save')}</button>
        <button type="button" className="btn" data-testid="pmo-benefits-discard" disabled={Object.keys(draft).length === 0} onClick={() => setDraft({})}>{t('common.cancel')}</button>
      </div>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="pmo-benefits-dialog" title={t('pmoBenefitsSet.title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: q.data.version, body: { values: draft, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft({}); } })} />
      )}
      <UnsavedGuard scope="settings" dirty={Object.keys(draft).length > 0} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: q.data.version, body: { values: draft, reason } },
          { onSuccess: () => { setDraft({}); res(true); }, onError: () => res(false) }))} />
    </section>
  );
}
