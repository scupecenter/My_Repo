import { AlertTriangle, Info, LifeBuoy, LogIn } from 'lucide-react';
import { lazy, Suspense, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useLoginPagePublic, useSigninBlockPublic } from '@/api/publicSettings';
import { useSsoPublic } from '@/api/settings';
import { useLoginPagePublic, useSigninBlockPublic } from '@/api/settings';
import { samlLoginUrl, useSamlPublic } from '@/api/saml';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { isPending, useLdapLogin, useLocalLogin } from '@/api/auth';
import { ApiError } from '@/api/client';
import { AuthShell, PasswordField } from '@/components/AuthShell';
import { ScreenSkeleton } from '@/components/States';
// SKILLS-FIX-20261218-18 (LCP): the post-password steps and the post-login transition load only
// when sign-in reaches them; a /login visitor who never submits does not download them.
const PostLogin = lazy(() => import('@/components/PostLogin').then((m) => ({ default: m.PostLogin })));
const CodeStep = lazy(() => import('@/components/TwoFactor').then((m) => ({ default: m.CodeStep })));
const DeviceCodeStep = lazy(() => import('@/components/TwoFactor').then((m) => ({ default: m.DeviceCodeStep })));
const EnrolFlow = lazy(() => import('@/components/TwoFactor').then((m) => ({ default: m.EnrolFlow })));
import { clearRememberedId, readRememberedId, writeRememberedId } from '@/lib/rememberId';

import { safeNext } from '@/lib/nextPath';
import { useProductNameText } from '@/lib/useProductName';

export const USE_MOCKS = import.meta.env.VITE_USE_MOCKS === 'true';
/** Microsoft 365 sign-in (9632): the button appears only when a System Admin turned OIDC on in
 *  Settings > Security > SSO and entered the Entra data; no build-time switch, no mock substitute. */

