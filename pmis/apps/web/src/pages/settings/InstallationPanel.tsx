import { Server } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useInstallation } from '@/api/installation';
import { QueryFallback } from '@/components/States';

function Row({ label, value, testid }: { label: string; value: string; testid: string }) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-2 rounded-md border border-line p-2 text-sm" data-testid={testid}>
      <span className="text-mute">{label}</span>
      <span className="mono font-semibold">{value}</span>
    </li>
  );
}

/**
 * Settings > Data > Installation (SET-PROP-6): the values the environment of this installation owns, read-only for a System Admin — server version, storage,
 * virus scan, mail and web push. Secrets are never part of the answer (the API sends hosts and on/off, never keys or passwords), and nothing here is writable
 * from the app: the environment is the only writer.
 */
export function InstallationPanel() {
  const { t } = useTranslation();
  const q = useInstallation();
  if (!q.data) return <QueryFallback queries={[q]} testid="installation-loading" />;
  const d = q.data;
  const onoff = (v: boolean) => t(v ? 'installation.on' : 'installation.off');
  return (
    <section className="card space-y-4 p-4" data-testid="page-installation">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Server size={16} aria-hidden />{t('installation.title')}</h2>
        <p className="text-sm text-mute">{t('installation.note')}</p>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2" data-testid="installation-server">
        <Row label={t('installation.server_version')} value={d.server_version} testid="installation-server-version" />
        <Row label={t('installation.node_env')} value={d.node_env} testid="installation-node-env" />
        <Row label={t('installation.listen')} value={`${d.host}:${d.port}`} testid="installation-listen" />
        <Row label={t('installation.db_pool')} value={d.db_pool_size === null ? t('installation.default_pool') : String(d.db_pool_size)} testid="installation-db-pool" />
        <Row label={t('installation.cookie_secure')} value={onoff(d.cookie_secure)} testid="installation-cookie-secure" />
        <Row label={t('installation.jobs')} value={onoff(d.jobs_enabled)} testid="installation-jobs" />
        <Row label={t('installation.app_base_url')} value={d.app_base_url ?? t('installation.relative_links')} testid="installation-base-url" />
      </ul>
      <ul className="grid gap-2 sm:grid-cols-2" data-testid="installation-integrations">
        <Row label={t('installation.storage')} value={d.storage.driver === 's3' ? `S3 · ${d.storage.bucket} · ${d.storage.endpoint}` : t('installation.storage_local')} testid="installation-storage" />
        <Row label={t('installation.scan')} value={d.scan.mode === 'clamd' ? `clamd · ${t(`installation.scan_${d.scan.on_failure}`)}` : t('installation.off')} testid="installation-scan" />
        <Row label={t('installation.mail')} value={d.mail.enabled ? `${d.mail.host}:${d.mail.port} · ${d.mail.tls}` : t('installation.mail_logged')} testid="installation-mail" />
        <Row label={t('installation.web_push')} value={onoff(d.web_push.enabled)} testid="installation-web-push" />
      </ul>
    </section>
  );
}
