import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { clashOf, useChangeSiteCode } from '@/api/siteCancel';
import { FormDialog } from './FormDialog';
import { useToast } from './Toast';

/** Change the Site ID of one site (the way out of a restore that clashes with an active site). Reason is mandatory; the step-up is asked by the API client. */
export function ChangeSiteCodeDialog({ siteId, siteCode, version, onClose, onDone }: { siteId: string; siteCode: string; version: number; onClose: () => void; onDone?: (code: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const change = useChangeSiteCode(siteId);
  const [code, setCode] = useState('');
  const next = code.trim();
  const e = change.error;
  const clash = clashOf(e);
  const field = e instanceof ApiError ? e.problem.errors?.find((x) => x.path === '/new_code')?.code : undefined;
  const error = !change.isError || (e instanceof ApiError && e.code === 'step_up_required') ? null
    : clash ? t('changeSiteCode.clash', { code: clash.existing_code })
    : e instanceof ApiError && e.status === 412 ? t('changeSiteCode.stale')
    : field === 'invalid' ? t('changeSiteCode.invalid')
    : field === 'required' ? t('changeSiteCode.required')
    : e instanceof ApiError && e.status === 403 ? t('changeSiteCode.forbidden') : t('errors.generic');
  return (
    <FormDialog open onClose={onClose} testid="change-code-dialog" title={t('changeSiteCode.title', { code: siteCode })} busy={change.isPending} disabled={!next || next === siteCode} error={error}
      onSubmit={(reason) => change.mutate({ version, new_code: next, reason }, { onSuccess: () => { toast(t('changeSiteCode.saved', { code: next })); onDone?.(next); onClose(); } })}>
      <label className="block text-sm font-semibold">{t('changeSiteCode.new_code')}
        <input className="input mono mt-1 font-normal" dir="ltr" data-testid="change-code-input" value={code} maxLength={40} onChange={(ev) => setCode(ev.target.value)} /></label>
      <p className="text-xs text-mute">{t('changeSiteCode.note')}</p>
    </FormDialog>
  );
}
