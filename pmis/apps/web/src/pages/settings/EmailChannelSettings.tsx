import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMailStatus, useSendTestMail } from '@/api/logs';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings > Alerts > Mail: the COMPLETE email (SMTP) channel settings (migration 9620). Every field the activation
 * needs is present — host, port, TLS mode, username, password (write-only), from address, certificate check — and the
 * channel is OFF by default. The values live in the server environment file (SMTP_HOST, SMTP_PORT, SMTP_TLS,
 * SMTP_USER, SMTP_PASS, SMTP_FROM); the app never stores keys, the same rule as web push. Nothing is activated here:
 * with no SMTP configured mail is only logged, and the test-mail endpoint answers 422 mail_not_configured. When the
 * admin enters the values on the server, the page shows them, the test mail proves them, and the channel works at once.
 */
export function EmailChannelSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useMailStatus();
  const test = useSendTestMail();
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
  useEffect(() => {
    if (s && !seeded) {
      setSeeded(true);
      setHost(s.host);
      setPort(String(s.port));
      setTls(s.tls);
      setFrom(s.from);
      setVerifyCert(s.verify_certificate);
    }
  }, [s, seeded]);
  if (!q.data) return <QueryFallback queries={[q]} testid="email-channel-loading" />;
  const d = q.data;
  const portN = Number(port);
  const errs: Record<string, string> = {};
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(host.trim())) errs.host = 'emailchan.err_host';
  if (!Number.isInteger(portN) || portN < 1 || portN > 65535) errs.port = 'emailchan.err_port';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(from.trim())) errs.from = 'emailchan.err_from';
  if (username.trim() && !password) errs.password = 'emailchan.err_password';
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
        <button className="btn" data-testid="emailchan-check" disabled={bad} onClick={() => setChecked(true)}>
          {t('emailchan.check')}
        </button>
        {checked && !bad && (
          <div className="text-sm" data-testid="emailchan-checked">
            <p className="font-semibold">{t('emailchan.checked_ok')}</p>
            <p className="text-xs text-mute">{t('emailchan.activation')}</p>
            <ul className="mt-1 list-disc ps-5 text-xs text-mute">
              <li dir="ltr">SMTP_HOST={host.trim()}</li>
              <li dir="ltr">SMTP_PORT={portN}</li>
              <li dir="ltr">SMTP_TLS={tls}</li>
              <li dir="ltr">SMTP_FROM={from.trim()}</li>
              {username.trim() && <li dir="ltr">SMTP_USER={username.trim()}</li>}
              {username.trim() && <li>SMTP_PASS=••••••••</li>}
            </ul>
          </div>
        )}
      </fieldset>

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
