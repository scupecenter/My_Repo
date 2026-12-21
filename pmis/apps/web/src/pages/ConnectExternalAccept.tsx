import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { fieldErrors } from '@/api/auth';
import { ApiError } from '@/api/client';
import { useAcceptExternal } from '@/api/msg';
import { ruleKey } from '@/lib/passwordRules';

const Shell = ({ children, testid }: { children: React.ReactNode; testid: string }) => (
  <div className="grid min-h-dvh place-items-center p-4" data-connect-surface><div className="card w-[min(460px,100%)] space-y-4 p-6" data-testid={testid}>{children}</div></div>
);

/**
 * 8078: the public page of a mailed external-channel guest link (`/connect/accept/:token`). The link is the authority:
 * the guest picks a display name and a password, the door creates the limited account and lands them in exactly that
 * channel. Every failure of a bad or used link answers the same way, like the invitation link.
 */
export function ConnectExternalAccept() {
  const { t } = useTranslation();
  const { token = '' } = useParams();
  const accept = useAcceptExternal(token);
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [mismatch, setMismatch] = useState(false);

  if (accept.isSuccess) {
    return (
      <Shell testid="ext-accept-done">
        <h1 className="text-xl font-bold">{t('ext_accept.done_title')}</h1>
        <p>{t('ext_accept.done_text')}</p>
        <Link className="btn btn-accent" data-testid="ext-accept-to-login" to="/login">{t('ext_accept.to_login')}</Link>
      </Shell>
    );
  }
  const bad = accept.error instanceof ApiError && (accept.error.status === 400 || accept.error.status === 404);
  const limited = accept.error instanceof ApiError && accept.error.status === 429;
  const conflict = accept.error instanceof ApiError && accept.error.status === 409;
  const weak = accept.error instanceof ApiError && accept.error.code === 'weak_password' ? (fieldErrors(accept.error).password ?? ['weak']) : [];
  if (bad) {
    return <Shell testid="ext-accept-invalid"><h1 className="text-xl font-bold">{t('ext_accept.invalid_title')}</h1><p className="text-mute">{t('ext_accept.invalid_text')}</p><Link className="btn" to="/login">{t('ext_accept.to_login')}</Link></Shell>;
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (accept.isPending) return;
    if (pw !== again) return setMismatch(true);
    setMismatch(false);
    accept.mutate({ display_name: name.trim(), password: pw });
  };
  return (
    <form onSubmit={submit} noValidate className="grid min-h-dvh place-items-center p-4" data-testid="ext-accept-form" data-connect-surface>
      <div className="card w-[min(460px,100%)] space-y-4 p-6">
        <h1 className="text-xl font-bold">{t('ext_accept.title')}</h1>
        <p className="text-mute">{t('ext_accept.intro')}</p>
        <div>
          <label className="block text-sm font-semibold" htmlFor="ext-accept-name">{t('ext_accept.name')}</label>
          <input id="ext-accept-name" data-testid="ext-accept-name" className="input mt-1" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="block text-sm font-semibold" htmlFor="ext-accept-password">{t('changePw.new')}</label>
          <input id="ext-accept-password" data-testid="ext-accept-password" type="password" dir="ltr" className="input mt-1" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} aria-invalid={weak.length > 0} aria-describedby={weak.length ? 'ext-accept-weak' : undefined} />
          {weak.length > 0 && <ul id="ext-accept-weak" role="alert" className="mt-1 list-inside list-disc text-sm text-lateInk" data-testid="ext-accept-weak">{weak.map((r, i) => <li key={i}>{t(ruleKey(r))}</li>)}</ul>}
        </div>
        <div>
          <label className="block text-sm font-semibold" htmlFor="ext-accept-again">{t('changePw.confirm')}</label>
          <input id="ext-accept-again" data-testid="ext-accept-again" type="password" dir="ltr" className="input mt-1" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} aria-invalid={mismatch} aria-describedby={mismatch ? 'ext-accept-mismatch' : undefined} />
          {mismatch && <p role="alert" id="ext-accept-mismatch" className="mt-1 text-sm text-lateInk" data-testid="ext-accept-mismatch">{t('changePw.err_mismatch')}</p>}
        </div>
        {conflict && <p role="alert" className="text-sm text-lateInk" data-testid="ext-accept-conflict">{t('ext_accept.conflict')}</p>}
        {limited && <p role="alert" className="text-sm text-lateInk" data-testid="ext-accept-rate">{t('login.rate')}</p>}
        <button type="submit" className="btn btn-accent" data-testid="ext-accept-submit" disabled={!name.trim() || !pw || accept.isPending}>{t('ext_accept.submit')}</button>
      </div>
    </form>
  );
}
