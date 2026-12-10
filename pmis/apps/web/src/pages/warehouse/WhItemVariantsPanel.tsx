import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveWhItemVariant, useWhItemVariants } from '@/api/whImport';
import { errText } from '@/components/FormDialog';

/** The variants of one item (P4): other written codes that point at the one primary item code. Saving needs the item master right and a step-up; hide, never delete. */
export function WhItemVariantsPanel({ itemId }: { itemId: string }) {
  const { t } = useTranslation();
  const q = useWhItemVariants(itemId);
  const save = useSaveWhItemVariant(itemId);
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const add = () => { if (code.trim() === '') return; save.mutate({ code: code.trim(), label: label.trim() || null, is_active: true, reason: t('whImport.variant_reason') }, { onSuccess: () => { setCode(''); setLabel(''); } }); };
  const toggle = (c: string, l: string | undefined, on: boolean) => save.mutate({ code: c, label: l ?? null, is_active: on, reason: t('whImport.variant_reason') });
  return (
    <fieldset className="space-y-2" data-testid="wh-variants">
      <legend className="text-sm font-semibold">{t('whImport.variants')}</legend>
      <p className="text-xs text-mute">{t('whImport.variants_note')}</p>
      {(q.data ?? []).length === 0 ? <p className="text-sm text-mute" data-testid="wh-variants-none">{t('whImport.variant_none')}</p> : (
        <ul className="space-y-1 text-sm">
          {(q.data ?? []).map((v) => (
            <li key={v.id} className="flex items-center gap-2" data-testid={`wh-variant-${v.code}`}>
              <span className="mono" dir="ltr">{v.code}</span>{v.label && <span className="text-mute">{v.label}</span>}{!v.is_active && <span className="chip">{t('whImport.variant_hidden')}</span>}
              <button type="button" className="btn ms-auto" onClick={() => toggle(v.code, v.label, !v.is_active)}>{v.is_active ? '×' : '+'}</button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <input className="input" dir="ltr" maxLength={60} aria-label={t('whImport.variant_code')} placeholder={t('whImport.variant_code')} data-testid="wh-variant-code" value={code} onChange={(e) => setCode(e.target.value)} />
        <input className="input" maxLength={120} aria-label={t('whImport.variant_label')} placeholder={t('whImport.variant_label')} value={label} onChange={(e) => setLabel(e.target.value)} />
        <button type="button" className="btn" data-testid="wh-variant-add" disabled={code.trim() === '' || save.isPending} onClick={add}>{t('whImport.variant_add')}</button>
      </div>
      {save.isError && <p role="alert" className="text-sm text-bad">{errText(save.error, t)}</p>}
    </fieldset>
  );
}
