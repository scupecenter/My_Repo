import { SwitchRow } from '@/components/SwitchRow';
import { SaveModelNote } from '@/components/SaveModelNote';
import { Plus, X } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useGecolOrderWarnings, useSetGecolOrderWarnings, type GecolOrderWarningsInput } from '@/api/p4c';
import { fieldDefault, useSettingDefaults } from '@/api/settingsDefaults';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors, fieldAria, fieldErrorId } from '@/lib/fields';
import { QueryFallback } from '@/components/States';
import { Select } from '@/components/ui/Select';

/**
 * Settings, GECOL order warnings (contract 0.12.11, Q151). Each chain lists GECOL dates in their expected order; a later step dated before an earlier one
 * warns the reviewer (never blocks). The step order and the billing event are to be confirmed by the GECOL team, so the setting is off by default.
 */
export function GecolOrderWarnings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useGecolOrderWarnings(), set = useSetGecolOrderWarnings();
  const defs = useSettingDefaults();
  const [draft, setDraft] = useState<GecolOrderWarningsInput | null>(null);
  const [open, setOpen] = useState(false);
  const cur: GecolOrderWarningsInput | null = draft ?? (q.data ? { enabled: q.data.enabled, chains: q.data.chains, billing_after: q.data.billing_after ?? null } : null);
  const errs = fieldErrors(set.error);
  if (!cur || !q.data) return <section className="card p-4" data-testid="page-gecol-order"><QueryFallback queries={[q]} testid="gow-loading" /></section>;
  const fields = q.data.fields;
  const label = (code: string) => { const f = fields.find((x) => x.code === code); return (i18n.language === 'ar' && f?.label_ar) || f?.label_en || code; };
  const setChain = (i: number, chain: string[]) => setDraft({ ...cur, chains: cur.chains.map((c, j) => (j === i ? chain : c)) });

  return (
    <section className="card space-y-3 p-4" data-testid="page-gecol-order">
      <h2 className="font-bold">{t('gecolOrder.title')}</h2>
      <SaveModelNote model="button" />
      <p className="text-sm text-mute">{t('gecolOrder.note')}</p>
      <p className="mono text-xs text-mute" data-testid="gow-version">{t('scopeMatch.version', { version: q.data.version })}{draft && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <SwitchRow label={t('gecolOrder.enabled')} checked={cur.enabled} testid="gow-enabled" onChange={(on) => setDraft({ ...cur, enabled: on })} />
      <SwitchRow label={t('gecolOrder.enabled')} checked={cur.enabled} def={fieldDefault<boolean>(defs.data, 'gecol.order_warnings', 'enabled')} testid="gow-enabled" onChange={(on) => setDraft({ ...cur, enabled: on })} />
      {cur.chains.map((chain, i) => (
        <fieldset key={i} className="rounded-md border border-line p-2" data-testid={`gow-chain-${i}`}>
          <legend className="px-1 text-sm font-semibold">{t('gecolOrder.chain', { n: i + 1 })}</legend>
          <ol className="flex flex-wrap items-center gap-1 text-sm">
            {chain.map((code, j) => (
              <li key={`${code}-${j}`} className="chip bg-card2" data-testid={`gow-step-${i}-${j}`}>
                {j > 0 && <span aria-hidden className="text-mute">≤ </span>}{label(code)}
                <button type="button" className="btn btn-ghost p-0.5" aria-label={t('scopeMatch.remove', { name: label(code) })} data-testid={`gow-remove-${i}-${j}`}
                  onClick={() => setChain(i, chain.filter((_, k) => k !== j))}><X size={12} /></button>
              </li>
            ))}
            <li>
              <Select className="input w-auto" aria-label={t('gecolOrder.add_step')} data-testid={`gow-add-${i}`} value="" onChange={(e) => e.target.value && setChain(i, [...chain, e.target.value])} {...fieldAria(errs, `/chains/${i}`)}>
                <option value="">{t('gecolOrder.add_step')}</option>
                {fields.filter((f) => !chain.includes(f.code)).map((f) => <option key={f.code} value={f.code}>{label(f.code)}</option>)}
              </Select>
            </li>
          </ol>
          {errs[`/chains/${i}`] && <p role="alert" id={fieldErrorId(`/chains/${i}`)} className="text-xs text-lateInk">{t(`fieldError.${errs[`/chains/${i}`]}`)}</p>}
          <button type="button" className="btn btn-ghost mt-1 text-sm" data-testid={`gow-remove-chain-${i}`} onClick={() => setDraft({ ...cur, chains: cur.chains.filter((_, k) => k !== i) })}>{t('gecolOrder.remove_chain')}</button>
        </fieldset>
      ))}
      <button type="button" className="btn" data-testid="gow-add-chain" disabled={cur.chains.length >= 10} onClick={() => setDraft({ ...cur, chains: [...cur.chains, []] })}><Plus size={14} />{t('gecolOrder.add_chain')}</button>
      <label className="block text-sm font-semibold">{t('gecolOrder.billing_after')}
        <Select className="input mt-1 font-normal" data-testid="gow-billing" value={cur.billing_after ?? ''} onChange={(e) => setDraft({ ...cur, billing_after: e.target.value || null })}>
          <option value="">{t('gecolOrder.billing_none')}</option>
          {fields.filter((f) => f.code !== 'billing_conversion_date').map((f) => <option key={f.code} value={f.code}>{label(f.code)}</option>)}
        </Select>
      </label>
      <button className="btn btn-accent" data-testid="gow-save" data-sui-save="" disabled={!draft || cur.chains.some((c) => c.length < 2)} onClick={() => setOpen(true)}>{t('scopeMatch.save')}</button>
      <UnsavedGuard scope="settings" dirty={!!draft} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: q.data!.version, body: { ...cur, reason } }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="gow-dialog" title={t('gecolOrder.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: q.data!.version, body: { ...cur, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
