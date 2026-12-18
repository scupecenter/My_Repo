import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UseMutationResult } from '@tanstack/react-query';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

interface CompanyCodeDraft { code: string; label_en: string; label_ar: string }

/** The add-a-code row of the company document-type and onboarding-item lists (jscpd wave 3); testids keep the caller's prefix. */
export function CompanyNewRow({ prefix, can, n, setN, addable, onAdd }: {
  prefix: string;
  can: boolean;
  n: CompanyCodeDraft;
  setN: (n: CompanyCodeDraft) => void;
  addable: boolean;
  onAdd: () => void;
}) {
  const { t } = useTranslation();
  if (!can) return null;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-sm font-semibold">{t('companyDocs.code')}<input className="input mt-1 font-normal" data-testid={`${prefix}-new-code`} value={n.code} onChange={(e) => setN({ ...n, code: e.target.value })} /></label>
      <label className="text-sm font-semibold">{t('companyDocs.label_en')}<input className="input mt-1 font-normal" data-testid={`${prefix}-new-en`} value={n.label_en} onChange={(e) => setN({ ...n, label_en: e.target.value })} /></label>
      <label className="text-sm font-semibold">{t('companyDocs.label_ar')}<input className="input mt-1 font-normal" dir="rtl" data-testid={`${prefix}-new-ar`} value={n.label_ar} onChange={(e) => setN({ ...n, label_ar: e.target.value })} /></label>
      <button type="button" className="btn" data-testid={`${prefix}-new-add`} disabled={!addable} onClick={onAdd}>{t('companyDocs.add')}</button>
    </div>
  );
}

/** The save tail of those lists: field errors, version line, save button, unsaved guard and the reason dialog. */
export function CompanyListSave({ prefix, titleKey, can, dirty, errs, version, save, body, onSaved }: {
  prefix: string;
  titleKey: string;
  can: boolean;
  dirty: boolean;
  errs: Record<string, string>;
  version: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  save: UseMutationResult<any, any, any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: (reason: string) => any;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  return (
    <>
      {Object.entries(errs).map(([p, c]) => <p key={p} role="alert" className="text-xs text-lateInk">{p}: {t(`fieldError.${c}`, { defaultValue: c })}</p>)}
      <p className="mono text-xs text-mute" data-testid={`${prefix}-version`}>{t('scopeMatch.version', { version })}</p>
      <button type="button" className="btn btn-accent" data-testid={`${prefix}-save`} data-sui-save="" disabled={!can || !dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate(body(reason), { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid={`${prefix}-dialog`} title={t(titleKey)} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setOpen(false); onSaved(); } })} />
      )}
    </>
  );
}
