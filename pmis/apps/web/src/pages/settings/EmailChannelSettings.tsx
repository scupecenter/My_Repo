import { useState } from 'react';

import { useTranslation } from 'react-i18next';
import {
  useDeleteMailProvider, useMailDeliveryEvents, useMailProviderResources, useMailStatus,
  useSaveMailFieldMapping, useSaveMailWebhookSecret, useSendTestMail, useTestMailProvider,
  type MailApiProvider,
} from '@/api/logs';
import { useSaveTransportSetting, useTransportSetting } from '@/api/transportSettings';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';
import {
  useBuildGuard, useMailBounce, useRotateSecret, useSaveBuildGuard,
  useSaveMailBounce, useSecrets, useSetSuppression, useVerifyBuildToken,
  type BounceCfg, type BuildGuardCfg,
} from '@/api/securityCompletion';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { MailProviderMobilePanel } from '@/components/mobile/MailProviderMobilePanel';

/**
 * Settings > Alerts > Mail: the COMPLETE email (SMTP) channel settings (migration 9623). Every field the activation
 * needs is present — host, port, TLS mode, username, password (write-only), from address, certificate check — and the
 * channel is OFF by default. The values are entered here and kept in the sealed dormant store (migration 12225:
 * the password is sealed write-only, has_secret only). Nothing is activated here:
 * with no SMTP configured mail is only logged, and the test-mail endpoint answers 422 mail_not_configured. When the
 * admin enters the values on the server, the page shows them, the test mail proves them, and the channel works at once.
 */
