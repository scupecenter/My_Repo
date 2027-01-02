import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import {
  useConnectMail, useDisconnectMail, useMailAccount, useMailModule, useMailShared, useMailSharedSave, useMailSyncLog, useSetMailModule,
} from '@/api/mailbox';
import { startMailboxConnect, useAckMailOAuthAlert, useMailOAuthAlerts, useMailOAuthApps, useSaveMailOAuthApp } from '@/api/mailboxConnect';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';

/** M5 (migration 2200): Settings → Mail. The module switch (System Admin, reason + If-Match), the caller's own mailbox, and the shared inboxes (System Admin). */

export function MailModuleSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useMailModule();
  const set = useSetMailModule();
  const [reason, setReason] = useState('');
  const apps = useMailOAuthApps();
  const saveApp = useSaveMailOAuthApp();
  const [appProvider, setAppProvider] = useState('microsoft');
  const [appForm, setAppForm] = useState<Record<string, string>>({});
  const setApp = (k: string, v: string) => setAppForm({ ...appForm, [k]: v });
  const curApp = apps.data?.apps.find((a) => a.provider === appProvider);
  if (q.isError && q.error instanceof ApiError && q.error.status === 403) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="mail-module-loading" />;
  const cur = q.data;
  return (
    <section className="card space-y-3 p-4" data-testid="page-mail-module">
      <h2 className="font-bold">{t('mailbox.moduleTitle')}</h2>
      <p className="text-sm text-mute">{t('mailbox.moduleNote')}</p>
      <p className="text-sm" data-testid="mail-module-state">{t(cur.enabled ? 'mailbox.moduleOn' : 'mailbox.moduleOff')}</p>
      <label className="block text-sm">{t('mailbox.reason')}
        <input className="input mt-1 w-full" data-testid="mail-module-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <button className="btn btn-accent" data-testid="mail-module-toggle" disabled={set.isPending || reason.trim().length < 3}
        onClick={() => set.mutate({ enabled: !cur.enabled, reason, version: cur.version }, { onError: (e) => toast(e.problem.detail ?? e.problem.code), onSuccess: () => setReason('') })}>
        {t(cur.enabled ? 'mailbox.moduleTurnOff' : 'mailbox.moduleTurnOn')}
      </button>
      <div className="space-y-2 border-t pt-3" data-testid="mail-oauth-app">
        <h3 className="font-bold">{t('con10.app_title')}</h3>
        <p className="text-sm text-mute">{t('con10.app_note')}</p>
        <Select className="input" data-testid="mail-app-provider" value={appProvider} onChange={(e) => { setAppProvider(e.target.value); setAppForm({}); }}>
          <option value="microsoft">{t('con10.provider_microsoft')}</option>
          <option value="google">{t('con10.provider_google')}</option>
        </Select>
        {appProvider === 'microsoft' && <input className="input w-full" data-testid="mail-app-tenant" placeholder={t('con10.tenant_id')} value={appForm.tenant_id ?? curApp?.tenant_id ?? ''} onChange={(e) => setApp('tenant_id', e.target.value)} />}
        <input className="input w-full" data-testid="mail-app-client" placeholder={t('con10.client_id')} value={appForm.client_id ?? curApp?.client_id ?? ''} onChange={(e) => setApp('client_id', e.target.value)} />
        <input className="input w-full" data-testid="mail-app-secret" type="password" autoComplete="new-password" placeholder={t('con10.client_secret')} value={appForm.client_secret ?? ''} onChange={(e) => setApp('client_secret', e.target.value)} />
        <label className="block text-sm">{t('con10.sync_interval')}
          <input className="input ms-2 w-24" data-testid="mail-app-interval" inputMode="numeric" value={appForm.sync_interval_minutes ?? String(curApp?.sync_interval_minutes ?? 15)} onChange={(e) => setApp('sync_interval_minutes', e.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="mail-app-enabled" checked={(appForm.enabled ?? String(curApp?.enabled ?? false)) === 'true'} onChange={(e) => setApp('enabled', String(e.target.checked))} />{t('con10.enabled')}
        </label>
        <button className="btn btn-accent" data-testid="mail-app-save" disabled={saveApp.isPending || reason.trim().length < 3}
          onClick={() => saveApp.mutate({
            provider: appProvider, tenant_id: appForm.tenant_id ?? curApp?.tenant_id ?? undefined,
            client_id: appForm.client_id ?? curApp?.client_id ?? '',
            client_secret: appForm.client_secret ? appForm.client_secret : undefined,
            sync_interval_minutes: Number(appForm.sync_interval_minutes ?? curApp?.sync_interval_minutes ?? 15),
            enabled: (appForm.enabled ?? String(curApp?.enabled ?? false)) === 'true', reason,
          }, { onError: (e) => toast(e.problem.detail ?? e.problem.code), onSuccess: () => setAppForm({}) })}>{t('con10.save_app')}</button>
      </div>
    </section>
  );
}

export function MailAccountSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useMailAccount();
  const connect = useConnectMail();
  const disconnect = useDisconnectMail();
  const log = useMailSyncLog();
  const alerts = useMailOAuthAlerts();
  const ack = useAckMailOAuthAlert();
  const [provider, setProvider] = useState('graph');
  const [address, setAddress] = useState('');
  const [secret, setSecret] = useState('');
  const [smtpSecret, setSmtpSecret] = useState('');
  const [window, setWindowDays] = useState('30');
  const [cfg, setCfg] = useState<Record<string, string>>({});
  if (q.isError && q.error instanceof ApiError && (q.error.status === 403 || q.error.problem.code === 'mail_off')) {
    return <section className="card p-4 text-sm text-mute" data-testid="page-mail-account-off">{t('mailbox.off')}</section>;
  }
  if (q.isError && q.error instanceof ApiError && q.error.status === 401) return null;
  const acc = q.data;
  const setC = (k: string, v: string) => setCfg({ ...cfg, [k]: v });
  const configFor = (): Record<string, unknown> => {
    const c: Record<string, unknown> = {};
    if (provider === 'graph') { c.tenant_id = cfg.tenant_id ?? ''; c.client_id = cfg.client_id ?? ''; }
    if (provider === 'ews') { c.ews_url = cfg.ews_url ?? ''; c.username = cfg.username ?? ''; }
    if (provider === 'imap') {
      c.host = cfg.host ?? ''; c.port = Number(cfg.port ?? '993'); c.tls = true; c.username = cfg.username ?? '';
      c.smtp_host = cfg.smtp_host ?? ''; c.smtp_port = Number(cfg.smtp_port ?? '587'); c.smtp_tls = cfg.smtp_tls ?? 'starttls';
      if ((cfg.smtp_username ?? '') !== '') c.smtp_username = cfg.smtp_username;
    }
    const w = Number(window);
    if (Number.isInteger(w) && w >= 1 && w <= 365) c.sync_window_days = w;
    return c;
  };
  return (
    <section className="card space-y-3 p-4" data-testid="page-mail-account">
      <h2 className="font-bold">{t('mailbox.accountTitle')}</h2>
      {acc && (
        <div className="space-y-2 text-sm" data-testid="mail-account-current">
          <p>{acc.email_address} · {t(`mailbox.provider_${acc.provider}`)} · {t(`mailbox.status_${acc.status}`)}</p>
          {acc.last_sync_at && <p className="text-mute">{t('mailbox.lastSync', { at: new Date(acc.last_sync_at).toLocaleString() })}</p>}
          <button className="btn" data-testid="mail-disconnect" disabled={disconnect.isPending}
            onClick={() => disconnect.mutate(undefined, { onError: (e) => toast(e.problem.detail ?? e.problem.code) })}>{t('mailbox.disconnect')}</button>
        </div>
      )}
      {(alerts.data?.items ?? []).map((a) => (
        <div key={a.id} className="flex items-center justify-between gap-2 rounded border p-2 text-sm" data-testid={`mail-oauth-alert-${a.id}`}>
          <span>{t(a.kind === 'revoked' ? 'con10.alert_revoked' : a.kind === 'connected' ? 'con10.alert_connected' : 'con10.alert_sync_failed')}</span>
          <button className="btn" data-testid={`mail-oauth-ack-${a.id}`} onClick={() => ack.mutate(a.id)}>{t('con10.ack')}</button>
        </div>
      ))}
      <div className="space-y-2" data-testid="mail-oauth-connect">
        <p className="text-sm text-mute">{t('con10.connect_note')}</p>
        <div className="flex gap-2">
          <button className="btn btn-accent" data-testid="mail-connect-microsoft" onClick={() => { void startMailboxConnect('microsoft').catch((e: unknown) => toast(e instanceof ApiError ? (e.problem.detail ?? e.problem.code) : 'connect failed')); }}>{t('con10.connect_microsoft')}</button>
          <button className="btn btn-accent" data-testid="mail-connect-google" onClick={() => { void startMailboxConnect('google').catch((e: unknown) => toast(e instanceof ApiError ? (e.problem.detail ?? e.problem.code) : 'connect failed')); }}>{t('con10.connect_google')}</button>
        </div>
      </div>
      <form className="space-y-2" data-testid="mail-connect-form" onSubmit={(e) => {
        e.preventDefault();
        const smtp_secret = provider === 'imap' && smtpSecret.trim() !== '' ? smtpSecret.trim() : undefined;
        connect.mutate(
          { provider, email_address: address, display_name: '', config: configFor(), secret, smtp_secret },
          { onSuccess: () => { setSecret(''); setSmtpSecret(''); toast(t('mailbox.connected')); }, onError: (err) => toast(err.problem.detail ?? err.problem.code) },
        );
      }}>
        <p className="text-sm text-mute">{acc ? t('mailbox.reconnectNote') : t('mailbox.connectNote')}</p>
        <label className="block text-sm">{t('mailbox.provider')}
          <Select className="input ms-2" data-testid="mail-provider" value={provider} onChange={(e) => setProvider(e.target.value)}>
            <option value="graph">{t('mailbox.provider_graph')}</option>
            <option value="ews">{t('mailbox.provider_ews')}</option>
            <option value="imap">{t('mailbox.provider_imap')}</option>
          </Select>
        </label>
        <input className="input w-full" data-testid="mail-address" placeholder={t('mailbox.address')} type="email" value={address} onChange={(e) => setAddress(e.target.value)} required />
        {provider === 'graph' && (
          <>
            <input className="input w-full" data-testid="mail-tenant" placeholder={t('mailbox.tenantId')} value={cfg.tenant_id ?? ''} onChange={(e) => setC('tenant_id', e.target.value)} required />
            <input className="input w-full" data-testid="mail-client" placeholder={t('mailbox.clientId')} value={cfg.client_id ?? ''} onChange={(e) => setC('client_id', e.target.value)} required />
          </>
        )}
        {provider === 'ews' && (
          <>
            <input className="input w-full" data-testid="mail-ews-url" placeholder={t('mailbox.ewsUrl')} value={cfg.ews_url ?? ''} onChange={(e) => setC('ews_url', e.target.value)} required />
            <input className="input w-full" data-testid="mail-ews-user" placeholder={t('mailbox.username')} value={cfg.username ?? ''} onChange={(e) => setC('username', e.target.value)} required />
          </>
        )}
        {provider === 'imap' && (
          <>
            <input className="input w-full" data-testid="mail-imap-host" placeholder={t('mailbox.imapHost')} value={cfg.host ?? ''} onChange={(e) => setC('host', e.target.value)} required />
            <input className="input w-full" data-testid="mail-imap-port" placeholder={t('mailbox.imapPort')} value={cfg.port ?? '993'} onChange={(e) => setC('port', e.target.value)} required />
            <input className="input w-full" data-testid="mail-imap-user" placeholder={t('mailbox.username')} value={cfg.username ?? ''} onChange={(e) => setC('username', e.target.value)} required />
            <p className="text-xs text-mute">{t('mailbox.smtpNote')}</p>
            <input className="input w-full" data-testid="mail-smtp-host" placeholder={t('mailbox.smtpHost')} value={cfg.smtp_host ?? ''} onChange={(e) => setC('smtp_host', e.target.value)} required />
            <input className="input w-full" data-testid="mail-smtp-port" placeholder={t('mailbox.smtpPort')} value={cfg.smtp_port ?? '587'} onChange={(e) => setC('smtp_port', e.target.value)} required />
            <label className="block text-sm">{t('mailbox.smtpTls')}
              <Select className="input ms-2" data-testid="mail-smtp-tls" value={cfg.smtp_tls ?? 'starttls'} onChange={(e) => setC('smtp_tls', e.target.value)}>
                <option value="starttls">STARTTLS</option>
                <option value="tls">TLS</option>
                <option value="none">{t('mailbox.smtpTlsNone')}</option>
              </Select>
            </label>
            <input className="input w-full" data-testid="mail-smtp-user" placeholder={t('mailbox.smtpUsername')} value={cfg.smtp_username ?? ''} onChange={(e) => setC('smtp_username', e.target.value)} />
            <input className="input w-full" data-testid="mail-smtp-secret" placeholder={t('mailbox.smtpSecret')} type="password" value={smtpSecret} onChange={(e) => setSmtpSecret(e.target.value)} autoComplete="new-password" />
          </>
        )}
        <input className="input w-full" data-testid="mail-secret" placeholder={provider === 'graph' ? t('mailbox.secretToken') : t('mailbox.secretPassword')} type="password" value={secret} onChange={(e) => setSecret(e.target.value)} required autoComplete="new-password" />
        <label className="block text-sm">{t('mailbox.syncWindow')}
          <input className="input ms-2 w-24" data-testid="mail-sync-window" inputMode="numeric" value={window} onChange={(e) => setWindowDays(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-accent" data-testid="mail-connect-submit" disabled={connect.isPending}>{t(acc ? 'mailbox.reconnect' : 'mailbox.connect')}</button>
      </form>
      {log.data && log.data.length > 0 && (
        <details className="text-sm" data-testid="mail-sync-log">
          <summary className="font-bold">{t('mailbox.syncLog')}</summary>
          <ul className="mt-1 space-y-1 text-xs text-mute">
            {log.data.map((r) => <li key={r.id} data-testid={`mail-sync-log-${r.id}`}>{new Date(r.created_at).toLocaleString()} · {t(`mailbox.log_${r.kind}`)} · {t(`mailbox.log_${r.status}`)}{r.detail ? ` · ${r.detail}` : ''}</li>)}
          </ul>
        </details>
      )}
    </section>
  );
}

export function MailSharedSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useMailShared();
  const save = useMailSharedSave();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [members, setMembers] = useState('');
  const [reason, setReason] = useState('');
  if (q.isError && q.error instanceof ApiError && (q.error.status === 403 || q.error.problem.code === 'mail_off')) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="mail-shared-loading" />;
  return (
    <section className="card space-y-3 p-4" data-testid="page-mail-shared">
      <h2 className="font-bold">{t('mailbox.sharedTitle')}</h2>
      <p className="text-sm text-mute">{t('mailbox.sharedNote')}</p>
      <ul className="space-y-1 text-sm" data-testid="mail-shared-rows">
        {q.data.map((i) => <li key={i.id} data-testid={`mail-shared-row-${i.id}`}>{i.name} · {i.address} · {t('mailbox.sharedMembers', { count: i.members.length })} · <span className="chip">{i.open_count}</span></li>)}
      </ul>
      <form className="space-y-2" data-testid="mail-shared-form" onSubmit={(e) => {
        e.preventDefault();
        save.mutate(
          { id: null, name, address, members: members.split(',').map((x) => x.trim()).filter((x) => x !== ''), reason },
          { onSuccess: () => { setName(''); setAddress(''); setMembers(''); setReason(''); toast(t('mailbox.sharedSaved')); }, onError: (err) => toast(err.problem.detail ?? err.problem.code) },
        );
      }}>
        <input className="input w-full" data-testid="mail-shared-name" placeholder={t('mailbox.sharedName')} value={name} onChange={(e) => setName(e.target.value)} required />
        <input className="input w-full" data-testid="mail-shared-address" placeholder={t('mailbox.address')} type="email" value={address} onChange={(e) => setAddress(e.target.value)} required />
        <input className="input w-full" data-testid="mail-shared-members" placeholder={t('mailbox.sharedMemberIds')} value={members} onChange={(e) => setMembers(e.target.value)} />
        <input className="input w-full" data-testid="mail-shared-reason" placeholder={t('mailbox.reason')} value={reason} onChange={(e) => setReason(e.target.value)} required />
        <button type="submit" className="btn btn-accent" data-testid="mail-shared-submit" disabled={save.isPending || reason.trim().length < 3}>{t('mailbox.sharedAdd')}</button>
      </form>
    </section>
  );
}
