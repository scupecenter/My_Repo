import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { useAcceptExternalInvite } from '@/api/settings';

/**
 * DOM-32: the page the invitation mail links to (/external-invite/<token>).
 * The contractor chooses a password here; multi-factor enrolment is required
 * at the first sign-in, then they land in the portal for their company.
 * One answer for every link that does not work: the page never says why.
 */
export function ExternalInviteAccept() {
  const { t } = useTranslation();
  const { token = '' } = useParams();
  const accept = useAcceptExternalInvite();
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [mismatch, setMismatch] = useState(false);

  if (accept.isSuccess) {
    return (
      <div className="grid min-h-dvh place-items-center p-4">
        <div className="card w-[min(460px,100%)] space-y-4 p-6" data-testid="external-invite-done">
          <h1 className="text-xl font-bold">{t('externalgateway.accept_done_title')}</h1>
          <p>{t('externalgateway.accept_done_text')}</p>
          <p className="rounded-md bg-waitBg p-2 text-sm text-waitInk" data-testid="external-invite-mfa">
            {t('externalgateway.accept_mfa')}</p>
          <Link className="btn btn-accent" data-testid="external-invite-to-portal" to="/portal">
            {t('externalgateway.accept_to_portal')}</Link>
        </div>
      </div>
    );
  }
  const gone = accept.error instanceof ApiError && accept.error.status === 404;
  const limited = accept.error instanceof ApiError && accept.error.status === 429;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (accept.isPending) return;
    if (pw !== again) return setMismatch(true);
    setMismatch(false);
    accept.mutate({ token, password: pw });
  };
  if (gone) {
    return (
      <div className="grid min-h-dvh place-items-center p-4">
        <div className="card w-[min(460px,100%)] space-y-4 p-6" data-testid="external-invite-invalid">
          <h1 className="text-xl font-bold">{t('externalgateway.accept_invalid_title')}</h1>
          <p className="text-mute">{t('externalgateway.accept_invalid_text')}</p>
          <Link className="btn" to="/login">{t('invite.to_login')}</Link>
        </div>
      </div>
    );
  }
  return (
    <form onSubmit={submit} noValidate className="grid min-h-dvh place-items-center p-4" data-testid="external-invite-form">
      <div className="card w-[min(460px,100%)] space-y-4 p-6">
        <h1 className="text-xl font-bold">{t('externalgateway.accept_title')}</h1>
        <p className="text-mute">{t('externalgateway.accept_intro')}</p>
        <div>
          <label className="block text-sm font-semibold" htmlFor="external-invite-password">{t('changePw.new')}</label>
          <input id="external-invite-password" data-testid="external-invite-password" type="password" dir="ltr"
            className="input mt-1" autoComplete="new-password" value={pw}
            onChange={(e) => setPw(e.target.value)} />
        </div>
        <div>
          <label className="block text-sm font-semibold" htmlFor="external-invite-confirm">{t('changePw.confirm')}</label>
          <input id="external-invite-confirm" data-testid="external-invite-confirm" type="password" dir="ltr"
            className="input mt-1" autoComplete="new-password" value={again}
            onChange={(e) => setAgain(e.target.value)} aria-invalid={mismatch} />
          {mismatch && <p role="alert" data-testid="external-invite-mismatch" className="mt-1 text-sm text-lateInk">
            {t('changePw.err_mismatch')}</p>}
        </div>
        {accept.isError && !gone && (
          <p role="alert" data-testid="external-invite-error" className="text-lateInk">
            {limited ? t('login.rate') : t('errors.generic')}</p>)}
        <div className="flex justify-end">
          <button type="submit" className="btn btn-accent" data-testid="external-invite-submit"
            disabled={accept.isPending || !pw}>{t('externalgateway.accept_submit')}</button>
        </div>
      </div>
    </form>
  );
}