export function EmailChannelSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useMailStatus();
  const test = useSendTestMail();
  const stored = useTransportSetting('smtp');
  const saveStored = useSaveTransportSetting('smtp');
  const s = q.data?.settings ?? null;
  const [host, setHost] = useState('');
  const [port, setPort] = useState('');
  const [tls, setTls] = useState('starttls');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [from, setFrom] = useState('');
  const [verifyCert, setVerifyCert] = useState(true);
  const [checked, setChecked] = useState(false);
  const [seeded, setSeeded] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [reason, setReason] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [provider, setProvider] = useState('smtp');
  const [fromName, setFromName] = useState('');
  const [domain, setDomain] = useState('');
  const [apiBase, setApiBase] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [mappingText, setMappingText] = useState('');
  const saveWebhook = useSaveMailWebhookSecret();
  const testProvider = useTestMailProvider();
  const deleteProvider = useDeleteMailProvider();
  const saveMapping = useSaveMailFieldMapping();
  const isApi = provider === 'resend' || provider === 'sendgrid' || provider === 'mailgun';
  const deliveryEvents = useMailDeliveryEvents(provider as MailApiProvider);
  const providerResources = useMailProviderResources(provider as MailApiProvider, isApi && enabled);
  // Seed the form once from the stored values (or the live settings): adjusting state during
  // render is the React-recommended alternative to an effect for this.
  if (!seeded && stored.data && Object.keys(stored.data.config).length > 0) {
    const c = stored.data.config;
    setSeeded(true);
    setHost(String(c.host ?? '')); setPort(c.port ? String(c.port) : ''); setTls(String(c.tls ?? 'starttls'));
    setFrom(String(c.from ?? '')); setUsername(String(c.username ?? '')); setVerifyCert(c.verify_certificate !== false);
    setProvider(String(c.provider ?? 'smtp')); setFromName(String(c.from_name ?? ''));
    setDomain(String(c.domain ?? '')); setApiBase(String(c.api_base ?? ''));
    setEnabled(stored.data.enabled);
  } else if (!seeded && s) {
    setSeeded(true);
    setHost(s.host);
    setPort(String(s.port));
    setTls(s.tls);
    setFrom(s.from);
    setVerifyCert(s.verify_certificate);
  }
  if (!q.data) return <QueryFallback queries={[q]} testid="email-channel-loading" />;
  const d = q.data;
  const portN = Number(port);
  const errs: Record<string, string> = {};
  if (provider === 'smtp' && !/^[A-Za-z0-9.-]{1,253}$/.test(host.trim())) errs.host = 'emailchan.err_host';
  if (provider === 'smtp' && (!Number.isInteger(portN) || portN < 1 || portN > 65535)) errs.port = 'emailchan.err_port';
  if (provider !== 'smtp' && !password && !stored.data?.has_secret) errs.password = 'emailchan.err_password';
  if (provider === 'mailgun' && !/^[A-Za-z0-9.-]{1,253}$/.test(domain.trim())) errs.domain = 'emailchan.err_host';
  if (!/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(from.trim())) errs.from = 'emailchan.err_from';
  if (username.trim() && !password && !stored.data?.has_secret) errs.password = 'emailchan.err_password';
  const bad = Object.keys(errs).length > 0;
  const counts = d.counts;
  return (
    <section className="card space-y-3 p-4" data-testid="email-channel-settings">
      <h2 className="font-bold">{t('emailchan.title')}</h2>
      <p className="text-sm text-mute">{t('emailchan.note')}</p>
      <MailProviderMobilePanel />
      <p className="text-sm" data-testid="email-channel-state">
        {t(`emailchan.state_${d.state}`)}
      </p>
      {s ? (
        <dl className="grid max-w-xl grid-cols-2 gap-2 text-sm" data-testid="email-channel-effective">
          <div className="card p-3"><dt className="text-mute">{t('emailchan.host')}</dt><dd className="mono" dir="ltr">{s.host}</dd></div>
          <div className="card p-3"><dt className="text-mute">{t('emailchan.port')}</dt><dd className="mono" dir="ltr">{s.port}</dd></div>
          <div className="card p-3"><dt className="text-mute">{t('emailchan.tls')}</dt><dd className="mono" dir="ltr">{s.tls}</dd></div>
          <div className="card p-3"><dt className="text-mute">{t('emailchan.from')}</dt><dd className="mono" dir="ltr">{s.from}</dd></div>
          <div className="card p-3"><dt className="text-mute">{t('emailchan.auth')}</dt><dd>{t(s.auth ? 'emailchan.auth_yes' : 'emailchan.auth_no')}</dd></div>
          <div className="card p-3"><dt className="text-mute">{t('emailchan.verify_cert')}</dt><dd>{t(s.verify_certificate ? 'emailchan.yes' : 'emailchan.no')}</dd></div>
        </dl>
      ) : (
        <p className="text-sm text-mute" data-testid="email-channel-unconfigured">{t('emailchan.unconfigured')}</p>
      )}
      <div className="text-xs text-mute" data-testid="email-channel-counts">
        {t('emailchan.counts', { queued: counts.queued ?? 0, sent: counts.sent_24h ?? 0, logged: counts.logged_24h ?? 0, dead: counts.dead_24h ?? 0 })}
      </div>
      {d.last_error && <p className="text-xs text-danger" data-testid="email-channel-last-error">{t('emailchan.last_error', { text: d.last_error })}</p>}
      {d.last_sent_at && <p className="text-xs text-mute">{t('emailchan.last_sent', { at: new Date(d.last_sent_at).toLocaleString(i18n.language) })}</p>}
      {d.verified_at && <p className="text-xs text-mute">{t('emailchan.verified_at', { at: new Date(d.verified_at).toLocaleString(i18n.language) })}</p>}

      <fieldset className="space-y-2 rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{t('emailchan.form_title')}</legend>
        <p className="text-xs text-mute">{t('emailchan.form_note')}</p>
        <label className="block text-sm">{t('emailchan.provider')}
          <select className="input mt-1 w-full" data-testid="emailchan-provider" value={provider}
            onChange={(e) => { setProvider(e.target.value); setChecked(false); }}>
            <option value="smtp">{t('emailchan.provider_smtp')}</option>
            <option value="resend">Resend</option>
            <option value="sendgrid">SendGrid</option>
            <option value="mailgun">Mailgun</option>
          </select>
        </label>
        {provider !== 'smtp' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">{t('emailchan.from_name')}
              <input className="input mt-1 w-full" data-testid="emailchan-from-name" value={fromName} maxLength={200} onChange={(e) => { setFromName(e.target.value); setChecked(false); }} />
            </label>
            <label className="block text-sm">{t('emailchan.domain')}
              <input className="input mt-1 w-full" dir="ltr" data-testid="emailchan-domain" value={domain} maxLength={253} onChange={(e) => { setDomain(e.target.value); setChecked(false); }} />
              {errs.domain && <span className="text-xs text-danger">{t(errs.domain)}</span>}
            </label>
            <label className="block text-sm">{t('emailchan.api_base')}
              <input className="input mt-1 w-full" dir="ltr" data-testid="emailchan-api-base" value={apiBase} maxLength={500} placeholder="https://" onChange={(e) => { setApiBase(e.target.value); setChecked(false); }} />
            </label>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">{t('emailchan.host')}
            <input className="input mt-1 w-full" dir="ltr" data-testid="emailchan-host" value={host} maxLength={253} onChange={(e) => { setHost(e.target.value); setChecked(false); }} />
            {errs.host && <span className="text-xs text-danger">{t(errs.host)}</span>}
          </label>
          <label className="block text-sm">{t('emailchan.port')}
            <input className="input mt-1 w-full" dir="ltr" inputMode="numeric" data-testid="emailchan-port" value={port} onChange={(e) => { setPort(e.target.value); setChecked(false); }} />
            {errs.port && <span className="text-xs text-danger">{t(errs.port)}</span>}
          </label>
          <label className="block text-sm">{t('emailchan.tls')}
            <Select className="input mt-1 w-full" dir="ltr" data-testid="emailchan-tls" value={tls} onChange={(e) => { setTls(e.target.value); setChecked(false); }}>
              <option value="starttls">STARTTLS</option>
              <option value="tls">TLS</option>
              <option value="none">{t('emailchan.tls_none')}</option>
            </Select>
          </label>
          <label className="block text-sm">{t('emailchan.from')}
            <input className="input mt-1 w-full" dir="ltr" type="email" data-testid="emailchan-from" value={from} maxLength={320} onChange={(e) => { setFrom(e.target.value); setChecked(false); }} />
            {errs.from && <span className="text-xs text-danger">{t(errs.from)}</span>}
          </label>
          <label className="block text-sm">{t('emailchan.username')}
            <input className="input mt-1 w-full" dir="ltr" data-testid="emailchan-username" value={username} maxLength={320} autoComplete="username" onChange={(e) => { setUsername(e.target.value); setChecked(false); }} />
          </label>
          <label className="block text-sm">{t('emailchan.password')}
            <input className="input mt-1 w-full" dir="ltr" type="password" data-testid="emailchan-password" value={password} maxLength={500} autoComplete="new-password" onChange={(e) => { setPassword(e.target.value); setChecked(false); }} />
            <span className="text-xs text-mute">{t('emailchan.password_hint')}</span>
            {errs.password && <span className="block text-xs text-danger">{t(errs.password)}</span>}
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="emailchan-verify-cert" checked={verifyCert} onChange={(e) => setVerifyCert(e.target.checked)} />
          {t('emailchan.verify_cert')}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="emailchan-enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          {t('emailchan.enabled')}
        </label>
        {stored.data?.has_secret && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid="emailchan-clear-secret" checked={clearSecret} onChange={(e) => setClearSecret(e.target.checked)} />
            {t('emailchan.clear_secret')}
          </label>
        )}
        <label className="block text-sm">{t('emailchan.reason')}
          <input className="input mt-1 w-full" data-testid="emailchan-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </label>
        <button className="btn" data-testid="emailchan-check" disabled={bad || reason.trim().length < 3 || saveStored.isPending}
          onClick={() => saveStored.mutate(
            { enabled, reason: reason.trim(), version: stored.data?.version, clear_secret: clearSecret,
              ...(password ? { secret: password } : {}),
              config: provider === 'smtp'
                ? { provider, host: host.trim(), port: portN, tls, from: from.trim(), verify_certificate: verifyCert,
                    ...(username.trim() ? { username: username.trim() } : {}) }
                : { provider, from: from.trim(), from_name: fromName.trim(),
                    ...(domain.trim() ? { domain: domain.trim() } : {}),
                    ...(apiBase.trim() ? { api_base: apiBase.trim() } : {}) } },
            { onSuccess: () => { setChecked(true); setPassword(''); toast(t('emailchan.saved')); },
              onError: (err) => toast(errText(err, t)) })}>
          {t('emailchan.save')}
        </button>
        {saveStored.isError && <p className="text-xs text-danger" data-testid="emailchan-save-error">{errText(saveStored.error, t)}</p>}
        {checked && !bad && (
          <div className="text-sm" data-testid="emailchan-checked">
            <p className="font-semibold">{t('emailchan.checked_ok')}</p>
            <p className="text-xs text-mute">{t('emailchan.activation')}</p>
          </div>
        )}
      </fieldset>


      {isApi && (
        <div className="space-y-2 rounded-md border border-line p-3" data-testid="emailchan-provider-panel">
          <h3 className="text-sm font-semibold">{t('emailchan.provider_panel')}</h3>
          <p className="text-xs text-mute">{t('emailchan.provider_panel_note')}</p>
          <label className="block text-sm">{t('emailchan.webhook_secret')}
            <input className="input mt-1 w-full" dir="ltr" type="password" data-testid="emailchan-webhook-secret" value={webhookSecret} maxLength={4000} autoComplete="new-password" onChange={(e) => setWebhookSecret(e.target.value)} />
            <span className="text-xs text-mute">{t('emailchan.webhook_secret_hint')}</span>
          </label>
          <div className="flex flex-wrap gap-2">
            <button className="btn" data-testid="emailchan-webhook-save" disabled={webhookSecret.trim().length < 8 || reason.trim().length < 3 || saveWebhook.isPending}
              onClick={() => saveWebhook.mutate({ provider: provider as MailApiProvider, webhook_secret: webhookSecret.trim(), reason: reason.trim() },
                { onSuccess: () => { setWebhookSecret(''); toast(t('emailchan.webhook_saved')); }, onError: (err) => toast(errText(err, t)) })}>
              {t('emailchan.webhook_save')}
            </button>
            <button className="btn" data-testid="emailchan-provider-test" disabled={reason.trim().length < 3 || testProvider.isPending}
              onClick={() => testProvider.mutate({ provider: provider as MailApiProvider, reason: reason.trim() },
                { onSuccess: (r) => toast(t(r.ok ? 'emailchan.provider_test_ok' : 'emailchan.provider_test_failed')), onError: (err) => toast(errText(err, t)) })}>
              {t('emailchan.provider_test')}
            </button>
            <button className="btn" data-testid="emailchan-provider-delete" disabled={reason.trim().length < 3 || deleteProvider.isPending}
              onClick={() => deleteProvider.mutate({ provider: provider as MailApiProvider, reason: reason.trim() },
                { onSuccess: () => toast(t('emailchan.provider_deleted')), onError: (err) => toast(errText(err, t)) })}>
              {t('emailchan.provider_delete')}
            </button>
          </div>
          {testProvider.data && <p className="text-xs" data-testid="emailchan-provider-test-result">{testProvider.data.detail}</p>}
          <div className="text-xs text-mute" data-testid="emailchan-field-mapping">
            <p className="font-semibold">{t('emailchan.field_mapping')}</p>
            <ul className="list-disc ps-5">
              <li>{t('emailchan.map_delivered')}</li>
              <li>{t('emailchan.map_bounce')}</li>
              <li>{t('emailchan.map_complaint')}</li>
              <li>{t('emailchan.map_unsubscribe')}</li>
            </ul>
            <p>{t('emailchan.suppressed_counts', { suppressed: counts.suppressed_24h ?? 0 })}</p>
          </div>
          <label className="block text-sm">{t('emailchan.mapping_custom')}
            <input className="input mt-1 w-full" dir="ltr" data-testid="emailchan-mapping-custom" value={mappingText} maxLength={500}
              aria-label={t('emailchan.mapping_custom_hint')} onChange={(e) => setMappingText(e.target.value)} />
            <span className="text-xs text-mute">{t('emailchan.mapping_custom_hint')}</span>
          </label>
          <button className="btn" data-testid="emailchan-mapping-save" disabled={reason.trim().length < 3 || saveMapping.isPending}
            onClick={() => {
              const mapping: Record<string, string> = {};
              for (const part of mappingText.split(',')) {
                const [k, v] = part.split('=').map((x) => x.trim());
                if (k && v) mapping[k] = v;
              }
              saveMapping.mutate({ provider: provider as MailApiProvider, mapping, reason: reason.trim() },
                { onSuccess: () => toast(t('emailchan.mapping_saved')), onError: (err) => toast(errText(err, t)) });
            }}>
            {t('emailchan.mapping_save')}
          </button>
          <div className="text-xs" data-testid="emailchan-delivery-log">
            <p className="font-semibold">{t('emailchan.delivery_log')}</p>
            <ul className="space-y-1">
              {(((deliveryEvents.data as { items?: Record<string, unknown>[] } | undefined)?.items) ?? []).slice(0, 20).map((e, i) => (
                <li key={String(e.id ?? i)} className="flex flex-wrap gap-2">
                  <span className="mono" dir="ltr">{String(e.kind ?? '')}</span>
                  <span>{String(e.local_outcome ?? '')}</span>
                  <span className="text-mute">{String(e.recipient ?? '')}</span>
                  {e.conflict === true && <span className="text-danger">{t('emailchan.conflict')}</span>}
                </li>
              ))}
            </ul>
          </div>
          {providerResources.data && (
            <div className="text-xs" data-testid="emailchan-provider-resources">
              <p className="font-semibold">{t('emailchan.provider_resources')}</p>
              <p className="text-mute">{t('emailchan.provider_resources_count', { n: providerResources.data.items.length })}</p>
            </div>
          )}
        </div>
      )}

      <div className="space-y-2 rounded-md border border-line p-3">
        <h3 className="text-sm font-semibold">{t('emailchan.test_title')}</h3>
        <p className="text-xs text-mute">{t('emailchan.test_note')}</p>
        <button className="btn btn-accent" data-testid="emailchan-test" disabled={test.isPending} onClick={() => test.mutate(undefined, { onSuccess: () => toast(t('emailchan.test_sent')) })}>
          {t('emailchan.test')}
        </button>
        {test.isError && <p className="text-xs text-danger" data-testid="emailchan-test-error">{errText(test.error, t)}</p>}
        {test.data && (
          <p className="text-xs" data-testid="emailchan-test-result">
            {t(test.data.outcome === 'sent' ? 'emailchan.test_ok' : 'emailchan.test_failed', { to: test.data.to })}
            {test.data.error ? ` (${test.data.error})` : ''}
          </p>
        )}
      </div>
      <SecurityCompletionSettings />
    </section>
  );
}

