import { ArrowLeft, MailCheck, Smartphone } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { useConfirmPasswordReset, useRequestPasswordReset } from '@/api/auth';
import { ApiError } from '@/api/client';
import { AuthShell, PasswordField } from '@/components/AuthShell';

/**
 * "Forgot password" (0162 email link; SEC27-04 adds the mobile code): one box and a channel choice.
 * The answer is always the same sentence, whether or not the account exists. A mobile code is confirmed
 * here with the same identifier and a new password; an admin-issued code is confirmed the same way.
 */
export function ForgotPassword() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [id, setId] = useState('');
  const [channel, setChannel] = useState<'email' | 'sms'>('email');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [factor, setFactor] = useState('');
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<'' | 'rate' | 'other' | 'code' | 'weak'>('');
  const req = useRequestPasswordReset();
  const confirm = useConfirmPasswordReset();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (req.isPending || !id.trim()) return;
    setErr('');
    req.mutate({ identifier: id.trim(), channel }, {
      onSuccess: () => setSent(true),
      onError: (x) => setErr(x instanceof ApiError && x.status === 429 ? 'rate' : 'other'),
    });
  };
  const mismatch = pw2.length > 0 && pw !== pw2;
  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (confirm.isPending || !/^[0-9]{6}$/.test(code) || !pw || pw !== pw2) return;
    setErr('');
    confirm.mutate({ identifier: id.trim(), code, new_password: pw, ...(factor.trim() ? { totp_code: factor.trim() } : {}) }, {
      onSuccess: () => { setPw(''); setPw2(''); setCode(''); setDone(true); },
      onError: (x) => setErr(x instanceof ApiError && x.status === 429 ? 'rate'
        : x instanceof ApiError && x.status === 422 && x.code === 'weak_password' ? 'weak'
        : x instanceof ApiError && x.status === 422 ? 'code' : 'other'),
    });
  };
  return (
    <AuthShell>
      <div className="card auth-card auth-enter space-y-4 p-6 sm:p-8" data-testid="forgot-form-card">
        {done ? (
          <div className="space-y-3" role="status" data-testid="reset-done">
            <h1 className="text-2xl font-bold">{t('reset.done_title')}</h1>
            <p className="text-mute">{t('reset.done_body')}</p>
            <button type="button" className="btn btn-accent w-full" data-testid="reset-to-login" onClick={() => nav('/login', { replace: true })}>{t('reset.to_login')}</button>
          </div>
        ) : sent && channel === 'email' ? (
          <div className="space-y-3" data-testid="forgot-sent" role="status">
            <MailCheck size={32} className="text-accentText" aria-hidden />
            <h1 className="text-2xl font-bold">{t('forgot.sent_title')}</h1>
            <p className="text-mute">{t('forgot.sent_body')}</p>
          </div>
        ) : sent ? (
          <form onSubmit={submitCode} className="space-y-4" data-testid="forgot-code-form" aria-busy={confirm.isPending}>
            <div className="space-y-3" data-testid="forgot-sent-sms" role="status">
              <Smartphone size={32} className="text-accentText" aria-hidden />
              <h1 className="text-2xl font-bold">{t('forgot.sent_sms_title')}</h1>
              <p className="text-mute">{t('forgot.sent_sms_body')}</p>
            </div>
            <div>
              <label className="block text-sm font-semibold" htmlFor="forgot-code">{t('forgot.code')}</label>
              <input id="forgot-code" data-testid="forgot-code" className="input mt-1 w-full" dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))} />
              <p className="text-xs text-faint">{t('forgot.code_hint')}</p>
            </div>
            <PasswordField id="forgot-new-password" label={t('reset.new_password')} testid="forgot-password" autoComplete="new-password" value={pw} onChange={setPw} describedBy="forgot-rules" />
            <PasswordField id="forgot-confirm-password" label={t('reset.confirm_password')} testid="forgot-password2" autoComplete="new-password" value={pw2} onChange={setPw2} />
            <div>
              <label className="block text-sm font-semibold" htmlFor="forgot-factor">{t('reset.factor')}</label>
              <input id="forgot-factor" data-testid="forgot-factor" className="input mt-1 w-full" dir="ltr" autoComplete="one-time-code" value={factor} onChange={(e) => setFactor(e.target.value)} />
              <p className="text-xs text-faint">{t('reset.factor_hint')}</p>
            </div>
            <p id="forgot-rules" className="text-xs text-faint">{t('reset.rules')}</p>
            {mismatch && <p role="alert" data-testid="forgot-mismatch" className="text-lateInk">{t('reset.mismatch')}</p>}
            {err && <p role="alert" data-testid="forgot-error" className="text-lateInk">{err === 'rate' ? t('login.rate') : err === 'weak' ? t('reset.weak') : err === 'code' ? t('reset.bad_body') : t('login.error')}</p>}
            <button className="btn btn-accent w-full" data-testid="forgot-code-submit" type="submit" disabled={confirm.isPending || !/^[0-9]{6}$/.test(code) || !pw || pw !== pw2}>{confirm.isPending ? t('login.busy') : t('reset.button')}</button>
          </form>
        ) : (
          <form onSubmit={submit} className="space-y-4" data-testid="forgot-form" aria-busy={req.isPending}>
            <div>
              <h1 className="text-2xl font-bold">{t('forgot.title')}</h1>
              <p className="mt-1 text-mute">{t('forgot.subtitle')}</p>
            </div>
            <div>
              <label className="block text-sm font-semibold" htmlFor="forgot-identifier">{t('login.label')}</label>
              <input id="forgot-identifier" data-testid="forgot-identifier" className="input mt-1 w-full" dir="ltr" autoComplete="username" placeholder={t('login.placeholder')} value={id} onChange={(e) => setId(e.target.value)} aria-invalid={!!err} aria-describedby={err ? 'forgot-error' : undefined} />
            </div>
            {err && <p role="alert" id="forgot-error" data-testid="forgot-error" className="text-lateInk">{err === 'rate' ? t('login.rate') : t('login.error')}</p>}
            <button className="btn btn-accent w-full" data-testid="forgot-submit" type="submit" disabled={req.isPending || !id.trim()}>{req.isPending ? t('login.busy') : t('forgot.button')}</button>
            <fieldset>
              <legend className="text-sm font-semibold">{t('forgot.channel')}</legend>
              <div className="mt-1 flex gap-2">
                <label className="flex items-center gap-2 text-sm">
                  <input type="radio" name="forgot-channel" data-testid="forgot-channel-email" checked={channel === 'email'} onChange={() => setChannel('email')} />
                  {t('forgot.channel_email')}
                </label>
                  <input type="radio" name="forgot-channel" data-testid="forgot-channel-sms" checked={channel === 'sms'} onChange={() => setChannel('sms')} />
                  {t('forgot.channel_sms')}
              </div>
            </fieldset>
            {err && <p role="alert" data-testid="forgot-error" className="text-lateInk">{err === 'rate' ? t('login.rate') : t('login.error')}</p>}
            <button className="btn btn-accent w-full" data-testid="forgot-submit" type="submit" disabled={req.isPending || !id.trim()}>{req.isPending ? t('login.busy') : channel === 'sms' ? t('forgot.button_sms') : t('forgot.button')}</button>
            <p className="text-xs text-faint">{t('forgot.admin_note')}</p>
          </form>
        )}
        <Link to="/login" className="inline-flex items-center gap-1 text-sm font-semibold text-link hover:underline" data-testid="forgot-back"><ArrowLeft size={14} className="rtl:rotate-180" aria-hidden />{t('forgot.back')}</Link>
      </div>
    </AuthShell>
  );
}
