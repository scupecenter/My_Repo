import { useState } from 'react';

import { useTranslation } from 'react-i18next';
import { useMailStatus, useSendTestMail, useSaveMailWebhookSecret, useTestMailProvider, useDeleteMailProvider, type MailApiProvider } from '@/api/logs';
import { useSaveTransportSetting, useTransportSetting } from '@/api/transportSettings';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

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
  const saveWebhook = useSaveMailWebhookSecret();
  const testProvider = useTestMailProvider();
  const deleteProvider = useDeleteMailProvider();
  const [webhookSecret, setWebhookSecret] = useState('');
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
  const [apiDomain, setApiDomain] = useState('');
  const [apiHost, setApiHost] = useState('api.mailgun.net');
  // Seed the form once from the stored values (or the live settings): adjusting state during
  // render is the React-recommended alternative to an effect for this.
  if (!seeded && stored.data && Object.keys(stored.data.config).length > 0) {
    const c = stored.data.config;
    setSeeded(true);
    setHost(String(c.host ?? '')); setPort(c.port ? String(c.port) : ''); setTls(String(c.tls ?? 'starttls'));
    setFrom(String(c.from ?? '')); setUsername(String(c.username ?? '')); setVerifyCert(c.verify_certificate !== false);
    setProvider(String(c.provider ?? 'smtp')); setFromName(String(c.from_name ?? '')); setApiDomain(String(c.api_domain ?? '')); setApiHost(String(c.api_host ?? 'api.mailgun.net'));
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
  const isApi = provider !== 'smtp';
  if (!isApi && !/^[A-Za-z0-9.-]{1,253}$/.test(host.trim())) errs.host = 'emailchan.err_host';
  if (!isApi && (!Number.isInteger(portN) || portN < 1 || portN > 65535)) errs.port = 'emailchan.err_port';
  if (!/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(from.trim())) errs.from = 'emailchan.err_from';
  if (!isApi && username.trim() && !password && !stored.data?.has_secret) errs.password = 'emailchan.err_password';
  if (isApi && !password && !stored.data?.has_secret) errs.password = 'emailchan.err_api_key';
  if (provider === 'mailgun' && !/^[A-Za-z0-9.-]{1,253}$/.test(apiDomain.trim())) errs.apiDomain = 'emailchan.err_api_domain';
  const bad = Object.keys(errs).length > 0;
  const counts = d.counts;
  return (
    <section className="card space-y-3 p-4" data-testid="email-channel-settings">
      <h2 className="font-bold">{t('emailchan.title')}</h2>
      <p className="text-sm text-mute">{t('emailchan.note')}</p>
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
          <select className="input mt-1 w-full" dir="ltr" data-testid="emailchan-provider" value={provider} onChange={(e) => { setProvider(e.target.value); setChecked(false); }}>
            <option value="smtp">SMTP</option>
            <option value="resend">Resend</option>
            <option value="sendgrid">SendGrid</option>
            <option value="mailgun">Mailgun</option>
          </select>
        </label>
        {isApi && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">{t('emailchan.from_name')}
              <input className="input mt-1 w-full" data-testid="emailchan-from-name" value={fromName} maxLength={120} onChange={(e) => { setFromName(e.target.value); setChecked(false); }} />
            </label>
            {provider === 'mailgun' && (
              <label className="block text-sm">{t('emailchan.api_domain')}
                <input className="input mt-1 w-full" dir="ltr" data-testid="emailchan-api-domain" value={apiDomain} maxLength={253} onChange={(e) => { setApiDomain(e.target.value); setChecked(false); }} />
                {errs.apiDomain && <span className="text-xs text-danger">{t(errs.apiDomain)}</span>}
              </label>
            )}
            {provider === 'mailgun' && (
              <label className="block text-sm">{t('emailchan.api_host')}
                <select className="input mt-1 w-full" dir="ltr" data-testid="emailchan-api-host" value={apiHost} onChange={(e) => { setApiHost(e.target.value); setChecked(false); }}>
                  <option value="api.mailgun.net">{t('emailchan.api_host_us')}</option>
                  <option value="api.eu.mailgun.net">{t('emailchan.api_host_eu')}</option>
                </select>
              </label>
            )}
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
            <select className="input mt-1 w-full" dir="ltr" data-testid="emailchan-tls" value={tls} onChange={(e) => { setTls(e.target.value); setChecked(false); }}>
              <option value="starttls">STARTTLS</option>
              <option value="tls">TLS</option>
              <option value="none">{t('emailchan.tls_none')}</option>
            </select>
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
              config: isApi
                ? { provider, from: from.trim(), ...(fromName.trim() ? { from_name: fromName.trim() } : {}),
                    ...(provider === 'mailgun' ? { api_domain: apiDomain.trim(), api_host: apiHost } : {}) }
                : { provider: 'smtp', host: host.trim(), port: portN, tls, from: from.trim(), verify_certificate: verifyCert,
                    ...(username.trim() ? { username: username.trim() } : {}) } },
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
            <p>{t('emailchan.delivery_log')}</p>
          </div>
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
    </section>
  );
}