/**
 * Security completion (99985) section of this Mail settings screen (no separate settings page, decision 520; its settings are declared in settings_registry against this screen): the sealed-secret
 * registry (one permission per secret, rotation wired for every store), the
 * signed mail bounce/complaint webhook with its suppression list, and the
 * mobile build-trigger limits with the attempt audit. Values are never
 * shown; a generated bounce signing secret is shown once after rotation.
 */
const AR: Record<string, string> = {
  reason: 'السبب (مطلوب لكل تغيير أدناه)', secrets_title: 'الأسرار المختومة — صلاحية لكل سر',
  secrets_note: 'التدوير يعيد ختم القيمة المخزنة بالمفتاح النشط. السر الذي لا تملك عرضه لا يظهر.',
  has_secret: 'مخزن', no_secret: 'غير مدخل', replace_on_screen: 'يُستبدل من شاشته',
  generate: 'توليد جديد', rotate: 'تدوير', rotated: 'تم التدوير',
  secret_once: 'سر التوقيع — يظهر مرة واحدة، أدخله عند المزود الآن:',
  bounce_title: 'ويبهوك ارتداد/شكوى البريد وقائمة الكبح',
  bounce_note: 'وجّه ويبهوك المزود إلى POST /mail/bounce-webhook مع ترويستي x-mail-timestamp وx-mail-signature. الارتداد الصلب والشكوى يكبحان العنوان قبل الإرسال التالي.',
  enabled: 'مفعّل', provider: 'المزود', save: 'حفظ', saved: 'تم الحفظ',
  suppress_hard_bounce: 'كبح الارتداد الصلب', suppress_complaint: 'كبح الشكوى',
  suppress_dropped: 'كبح المسقط', notify_admins: 'إشعار المشرفين',
  exempt_mandatory: 'استثناء البريد الأمني الإلزامي',
  soft_bounce_threshold: 'حد الارتداد الناعم', soft_window_days: 'نافذة الارتداد الناعم (أيام)',
  suppression_days: 'مدة الكبح (أيام، 0 = دائم)', rate_limit_per_minute: 'حد الويبهوك في الدقيقة',
  manual_address: 'كبح عنوان يدويًا', suppress: 'كبح', release: 'تحرير', released: 'محرر',
  build_title: 'حدود إطلاق بناء الجوال والمحاولات',
  dispatch_per_hour: 'إطلاقات في الساعة', exchange_per_15min: 'تبادلات في 15 دقيقة',
  release_per_hour: 'تسجيلات إصدار في الساعة', token_ttl_minutes: 'عمر التوكن (دقائق)',
  server_url_allowlist: 'قائمة server_url المسموحة (أصل https واحد في كل سطر، مطابقة تامة)',
  build_repository: 'مستودع البناء الوحيد (owner/name)',
  pat_expires_at: 'تاريخ انتهاء التوكن',
  pat_note: 'التوكن: fine-grained PAT فقط، مستودع البناء وحده، Actions قراءة وكتابة فقط ولا شيء غيرها. التحقق يثبت ذلك عند GitHub ويُسجَّل في التدقيق.',
  verify_token: 'التحقق من نطاق التوكن', token_verified: 'تم التحقق: Actions فقط على مستودع البناء',
};

function SecurityCompletionSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const secrets = useSecrets();
  const rotate = useRotateSecret();
  const bounce = useMailBounce();
  const saveBounce = useSaveMailBounce();
  const setSuppression = useSetSuppression();
  const guard = useBuildGuard();
  const saveGuard = useSaveBuildGuard();
  const verifyToken = useVerifyBuildToken();
  const [patVerdict, setPatVerdict] = useState('');
  const [reason, setReason] = useState('');
  const [once, setOnce] = useState('');
  const [manualAddress, setManualAddress] = useState('');
  const ar = i18n.language.startsWith('ar');
  const tt = (key: string, en: string) => (ar ? AR[key.replace('secc.', '')] ?? en : t(key, { defaultValue: en }));
  const cfg: BounceCfg | undefined = bounce.data?.cfg;
  const [draft, setDraft] = useState<BounceCfg | null>(null);
  const shown = draft ?? cfg;
  const guardCfg: BuildGuardCfg = guard.data?.cfg ?? {
    dispatch_per_hour: 10, exchange_per_15min: 20, release_per_hour: 20, token_ttl_minutes: 30,
    server_url_allowlist: [], build_repository: '', pat_expires_at: null,
  };
  const [guardDraft, setGuardDraft] = useState<BuildGuardCfg | null>(null);
  const shownGuard = guardDraft ?? guardCfg;
  const reasonOk = reason.trim().length >= 3;
  const bounceDirty = draft !== null && cfg !== undefined && JSON.stringify(draft) !== JSON.stringify(cfg);
  const guardDirty = guardDraft !== null && JSON.stringify(guardDraft) !== JSON.stringify(guardCfg);

  return (
    <div className="space-y-4" data-testid="security-completion-settings">
      <UnsavedGuard scope="settings" dirty={bounceDirty || guardDirty} label={t('ui.guard_settings')} needsReason
        onSave={async (why) => {
          const r = why.trim().length >= 3 ? why.trim() : reason.trim();
          if (bounceDirty && shown) { await saveBounce.mutateAsync({ ...shown, reason: r }); setDraft(null); }
          if (guardDirty) { await saveGuard.mutateAsync({ ...shownGuard, reason: r }); setGuardDraft(null); }
          return true;
        }} />
      <label className="block text-sm">{tt('secc.reason', 'Reason (required for every change below)')}
        <input className="input mt-1 w-full" data-testid="secc-reason" value={reason} maxLength={1000}
          onChange={(e) => setReason(e.target.value)} />
      </label>

      <fieldset className="space-y-2 rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{tt('secc.secrets_title', 'Sealed secrets — one permission each')}</legend>
        <p className="text-xs text-mute">{tt('secc.secrets_note', 'Rotation re-seals the stored value under the active key. A secret you may not view is not listed.')}</p>
        {(secrets.data?.items ?? []).map((s) => (
          <div key={s.key} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`secc-secret-${s.key}`}>
            <span className="font-medium">{ar ? s.label_ar : s.label_en}</span>
            <span className="mono text-xs text-mute" dir="ltr">{s.key}</span>
            <span className="text-xs">{s.has_secret ? tt('secc.has_secret', 'stored') : tt('secc.no_secret', 'not entered')}</span>
            <span className="mono text-xs text-mute" dir="ltr">{s.module_key}</span>
            {s.rotation === 'replace' ? (
              <span className="text-xs text-mute">{tt('secc.replace_on_screen', 'Replace on its own screen')}</span>
            ) : (
              <button className="btn" disabled={!s.can_rotate || !reasonOk || rotate.isPending}
                data-testid={`secc-rotate-${s.key}`}
                onClick={() => rotate.mutate({ key: s.key, reason: reason.trim() }, {
                  onSuccess: (r) => { if (r.signing_secret_once) setOnce(r.signing_secret_once); toast(tt('secc.rotated', 'Rotated')); },
                  onError: (err) => toast(errText(err, t)),
                })}>
                {s.rotation === 'generate' ? tt('secc.generate', 'Generate new') : tt('secc.rotate', 'Rotate')}
              </button>
            )}
          </div>
        ))}
        {once && (
          <p className="text-sm" data-testid="secc-signing-secret-once">
            {tt('secc.secret_once', 'Signing secret — shown once, enter it at the provider now:')}{' '}
            <span className="mono" dir="ltr">{once}</span>
          </p>
        )}
      </fieldset>

      {shown && (
        <fieldset className="space-y-2 rounded-md border border-line p-3">
          <legend className="px-1 text-sm font-semibold">{tt('secc.bounce_title', 'Mail bounce / complaint webhook and suppression')}</legend>
          <p className="text-xs text-mute">
            {tt('secc.bounce_note', 'Point the provider webhook at POST /mail/bounce-webhook with headers x-mail-timestamp and x-mail-signature (sha256 HMAC of timestamp.body). Hard bounces and complaints suppress the address before the next send.')}
            {' '}{bounce.data?.has_secret ? tt('secc.has_secret', 'stored') : tt('secc.no_secret', 'not entered')}
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid="secc-bounce-enabled" checked={shown.enabled}
              onChange={(e) => setDraft({ ...shown, enabled: e.target.checked })} />
            {tt('secc.enabled', 'Enabled')}
          </label>
          <label className="block text-sm">{tt('secc.provider', 'Provider')}
            <select className="input mt-1 w-full" dir="ltr" data-testid="secc-bounce-provider" value={shown.provider}
              onChange={(e) => setDraft({ ...shown, provider: e.target.value })}>
              {['generic', 'resend', 'sendgrid', 'mailgun', 'ses'].map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          {(['suppress_hard_bounce', 'suppress_complaint', 'suppress_dropped', 'notify_admins', 'exempt_mandatory'] as const).map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid={`secc-bounce-${k}`} checked={shown[k]}
                onChange={(e) => setDraft({ ...shown, [k]: e.target.checked })} />
              {tt(`secc.${k}`, k)}
            </label>
          ))}
          {(['soft_bounce_threshold', 'soft_window_days', 'suppression_days', 'rate_limit_per_minute'] as const).map((k) => (
            <label key={k} className="block text-sm">{tt(`secc.${k}`, k)}
              <input className="input mt-1 w-full" dir="ltr" inputMode="numeric" data-testid={`secc-bounce-${k}`}
                value={String(shown[k])}
                onChange={(e) => setDraft({ ...shown, [k]: Number(e.target.value) || 0 })} />
            </label>
          ))}
          <button className="btn" data-testid="secc-bounce-save" disabled={!reasonOk || saveBounce.isPending}
            onClick={() => saveBounce.mutate({ ...shown, reason: reason.trim() }, {
              onSuccess: () => toast(tt('secc.saved', 'Saved')),
              onError: (err) => toast(errText(err, t)),
            })}>
            {tt('secc.save', 'Save')}
          </button>
          <div className="flex flex-wrap items-end gap-2">
            <label className="block text-sm">{tt('secc.manual_address', 'Suppress an address manually')}
              <input className="input mt-1 w-full" dir="ltr" type="email" data-testid="secc-manual-address"
                value={manualAddress} onChange={(e) => setManualAddress(e.target.value)} />
            </label>
            <button className="btn" data-testid="secc-manual-add" disabled={!reasonOk || !manualAddress.includes('@')}
              onClick={() => setSuppression.mutate({ address: manualAddress.trim(), active: true, reason: reason.trim() }, {
                onSuccess: () => { setManualAddress(''); toast(tt('secc.saved', 'Saved')); },
                onError: (err) => toast(errText(err, t)),
              })}>
              {tt('secc.suppress', 'Suppress')}
            </button>
          </div>
          {(bounce.data?.items ?? []).map((s) => (
            <div key={s.address} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`secc-suppression-${s.address}`}>
              <span className="mono" dir="ltr">{s.address}</span>
              <span className="text-xs">{s.reason} · {s.provider} · ×{s.hits}</span>
              <span className="text-xs text-mute">{new Date(s.last_at).toLocaleString(i18n.language)}</span>
              {s.active ? (
                <button className="btn" disabled={!reasonOk}
                  onClick={() => setSuppression.mutate({ address: s.address, active: false, reason: reason.trim() }, {
                    onError: (err) => toast(errText(err, t)),
                  })}>
                  {tt('secc.release', 'Release')}
                </button>
              ) : <span className="text-xs text-mute">{tt('secc.released', 'released')}</span>}
            </div>
          ))}
        </fieldset>
      )}

      <fieldset className="space-y-2 rounded-md border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{tt('secc.build_title', 'Mobile build trigger limits and attempts')}</legend>
        {(['dispatch_per_hour', 'exchange_per_15min', 'release_per_hour', 'token_ttl_minutes'] as const).map((k) => (
          <label key={k} className="block text-sm">{tt(`secc.${k}`, k)}
            <input className="input mt-1 w-full" dir="ltr" inputMode="numeric" data-testid={`secc-guard-${k}`}
              value={String(shownGuard[k] ?? '')}
              onChange={(e) => setGuardDraft({ ...shownGuard, [k]: Number(e.target.value) || 0 })} />
          </label>
        ))}
        <label className="block text-sm">{tt('secc.server_url_allowlist', 'server_url allowlist (one bare https origin per line, exact match)')}
          <textarea className="input mt-1 w-full" dir="ltr" rows={3} data-testid="secc-guard-server-url-allowlist"
            value={(shownGuard.server_url_allowlist ?? []).join('\n')}
            onChange={(e) => setGuardDraft({
              ...shownGuard,
              server_url_allowlist: e.target.value.split('\n').map((v) => v.trim()).filter(Boolean),
            })} />
        </label>
        <label className="block text-sm">{tt('secc.build_repository', 'The one build repository (owner/name)')}
          <input className="input mt-1 w-full" dir="ltr" data-testid="secc-guard-build-repository"
            value={shownGuard.build_repository ?? ''}
            onChange={(e) => setGuardDraft({ ...shownGuard, build_repository: e.target.value.trim() })} />
        </label>
        <label className="block text-sm">{tt('secc.pat_expires_at', 'Token expiry date')}
          <input className="input mt-1 w-full" dir="ltr" type="date" data-testid="secc-guard-pat-expires-at"
            value={shownGuard.pat_expires_at ?? ''}
            onChange={(e) => setGuardDraft({ ...shownGuard, pat_expires_at: e.target.value || null })} />
        </label>
        <p className="text-xs text-mute">{tt('secc.pat_note',
          'Token: a fine-grained PAT only, the build repository alone, Actions read/write and nothing else. Verification proves that scope at GitHub and is audited.')}</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn" data-testid="secc-guard-save" disabled={!reasonOk || saveGuard.isPending}
            onClick={() => saveGuard.mutate({ ...shownGuard, reason: reason.trim() }, {
              onSuccess: () => toast(tt('secc.saved', 'Saved')),
              onError: (err) => toast(errText(err, t)),
            })}>
            {tt('secc.save', 'Save')}
          </button>
          <button className="btn" data-testid="secc-guard-verify-token" disabled={!reasonOk || verifyToken.isPending}
            onClick={() => verifyToken.mutate({ reason: reason.trim() }, {
              onSuccess: (r) => {
                setPatVerdict(`${tt('secc.token_verified', 'Verified: Actions only on the build repository')} — ${r.repository}`);
                toast(tt('secc.token_verified', 'Verified: Actions only on the build repository'));
              },
              onError: (err) => { setPatVerdict(''); toast(errText(err, t)); },
            })}>
            {tt('secc.verify_token', 'Verify token scope')}
          </button>
        </div>
        {patVerdict && <p className="text-sm" data-testid="secc-guard-pat-verdict">{patVerdict}</p>}
        {(guard.data?.items ?? []).slice(0, 20).map((a, i) => (
          <div key={i} className="flex flex-wrap gap-2 text-xs" data-testid="secc-build-attempt">
            <span>{new Date(a.created_at).toLocaleString(i18n.language)}</span>
            <span className="mono" dir="ltr">{a.door}</span>
            <span>{a.platform ?? ''}</span>
            <span>{a.outcome}</span>
            <span className="text-mute">{a.reason_code}</span>
          </div>
        ))}
      </fieldset>
    </div>
  );
}