export function Login() {
  const { t, i18n } = useTranslation();
  const product = useProductNameText('login');
  // 0658: render-only card settings (Settings > Screens > Login page); until they load, and when they cannot be read, everything shows.
  const card = useLoginPagePublic().data;
  // 0904: the sign-in block (N-108, block part). While it is on, the sign-in page says so; a System Admin still signs in.
  const block = useSigninBlockPublic().data;
  const showRemember = card?.show_remember ?? true, showHelp = card?.show_help ?? true;
  const arLang = i18n.language === 'ar';
  const welcomeTitle = (arLang ? card?.welcome_title_ar : card?.welcome_title_en)?.trim() || (arLang ? card?.welcome_title_en : card?.welcome_title_ar)?.trim() || t('login.title', { name: product });
  const welcomeSub = (arLang ? card?.welcome_subtitle_ar : card?.welcome_subtitle_en)?.trim() || (arLang ? card?.welcome_subtitle_en : card?.welcome_subtitle_ar)?.trim() || t('login.subtitle');
  const saml = useSamlPublic().data;
  const samlOn = !!saml?.enabled && saml.items.length > 0;
  const saved = readRememberedId();
  const [id, setId] = useState(saved);
  const [remember, setRemember] = useState(saved !== '');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<'' | 'invalid' | 'rate' | 'other' | 'expired' | 'paused'>('');
  // After a right password, two-factor adds a step: the code, or the first-time setup (contract 0.5.0).
  const [step, setStep] = useState<'password' | 'code' | 'enrol' | 'device'>('password');
  // After a successful sign-in (password, code or enrolment): the calm post-login transition, then the app (0197).
  const [entering, setEntering] = useState(false);
  const [params] = useSearchParams();
  const nav = useNavigate();
  const login = useLocalLogin();
  // 9632: LDAP directory sign-in, shown only when an admin turned it on (off by default).
  const ssoPublic = useSsoPublic().data;
  const ldapLogin = useLdapLogin();
  const [ldapUser, setLdapUser] = useState('');
  const [ldapPw, setLdapPw] = useState('');
  const [ldapErr, setLdapErr] = useState(false);
  const submitLdap = (e: FormEvent) => {
    e.preventDefault();
    if (ldapLogin.isPending) return;
    setLdapErr(false);
    ldapLogin.mutate({ username: ldapUser.trim(), password: ldapPw }, {
      onSuccess: () => { setLdapPw(''); setEntering(true); },
      onError: () => { setLdapPw(''); setLdapErr(true); },
    });
  };
  const keepId = () => { if (remember && showRemember) writeRememberedId(id); else clearRememberedId(); };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (login.isPending) return;
    setErr('');
    login.mutate({ identifier: id.trim(), password: pw }, {
      onSuccess: (r) => {
        keepId();
        if (isPending(r)) { setPw(''); setStep(r.next === 'enrol' ? 'enrol' : r.next === 'device_code' ? 'device' : 'code'); return; }
        setEntering(true);
      },
      onError: (x) => {
        setPw('');
        // One generic message for every 401: it never says which part was wrong.
        setErr(x instanceof ApiError && x.status === 403 && x.code === 'sign_in_paused' ? 'paused' : x instanceof ApiError && x.status === 401 ? 'invalid' : x instanceof ApiError && x.status === 429 ? 'rate' : 'other');
      },
    });
  };
  const restart = (why: '' | 'expired') => { setStep('password'); setPw(''); setErr(why); };
  const finish = () => setEntering(true);
  if (entering) return <Suspense fallback={<AuthShell><ScreenSkeleton /></AuthShell>}><PostLogin onDone={() => nav(safeNext(params.get('next')) ?? '/', { replace: true })} /></Suspense>;
  if (step === 'code') return <AuthShell><Suspense fallback={<ScreenSkeleton />}><CodeStep onDone={finish} onBack={() => restart('')} onExpired={() => restart('expired')} /></Suspense></AuthShell>;
  if (step === 'device') return <AuthShell><Suspense fallback={<ScreenSkeleton />}><DeviceCodeStep onDone={finish} onBack={() => restart('')} onExpired={() => restart('expired')} /></Suspense></AuthShell>;
  if (step === 'enrol') return <AuthShell><Suspense fallback={<ScreenSkeleton />}><EnrolFlow onDone={finish} onExpired={() => restart('expired')} /></Suspense></AuthShell>;
  const blockText = block?.enabled ? ((arLang ? block.text_ar : block.text_en)?.trim() || (arLang ? block.text_en : block.text_ar)?.trim() || t('login.paused')) : '';
  const msg = err === 'paused' ? blockText || t('login.paused') : err === 'expired' ? t('twoFactor.expired') : err === 'invalid' ? t('login.invalid') : err === 'rate' ? t('login.rate') : err === 'other' ? t('login.error') : params.get('error') ? t('login.error') : '';
  const notice = !msg && params.get('reason') === 'expired' ? t('login.session_ended') : '';
  return (
    <AuthShell>
      <form onSubmit={submit} className="card auth-card auth-enter space-y-4 p-6 sm:p-8" data-testid="login-form" aria-busy={login.isPending}>
        <div>
          <h1 className="text-2xl font-bold" data-testid="login-title">{welcomeTitle}</h1>
          <p className="mt-1 text-mute" data-testid="login-subtitle">{welcomeSub}</p>
        </div>
        {!msg && blockText && <p role="status" className="flex items-start gap-2 rounded-md bg-accentSoft p-3 text-sm text-accentText" data-testid="login-paused"><Info size={16} className="mt-0.5 shrink-0" aria-hidden />{blockText}</p>}
        {notice && <p role="status" className="flex items-start gap-2 rounded-md bg-accentSoft p-3 text-sm text-accentText" data-testid="login-notice"><Info size={16} className="mt-0.5 shrink-0" aria-hidden />{notice}</p>}
        {ssoPublic?.enforce_sso && <p role="status" className="flex items-start gap-2 rounded-md bg-accentSoft p-3 text-sm text-accentText" data-testid="login-sso-enforced"><Info size={16} className="mt-0.5 shrink-0" aria-hidden />{t('login.sso_enforced')}</p>}
        <div>
          <label className="block text-sm font-semibold" htmlFor="identifier">{t('login.label')}</label>
          <input id="identifier" data-testid="login-identifier" className="input mt-1 w-full" dir="ltr" autoComplete="username" required aria-invalid={msg ? true : undefined} aria-describedby={msg ? 'login-error' : undefined} placeholder={t('login.placeholder')} value={id} onChange={(e) => setId(e.target.value)} />
        </div>
        <PasswordField id="password" label={t('login.password')} testid="login-password" autoComplete="current-password" required invalid={!!msg} describedBy={msg ? 'login-error' : undefined} value={pw} onChange={setPw} />
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          {showRemember ? <label className="flex cursor-pointer items-center gap-2" title={t('login.remember_hint')}>
            <input type="checkbox" data-testid="login-remember" checked={remember} onChange={(e) => { setRemember(e.target.checked); if (!e.target.checked) clearRememberedId(); }} />
            {t('login.remember')}
          </label> : <span />}
          <Link to="/forgot-password" className="font-semibold text-link hover:underline" data-testid="login-forgot">{t('login.forgot')}</Link>
        </div>
        {msg && <p role="alert" id="login-error" data-testid="login-error" className="flex items-start gap-2 text-lateInk"><AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />{msg}</p>}
        <button className="btn btn-accent w-full gap-2" data-testid="login-submit" type="submit" disabled={login.isPending}>
          <LogIn size={16} aria-hidden />{login.isPending ? t('login.busy') : t('login.button')}
        </button>
        {ssoPublic?.oidc_enabled && ssoPublic.oidc_login_url && (
          <>
            <div className="flex items-center gap-2 text-xs text-faint"><span className="h-px flex-1 bg-line" />{t('login.or')}<span className="h-px flex-1 bg-line" /></div>
            <a className="btn w-full" data-testid="login-m365" href={ssoPublic.oidc_login_url}>{t('login.m365')}</a>
          </>
        )}
        {samlOn && (
          <>
            {!M365_ENABLED && <div className="flex items-center gap-2 text-xs text-faint"><span className="h-px flex-1 bg-line" />{t('login.or')}<span className="h-px flex-1 bg-line" /></div>}
            {saml!.items.map((p) => (
              <button key={p.id} className="btn w-full" data-testid={`login-saml-${p.id}`} type="button" onClick={() => window.location.assign(samlLoginUrl(p.id))}>{t('login.saml', { name: p.label })}</button>
            ))}
          </>
        )}
        {showHelp && <p className="flex items-start gap-2 border-t border-line pt-3 text-xs text-faint" data-testid="login-help"><LifeBuoy size={14} className="mt-0.5 shrink-0" aria-hidden />{t('login.note')}</p>}
        <p className="text-xs text-faint">{t('login.need_access')}</p>
      </form>
      {ssoPublic?.saml_enabled && (ssoPublic.saml_login_url || (ssoPublic.saml_providers ?? []).length > 0) && (
        <div className="card auth-card auth-enter mt-4 space-y-2 p-6 sm:p-8" data-testid="saml-login">
          {ssoPublic.saml_login_url && (
            <a className="btn w-full gap-2" data-testid="saml-login-button" href={ssoPublic.saml_login_url}>
              <LogIn size={16} aria-hidden />{(arLang ? ssoPublic.saml_button_text_ar : ssoPublic.saml_button_text_en) ?? t('login.saml')}
            </a>
          )}
          {(ssoPublic.saml_providers ?? []).map((p) => (
            <a key={p.id} className="btn w-full gap-2" data-testid={`saml-provider-${p.id}`} href={p.login_url}>
              <LogIn size={16} aria-hidden />{(arLang ? p.button_text_ar : p.button_text_en)
                || (arLang && p.label_ar ? p.label_ar : p.label)}
            </a>
          ))}
        </div>
      )}
      {ssoPublic?.ldap_enabled && (
        <form onSubmit={submitLdap} className="card auth-card auth-enter mt-4 space-y-4 p-6 sm:p-8" data-testid="ldap-login-form" aria-busy={ldapLogin.isPending}>
          <div>
            <h2 className="text-lg font-bold" data-testid="ldap-login-title">{t('sso.ldap_login_title')}</h2>
            <p className="mt-1 text-sm text-mute">{t('sso.ldap_login_note')}</p>
          </div>
          <div>
            <label className="block text-sm font-semibold" htmlFor="ldap-username">{t('sso.ldap_username')}</label>
            <input id="ldap-username" data-testid="ldap-login-username" className="input mt-1 w-full" dir="ltr" autoComplete="username" value={ldapUser} onChange={(e) => setLdapUser(e.target.value)} />
          </div>
          <PasswordField id="ldap-password" label={t('login.password')} testid="ldap-login-password" autoComplete="current-password" value={ldapPw} onChange={setLdapPw} />
          {ldapErr && <p role="alert" data-testid="ldap-login-error" className="flex items-start gap-2 text-lateInk"><AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />{t('sso.ldap_login_failed')}</p>}
          <button className="btn w-full gap-2" data-testid="ldap-login-submit" type="submit" disabled={ldapLogin.isPending || !ldapUser.trim() || !ldapPw}>
            <LogIn size={16} aria-hidden />{ldapLogin.isPending ? t('login.busy') : t('sso.ldap_login_submit')}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
