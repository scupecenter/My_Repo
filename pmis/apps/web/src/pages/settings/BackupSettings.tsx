import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useArchivePolicies, useBackupActivation, useBackupObjects, useBackupSettings, useResetArchivePolicy, useRunArchivePolicy, useSaveArchivePolicy, useTestArchivePolicy, type ArchivePolicy, useRestoreLive, useRestoreRun, useRestoreTest, useRunBackup, useSyncBackupObjects, useDeleteBackupConnection, useEnableRestoreDrill, useSaveBackupActivation, useSaveStorageSettings, useStorageSettings, useTestBackupActivation, useTestStorageSettings, type BackupRun } from '@/api/backupSettings';
import { ApiError } from '@/api/client';
import { useToast } from '@/components/Toast';
import { QueryFallback } from '@/components/States';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { BACKUP_CATALOGUE } from '../../../../connectmobile/src/backup';

const OUTCOME_TONE: Record<string, string> = { ok: 'bg-okSoft text-okText', failed: 'bg-dangerSoft text-dangerText', running: 'bg-warnSoft text-warnText', skipped: 'bg-card2 text-mute' };

/**
 * Settings > Data > Backup. Every backup copy is prepared, activated and
 * scheduled here: the pg_dump destination, the pgBackRest point-in-time
 * backup and the restic stored-files backup, all run by the one API
 * scheduler at the screen hour. The status above reads those same screen
 * settings; no server file or timer is edited by an admin. Each edit
 * draft registers the unsaved guard.
 */
export function BackupSettings() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const q = useBackupSettings();
  const objects = useBackupObjects();
  if (!q.data) return <QueryFallback queries={[q]} testid="backup-settings-loading" />;
  const s = q.data;
  const refresh = () => { void q.refetch(); };
  const job = (j: BackupRun | null, noneTestid: string) => j ? (
    <div className="rounded-md bg-card2 p-3 text-sm" data-testid={noneTestid.replace('-none', '')}>
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs">{j.name}</span>
        <span className={`chip ${OUTCOME_TONE[j.outcome] ?? 'bg-card2 text-mute'}`}>{t(`health.o_${j.outcome}`)}</span>
      </p>
      <p className="mt-1 text-xs text-mute">{t('backupSettings.job_started', { when: fmtDateTime(j.started_at, lang) })}{j.finished_at ? ` — ${fmtDateTime(j.finished_at, lang)}` : ''}</p>
      {j.error && <p className="mt-1 text-xs text-lateInk" data-testid={`${noneTestid.replace('-none', '')}-error`}>{j.error}</p>}
    </div>
  ) : (
    <p className="text-sm text-mute" data-testid={noneTestid}>{t('backupSettings.job_none')}</p>
  );
  const provTone = s.drive_copy.provisioning === 'configured' ? 'bg-okSoft text-okText' : s.drive_copy.provisioning === 'last_run_failed' ? 'bg-dangerSoft text-dangerText' : 'bg-card2 text-mute';
  return (
    <section className="card space-y-4 p-4" data-testid="page-backup-settings">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-bold">{t('backupSettings.title')}</h2>
          <p className="text-sm text-mute">{t('backupSettings.note')}</p>
          <p className="text-sm text-mute" data-testid="backup-catalogue">{lang === 'ar' ? BACKUP_CATALOGUE.label_ar : BACKUP_CATALOGUE.label_en}{objects.data ? ` · ${objects.data.total}` : ''}</p>
        </div>
        <button type="button" className="btn gap-1" data-testid="backup-refresh" aria-label={t('backupSettings.refresh')} onClick={refresh}><RefreshCw size={15} aria-hidden />{t('backupSettings.refresh')}</button>
      </div>

      <div className="space-y-3 rounded-md border border-line p-3" data-testid="backup-base">
        <div>
          <h3 className="font-semibold">{t('backupSettings.base_title')} <span className="chip bg-card2 text-mute">{t('backupSettings.screen_only')}</span></h3>
          <p className="text-sm text-mute">{t('backupSettings.base_note')}</p>
        </div>
        <div>
          <p className="mb-1 text-sm font-semibold">{t('backupSettings.schedule')}</p>
          <div className="overflow-x-auto text-sm" data-testid="backup-schedule">
            <p className="grid grid-cols-3 gap-2 text-start text-xs text-mute"><span className="p-1">{t('backupSettings.schedule_name')}</span><span className="p-1">{t('backupSettings.schedule_when')}</span><span className="p-1">{t('backupSettings.schedule_run')}</span></p>
            <ul>
              {s.base.schedule.map((r) => (
                <li key={r.name} className="grid grid-cols-3 gap-2 border-t border-line" data-testid={`backup-schedule-${r.name}`}>
                  <span className="p-1 font-mono text-xs">{r.name}{r.optional && <span className="chip ms-2 bg-card2 text-mute">{t('backupSettings.optional')}</span>}</span>
                  <span className="p-1">{r.when}</span>
                  <span className="p-1 font-mono text-xs">{r.run}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div data-testid="backup-retention">
          <p className="mb-1 text-sm font-semibold">{t('backupSettings.retention')}</p>
          <ul className="list-disc space-y-1 ps-5 text-sm">
            <li>{t('backupSettings.retention_daily', { count: s.base.retention_full.daily })}</li>
            <li>{t('backupSettings.retention_weekly', { count: s.base.retention_full.weekly })}</li>
            <li>{t('backupSettings.retention_monthly', { count: s.base.retention_full.monthly })}</li>
          </ul>
          <p className="mt-1 text-xs text-mute">{t('backupSettings.retention_note')}</p>
        </div>
        <div data-testid="backup-objectives">
          <p className="mb-1 text-sm font-semibold">{t('backupSettings.objectives')}</p>
          <p className="text-sm">{t('backupSettings.rpo', { minutes: s.base.objectives.rpo_minutes })} · {t('backupSettings.rto', { hours: s.base.objectives.rto_hours })} · {t('backupSettings.wal', { minutes: s.base.objectives.wal_archive_minutes })}</p>
        </div>
        <div data-testid="backup-last">
          <p className="mb-1 text-sm font-semibold">{t('backupSettings.last_success')}</p>
          {s.base.last_success ? (
            <p className="text-sm">
              {fmtDateTime(s.base.last_success.at, lang)} — {s.base.last_success.source === 'settings'
                ? t('backupSettings.last_success_settings_line', { destination: s.base.last_success.repos })
                : t('backupSettings.last_success_line', { mode: s.base.last_success.mode, type: s.base.last_success.type, repos: s.base.last_success.repos })}
              {' '}<span className={`chip ${s.base.within_24h ? 'bg-okSoft text-okText' : 'bg-dangerSoft text-dangerText'}`}>{t(s.base.within_24h ? 'backupSettings.within_24h_yes' : 'backupSettings.within_24h_no')}</span>
            </p>
          ) : (
            <p className="text-sm text-mute" data-testid="backup-last-none">{t('backupSettings.last_success_never')}</p>
          )}
          <p className="mb-1 mt-3 text-sm font-semibold">{t('backupSettings.last_job')}</p>
          {job(s.base.last_job, 'backup-last-job-none')}
        </div>
      </div>

      <div className="space-y-3 rounded-md border border-line p-3" data-testid="backup-drive">
        <div>
          <h3 className="font-semibold">{t('backupSettings.drive_title')}</h3>
          <p className="text-sm text-mute">{t('backupSettings.drive_note')}</p>
        </div>
        <p className="flex flex-wrap items-center gap-2 text-sm">
          {t('backupSettings.drive_enabled')}
          <span className={`chip ${s.drive.enabled ? 'bg-okSoft text-okText' : 'bg-card2 text-mute'}`} data-testid="backup-drive-enabled">{t(s.drive.enabled ? 'backupSettings.on' : 'backupSettings.off')}</span>
          <span>{t('backupSettings.drive_keep', { count: s.drive.keep_copies })}</span>
        </p>
        {s.drive.updated_by && <p className="text-xs text-mute">{t('tstd.settings_updated', { name: s.drive.updated_by.display_name, at: s.drive.updated_at ?? '' })}</p>}
        <div>
          <p className="mb-1 text-sm font-semibold">{t('backupSettings.drive_last')}</p>
          {job(s.drive_copy.last_job, 'backup-drive-last-none')}
          {s.drive_copy.last_log_at && <p className="mt-1 text-xs text-mute">{t('backupSettings.drive_last_log', { when: fmtDateTime(s.drive_copy.last_log_at, lang) })}</p>}
        </div>
        <div data-testid="backup-provisioning">
          <p className="mb-1 text-sm font-semibold">{t('backupSettings.prov_title')} <span className={`chip ${provTone}`} data-testid="backup-prov-status">{t(`backupSettings.prov_${s.drive_copy.provisioning}`)}</span></p>
          <p className="text-sm text-mute">{t('backupSettings.prov_note')}</p>
          <ul className="mt-2 space-y-2 text-sm">
            {s.drive_copy.required.map((r) => (
              <li key={r.code} className="rounded-md bg-card2 p-2" data-testid={`backup-prov-item-${r.code}`}>
                <p className="text-xs">{r.label_en} / {r.label_ar}</p>
                <p className="mt-1 text-xs text-mute">{r.screen}</p>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-mute">{t('backupSettings.prov_no_row_note')}</p>
        </div>
      </div>

      <StorageSection />
      <ActivationSection />
      <RestoreSection />
      <ArchivingSection />

      <div className="space-y-3 rounded-md border border-line p-3" data-testid="backup-alerts">
        <div>
          <h3 className="font-semibold">{t('backupSettings.alerts_title')}</h3>
          <p className="text-sm text-mute">{t('backupSettings.alerts_note')}</p>
        </div>
        <ul className="list-disc space-y-1 ps-5 text-sm">
          <li>{t('backupSettings.missing_window', { hours: s.alerts.missing_window_hours, rule: s.alerts.missing_rule })}</li>
          <li>{t('backupSettings.late_rule', { rule: s.alerts.late_rule })}</li>
          <li>{t('backupSettings.check_every', { hours: s.alerts.check_every_hours })}</li>
        </ul>
        <div>
          <p className="mb-1 text-sm font-semibold">{t('backupSettings.links_title')}</p>
          <ul className="flex flex-wrap gap-2 text-sm">
            <li><Link to="/admin/logs/job-runs" className="btn px-2 py-1 text-xs" data-testid="backup-link-jobs">{t('backupSettings.link_jobs')}</Link></li>
            <li><Link to="/admin/logs/system" className="btn px-2 py-1 text-xs" data-testid="backup-link-syslog">{t('backupSettings.link_syslog')}</Link></li>
            <li><Link to="/admin/settings/data/reset" className="btn px-2 py-1 text-xs" data-testid="backup-link-reset">{t('backupSettings.link_reset')}</Link></li>
            <li><Link to="/admin/settings/security/alerts" className="btn px-2 py-1 text-xs" data-testid="backup-link-alerts">{t('backupSettings.link_alerts')}</Link></li>
          </ul>
        </div>
        <p className="font-mono text-xs text-mute" dir="ltr">{t('backupSettings.runbook')}</p>
      </div>
    </section>
  );
}

/** TEST2-33 direct activation: S3-compatible file storage - enter, test, activate; Settings is the only S3 source. */
function StorageSection() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useStorageSettings();
  const save = useSaveStorageSettings();
  const test = useTestStorageSettings();
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [reason, setReason] = useState('');
  const [testResult, setTestResult] = useState<string | null>(null);
  if (q.isError && q.error instanceof ApiError && q.error.status === 403) return null;
  if (!q.data) return null;
  const cur = q.data;
  const f = form ?? { endpoint: cur.endpoint, bucket: cur.bucket, region: cur.region, access_key: cur.access_key, secret_key: '' };
  const on = enabled ?? cur.enabled;
  const set = (k: string, v: string) => setForm({ ...f, [k]: v });
  const body = { endpoint: f.endpoint, bucket: f.bucket, region: f.region, access_key: f.access_key, secret_key: f.secret_key || undefined };
  const field = (k: string, label: string, type = 'text') => (
    <label className="block text-sm">{t(label)}
      <input className="input mt-1 w-full font-mono" dir="ltr" type={type} data-testid={`storage-${k}`} value={f[k]}
        onChange={(e) => set(k, e.target.value)} autoComplete="off" />
    </label>
  );
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="storage-settings">
      <UnsavedGuard scope="settings" dirty={form !== null || enabled !== null} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => save.mutate({ ...body, enabled: on, reason, version: cur.version }, {
          onSuccess: () => { setReason(''); setForm(null); setEnabled(null); toast(t('backupSettings.storage_saved')); res(true); },
          onError: (e) => { toast(e.problem.detail ?? e.problem.code); res(false); },
        }))} />
      <div>
        <h3 className="font-semibold">{t('backupSettings.storage_title')}</h3>
        <p className="text-sm text-mute">{t('backupSettings.storage_note')}</p>
      </div>
      <p className="text-sm" data-testid="storage-effective">
        {t('backupSettings.storage_effective', { driver: cur.effective.driver, source: t(`backupSettings.storage_source_${cur.effective.source}`) })}
      </p>
      <p className="rounded-md bg-warnSoft p-2 text-sm text-warnText" data-testid="storage-warning">{t('backupSettings.storage_warning')}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="storage-enabled" checked={on} onChange={(e) => setEnabled(e.target.checked)} />
        {t('backupSettings.storage_enabled')}
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        {field('endpoint', 'backupSettings.storage_endpoint')}
        {field('bucket', 'backupSettings.storage_bucket')}
        {field('region', 'backupSettings.storage_region')}
        {field('access_key', 'backupSettings.storage_access_key')}
        {field('secret_key', 'backupSettings.storage_secret_key', 'password')}
      </div>
      {cur.has_secret && <p className="text-xs text-mute" data-testid="storage-has-secret">{t('backupSettings.storage_has_secret')}</p>}
      <label className="block text-sm">{t('backupSettings.storage_reason')}
        <input className="input mt-1 w-full" data-testid="storage-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {testResult && <p className="text-sm" data-testid="storage-test-result">{testResult}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="storage-test" disabled={test.isPending}
          onClick={() => test.mutate(body, {
            onSuccess: (r) => setTestResult(r.detail),
            onError: (e) => setTestResult(e.problem.detail ?? e.problem.code),
          })}>{t('backupSettings.storage_test')}</button>
        <button type="button" className="btn btn-accent" data-testid="storage-save"
          disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({ ...body, enabled: on, reason, version: cur.version }, {
            onError: (e) => toast(e.problem.detail ?? e.problem.code),
            onSuccess: () => { setReason(''); setForm(null); setEnabled(null); toast(t('backupSettings.storage_saved')); },
          })}>{t('backupSettings.storage_save')}</button>
        <button type="button" className="btn" data-testid="storage-wipe"
          disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({ endpoint: '', bucket: '', region: f.region, access_key: '', clear_secret: true, enabled: false, reason, version: cur.version }, {
            onError: (e) => toast(e.problem.detail ?? e.problem.code),
            onSuccess: () => { setReason(''); setForm(null); setEnabled(null); toast(t('backupSettings.storage_wiped')); },
          })}>{t('backupSettings.storage_wipe')}</button>
      </div>
    </div>
  );
}


/** Activation: pg_dump destination, pgBackRest point-in-time and restic stored-files copies (sealed secrets), daily hour, retention, test, enable/disable, wipe, run now. */
function ActivationSection() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useBackupActivation();
  const save = useSaveBackupActivation();
  const test = useTestBackupActivation();
  const run = useRunBackup();
  const sync = useSyncBackupObjects();
  const del = useDeleteBackupConnection();
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [pitrOn, setPitrOn] = useState<boolean | null>(null);
  const [filesOn, setFilesOn] = useState<boolean | null>(null);
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<string | null>(null);
  if (!q.data) return null;
  const cur = q.data;
  const f = form ?? { destination: cur.destination, schedule_hour: String(cur.schedule_hour), retention_copies: String(cur.retention_copies),
    endpoint: cur.endpoint, bucket: cur.bucket, region: cur.region, access_key: cur.access_key, secret_key: '',
    pitr_repo1: cur.pitr_repo1 ?? '', pitr_repo2: cur.pitr_repo2 ?? '',
    pitr_weekly_repo: cur.pitr_weekly_repo ?? '', pitr_monthly_repo: cur.pitr_monthly_repo ?? '',
    pitr_s3_access_key: cur.pitr_s3_access_key ?? '', pitr_s3_secret_key: '',
    pitr_sftp_fingerprint_1: cur.pitr_sftp_host_fingerprints?.['1'] ?? '',
    pitr_sftp_fingerprint_2: cur.pitr_sftp_host_fingerprints?.['2'] ?? '',
    pitr_sftp_fingerprint_3: cur.pitr_sftp_host_fingerprints?.['3'] ?? '',
    pitr_sftp_fingerprint_4: cur.pitr_sftp_host_fingerprints?.['4'] ?? '',
    files_repository: cur.files_repository ?? '', files_password: '',
    files_s3_access_key: cur.files_s3_access_key ?? '', files_s3_secret_key: '',
    files_sftp_host_fingerprint: cur.files_sftp_host_fingerprint ?? '' };
  const on = enabled ?? cur.enabled;
  const pitr = pitrOn ?? cur.pitr_enabled ?? false;
  const files = filesOn ?? cur.files_enabled ?? false;
  const set = (k: string, v: string) => setForm({ ...f, [k]: v });
  const pitrValue = f.pitr_s3_secret_key || undefined;
  const body = { destination: f.destination as 'local' | 's3' | 'drive', schedule_hour: Number(f.schedule_hour), retention_copies: Number(f.retention_copies),
    endpoint: f.endpoint, bucket: f.bucket, region: f.region, access_key: f.access_key, secret_key: f.secret_key || undefined,
    pitr_enabled: pitr, pitr_repo1: f.pitr_repo1, pitr_repo2: f.pitr_repo2,
    pitr_weekly_repo: f.pitr_weekly_repo, pitr_monthly_repo: f.pitr_monthly_repo,
    pitr_s3_access_key: f.pitr_s3_access_key,
    pitr_s3_secret_key: pitrValue,
    pitr_sftp_host_fingerprints: Object.fromEntries(
      [['1', f.pitr_sftp_fingerprint_1], ['2', f.pitr_sftp_fingerprint_2],
       ['3', f.pitr_sftp_fingerprint_3], ['4', f.pitr_sftp_fingerprint_4]]
        .filter(([, v]) => v.trim() !== '')),
    files_enabled: files, files_repository: f.files_repository,
    files_password: f.files_password || undefined,
    files_s3_access_key: f.files_s3_access_key,
    files_s3_secret_key: f.files_s3_secret_key || undefined,
    files_sftp_host_fingerprint: f.files_sftp_host_fingerprint,
    backup_field_mapping: cur.backup_field_mapping ?? {},
    backup_conflict_policy: cur.backup_conflict_policy ?? 'manual' };
  const field = (k: string, label: string, type = 'text') => (
    <label className="block text-sm">{t(label)}
      <input className="input mt-1 w-full font-mono" dir="ltr" type={type} data-testid={`backup-act-${k}`} value={f[k]}
        onChange={(e) => set(k, e.target.value)} autoComplete="off" />
    </label>
  );
  const done = (msg: string) => { setReason(''); setForm(null); setEnabled(null); setPitrOn(null); setFilesOn(null); toast(t(msg)); };
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="backup-activation">
      <UnsavedGuard scope="settings" dirty={form !== null || enabled !== null || pitrOn !== null || filesOn !== null} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => save.mutate({ ...body, enabled: on, reason, version: cur.version }, {
          onSuccess: () => { done('backupSettings.act_saved'); res(true); },
          onError: (e) => { toast(e.problem.detail ?? e.problem.code); res(false); },
        }))} />
      <div><h3 className="font-semibold">{t('backupSettings.act_title')}</h3>
      <p className="text-sm text-mute">{t('backupSettings.act_note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="backup-act-enabled" checked={on} onChange={(e) => setEnabled(e.target.checked)} />
        {t('backupSettings.act_enabled')}
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-sm">{t('backupSettings.act_destination')}
          <select className="input mt-1 w-full" data-testid="backup-act-destination" value={f.destination} onChange={(e) => set('destination', e.target.value)}>
            <option value="local">{t('backupSettings.act_local')}</option>
            <option value="s3">{t('backupSettings.act_s3')}</option>
            <option value="drive">{t('backupSettings.act_drive')}</option>
          </select>
        </label>
        {field('schedule_hour', 'backupSettings.act_hour', 'number')}
        {field('retention_copies', 'backupSettings.act_retention', 'number')}
        {f.destination === 's3' && <>{field('endpoint', 'backupSettings.storage_endpoint')}{field('bucket', 'backupSettings.storage_bucket')}
          {field('region', 'backupSettings.storage_region')}{field('access_key', 'backupSettings.storage_access_key')}
          {field('secret_key', 'backupSettings.storage_secret_key', 'password')}</>}
        {f.destination === 'drive' && <>{field('endpoint', 'backupSettings.drive_folder_id')}
          {field('access_key', 'backupSettings.drive_client_email')}
          <label className="block text-sm">{t('backupSettings.drive_private_key')}
            <textarea className="input mt-1 w-full font-mono" dir="ltr" rows={4} data-testid="backup-act-secret_key" value={f.secret_key}
              onChange={(e) => set('secret_key', e.target.value)} autoComplete="off" /></label></>}
      </div>
      {cur.has_secret && <p className="text-xs text-mute" data-testid="backup-act-has-secret">{t('backupSettings.storage_has_secret')}</p>}
      <div className="space-y-2 rounded-md bg-card2 p-3" data-testid="backup-pitr">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="backup-act-pitr_enabled" checked={pitr} onChange={(e) => setPitrOn(e.target.checked)} />
          {t('backupSettings.pitr_enabled')}
        </label>
        <p className="text-xs text-mute">{t('backupSettings.pitr_note')}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {field('pitr_repo1', 'backupSettings.pitr_repo1')}
          {field('pitr_repo2', 'backupSettings.pitr_repo2')}
          {field('pitr_weekly_repo', 'backupSettings.pitr_weekly_repo')}
          {field('pitr_monthly_repo', 'backupSettings.pitr_monthly_repo')}
          {field('pitr_s3_access_key', 'backupSettings.pitr_s3_access_key')}
          {field('pitr_s3_secret_key', 'backupSettings.pitr_s3_secret_key', 'password')}
          {field('pitr_sftp_fingerprint_1', 'backupSettings.pitr_sftp_fingerprint_1')}
          {field('pitr_sftp_fingerprint_2', 'backupSettings.pitr_sftp_fingerprint_2')}
          {field('pitr_sftp_fingerprint_3', 'backupSettings.pitr_sftp_fingerprint_3')}
          {field('pitr_sftp_fingerprint_4', 'backupSettings.pitr_sftp_fingerprint_4')}
        </div>
        {cur.pitr_has_s3_secret && <p className="text-xs text-mute">{t('backupSettings.storage_has_secret')}</p>}
        {cur.pitr_provisioned && <p className="text-xs" data-testid="backup-pitr-provisioned">{t('backupSettings.pitr_provisioned')}: {JSON.stringify(cur.pitr_provisioned)}</p>}
        {cur.last_pitr_run && <p className="text-xs" data-testid="backup-pitr-last">{t('backupSettings.pitr_last')}: {JSON.stringify(cur.last_pitr_run)}</p>}
      </div>
      <div className="space-y-2 rounded-md bg-card2 p-3" data-testid="backup-files">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="backup-act-files_enabled" checked={files} onChange={(e) => setFilesOn(e.target.checked)} />
          {t('backupSettings.files_enabled')}
        </label>
        <p className="text-xs text-mute">{t('backupSettings.files_note')}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {field('files_repository', 'backupSettings.files_repository')}
          {field('files_password', 'backupSettings.files_password', 'password')}
          {field('files_s3_access_key', 'backupSettings.files_s3_access_key')}
          {field('files_s3_secret_key', 'backupSettings.files_s3_secret_key', 'password')}
          {field('files_sftp_host_fingerprint', 'backupSettings.files_sftp_host_fingerprint')}
        </div>
        {cur.files_has_password && <p className="text-xs text-mute">{t('backupSettings.storage_has_secret')}</p>}
        {cur.files_provisioned && <p className="text-xs" data-testid="backup-files-provisioned">{t('backupSettings.files_provisioned')}: {JSON.stringify(cur.files_provisioned)}</p>}
        {cur.last_files_run && <p className="text-xs" data-testid="backup-files-last">{t('backupSettings.files_last')}: {JSON.stringify(cur.last_files_run)}</p>}
      </div>
      <p className="text-sm" data-testid="backup-act-last">{t('backupSettings.act_last')}: {cur.last_run ? JSON.stringify(cur.last_run) : t('backupSettings.act_none')}</p>
      <label className="block text-sm">{t('backupSettings.act_reason')}
        <input className="input mt-1 w-full" data-testid="backup-act-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {result && <p className="text-sm" data-testid="backup-act-result">{result}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="backup-act-test" disabled={test.isPending}
          onClick={() => test.mutate({ ...body, enabled: on }, { onSuccess: (r) => setResult(`${r.detail} ${r.scratch_database.detail}`), onError: (e) => setResult(e.problem.detail ?? e.problem.code) })}>
          {t('backupSettings.act_test')}</button>
        <button type="button" className="btn btn-accent" data-testid="backup-act-save" disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({ ...body, enabled: on, reason, version: cur.version },
            { onError: (e) => toast(e.problem.detail ?? e.problem.code), onSuccess: () => done('backupSettings.act_saved') })}>
          {t('backupSettings.act_save')}</button>
        <button type="button" className="btn" data-testid="backup-act-run" disabled={run.isPending || reason.trim().length < 3}
          onClick={() => run.mutate({ reason }, { onSuccess: (r) => setResult(JSON.stringify(r)), onError: (e) => setResult(e.problem.detail ?? e.problem.code) })}>
          {t('backupSettings.act_run')}</button>
        <button type="button" className="btn" data-testid="backup-act-sync" disabled={sync.isPending || reason.trim().length < 3}
          onClick={() => sync.mutate({ reason }, { onSuccess: (r) => setResult(JSON.stringify(r)), onError: (e) => setResult(e.problem.detail ?? e.problem.code) })}>
          {t('backupSettings.act_sync')}</button>
        <button type="button" className="btn" data-testid="backup-act-delete" disabled={del.isPending || reason.trim().length < 3}
          onClick={() => del.mutate({ reason }, { onSuccess: () => done('backupSettings.act_deleted'), onError: (e) => setResult(e.problem.detail ?? e.problem.code) })}>
          {t('backupSettings.act_delete')}</button>
        <button type="button" className="btn" data-testid="backup-act-wipe" disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({ ...body, endpoint: '', bucket: '', access_key: '', secret_key: undefined, clear_secret: true, enabled: false, pitr_enabled: false, pitr_repo1: '', pitr_repo2: '', pitr_weekly_repo: '', pitr_monthly_repo: '', pitr_s3_access_key: '', pitr_s3_secret_key: undefined, pitr_sftp_host_fingerprints: {}, files_enabled: false, files_repository: '', files_password: undefined, files_s3_access_key: '', files_s3_secret_key: undefined, files_sftp_host_fingerprint: '', pitr_clear_s3_secret: true, files_clear_password: true, files_clear_s3_secret: true, reason, version: cur.version },
            { onError: (e) => toast(e.problem.detail ?? e.problem.code), onSuccess: () => done('backupSettings.act_wiped') })}>
          {t('backupSettings.act_wipe')}</button>
      </div>
    </div>
  );
}

/** Actual restore drill: verify an uploaded archive, then restore it into a scratch database. */
function RestoreSection() {
  const { t } = useTranslation();
  const q = useBackupActivation();
  const test = useRestoreTest();
  const run = useRestoreRun();
  const live = useRestoreLive();
  const enableDrill = useEnableRestoreDrill();
  const [file, setFile] = useState<File | null>(null);
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState('');
  const [result, setResult] = useState<string | null>(null);
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="backup-restore">
      <div><h3 className="font-semibold">{t('backupSettings.restore_title')}</h3>
      <p className="text-sm text-mute">{t('backupSettings.restore_note')}</p></div>
      {q.data?.last_restore && <p className="text-sm" data-testid="backup-restore-last">{t('backupSettings.restore_last')}: {JSON.stringify(q.data.last_restore)}</p>}
      {q.data && <p className="text-sm" data-testid="backup-restore-drill-available">{t(q.data.restore_drill_available ? 'backupSettings.restore_drill_available' : 'backupSettings.restore_drill_unavailable')}: {q.data.restore_drill_detail}</p>}
      <label className="block text-sm">{t('backupSettings.restore_file')}
        <input className="input mt-1 w-full" type="file" data-testid="backup-restore-file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      <label className="block text-sm">{t('backupSettings.restore_reason')}
        <input className="input mt-1 w-full" data-testid="backup-restore-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <label className="block text-sm">{t('backupSettings.restore_confirm')}
        <input className="input mt-1 w-full font-mono" dir="ltr" data-testid="backup-restore-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </label>
      {result && <p className="text-sm" data-testid="backup-restore-result">{result}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="backup-restore-drill-enable"
          disabled={enableDrill.isPending || reason.trim().length < 3}
          onClick={() => enableDrill.mutate({ reason },
            { onSuccess: (r) => setResult(r.detail), onError: (e) => setResult(e.problem.detail ?? e.problem.code) })}>
          {t('backupSettings.restore_drill_enable', { defaultValue: 'Enable restore drill / تفعيل تمرين الاستعادة' })}</button>
        <button type="button" className="btn" data-testid="backup-restore-test" disabled={!file || test.isPending}
          onClick={() => file && test.mutate(file, { onSuccess: (r) => setResult(`${r.detail} ${r.scratch_database.detail}`), onError: (e) => setResult(e.problem.detail ?? e.problem.code) })}>
          {t('backupSettings.restore_test')}</button>
        <button type="button" className="btn btn-accent" data-testid="backup-restore-run"
          disabled={!file || run.isPending || reason.trim().length < 3 || confirm !== 'RESTORE' || q.data?.restore_drill_available === false}
          onClick={() => file && run.mutate({ file, reason, confirm },
            { onSuccess: (r) => setResult(JSON.stringify(r)), onError: (e) => setResult(e.problem.detail ?? e.problem.code) })}>
          {t('backupSettings.restore_run')}</button>
        <button type="button" className="btn" data-testid="backup-restore-live"
          disabled={!file || live.isPending || reason.trim().length < 3 || confirm !== 'RESTORE LIVE'}
          onClick={() => file && live.mutate({ file, reason, confirm },
            { onSuccess: (r) => setResult(JSON.stringify(r)), onError: (e) => setResult(e.problem.detail ?? e.problem.code) })}>
          {t('backupSettings.restore_live')}</button>
      </div>
      <p className="text-sm text-mute">{t('backupSettings.restore_live_note')}</p>
    </div>
  );
}

/** Archiving/retention (12430): one policy per domain; dry-run test, run, reset to the safe default. */
function ArchivingSection() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useArchivePolicies();
  const save = useSaveArchivePolicy();
  const test = useTestArchivePolicy();
  const run = useRunArchivePolicy();
  const reset = useResetArchivePolicy();
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, Partial<ArchivePolicy>>>({});
  if (!q.data) return <QueryFallback queries={[q]} testid="backup-archiving-loading" />;
  const val = (p: ArchivePolicy) => ({ ...p, ...(draft[p.domain] ?? {}) });
  const set = (p: ArchivePolicy, patch: Partial<ArchivePolicy>) =>
    setDraft((d) => ({ ...d, [p.domain]: { ...(d[p.domain] ?? {}), ...patch } }));
  const err = (e: ApiError) => toast(e.problem.detail ?? e.problem.code);
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="backup-archiving">
      <UnsavedGuard scope="settings" dirty={Object.values(draft).some((d) => Object.keys(d).length > 0)} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => {
          const step = (rest: ArchivePolicy[]): void => {
            const [p, ...tail] = rest;
            if (!p) { toast(t('backupSettings.arc_saved')); res(true); return; }
            const v = val(p);
            save.mutate({ domain: p.domain, enabled: v.enabled, retention_days: v.retention_days,
              archive_before_delete: v.archive_before_delete, legal_hold: v.legal_hold,
              schedule_enabled: v.schedule_enabled, schedule_hour: v.schedule_hour, reason, version: p.version },
              { onSuccess: () => { setDraft((d) => ({ ...d, [p.domain]: {} })); step(tail); },
                onError: (e) => { err(e); res(false); } });
          };
          step(q.data.items.filter((x) => Object.keys(draft[x.domain] ?? {}).length > 0));
        })} />
      <div><h3 className="font-semibold">{t('backupSettings.arc_title')}</h3>
      <p className="text-sm text-mute">{t('backupSettings.arc_note')}</p></div>
      <label className="block text-sm">{t('backupSettings.arc_reason')}
        <input className="input mt-1 w-full" data-testid="backup-arc-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {result && <p className="text-sm" data-testid="backup-arc-result">{result}</p>}
      {q.data.items.map((p) => { const v = val(p); return (
        <div key={p.domain} className="space-y-2 rounded-md bg-card2 p-3" data-testid={`backup-arc-${p.domain}`}>
          <p className="text-sm font-semibold">{t(`backupSettings.arc_${p.domain}`)}
            <span className="ms-2 text-xs text-mute">{t('backupSettings.arc_archived', { count: p.archived_total })}</span></p>
          <div className="flex flex-wrap items-end gap-3 text-sm">
            <label className="flex items-center gap-1">
              <input type="checkbox" data-testid={`backup-arc-${p.domain}-enabled`} checked={v.enabled}
                onChange={(e) => set(p, { enabled: e.target.checked })} />{t('backupSettings.arc_enabled')}</label>
            <label>{t('backupSettings.arc_days')}
              <input className="input ms-1 w-24" type="number" min={7} max={3650} data-testid={`backup-arc-${p.domain}-days`}
                value={v.retention_days} onChange={(e) => set(p, { retention_days: Number(e.target.value) })} /></label>
            <label className="flex items-center gap-1">
              <input type="checkbox" data-testid={`backup-arc-${p.domain}-before`} checked={v.archive_before_delete}
                onChange={(e) => set(p, { archive_before_delete: e.target.checked })} />{t('backupSettings.arc_before')}</label>
            <label className="flex items-center gap-1">
              <input type="checkbox" data-testid={`backup-arc-${p.domain}-hold`} checked={v.legal_hold}
                onChange={(e) => set(p, { legal_hold: e.target.checked })} />{t('backupSettings.arc_hold')}</label>
            <label className="flex items-center gap-1">
              <input type="checkbox" data-testid={`backup-arc-${p.domain}-schedule`} checked={v.schedule_enabled}
                onChange={(e) => set(p, { schedule_enabled: e.target.checked })} />{t('backupSettings.arc_schedule')}</label>
            <label>{t('backupSettings.arc_schedule_hour')}
              <input className="input ms-1 w-20" type="number" min={0} max={23} data-testid={`backup-arc-${p.domain}-hour`}
                value={v.schedule_hour} onChange={(e) => set(p, { schedule_hour: Number(e.target.value) })} /></label>
          </div>
          <p className="text-sm text-mute" data-testid={`backup-arc-${p.domain}-last`}>
            {t('backupSettings.arc_last_run')}: {p.last_run ? JSON.stringify(p.last_run) : t('backupSettings.arc_never')}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" data-testid={`backup-arc-${p.domain}-save`}
              disabled={save.isPending || reason.trim().length < 3}
              onClick={() => save.mutate({ domain: p.domain, enabled: v.enabled, retention_days: v.retention_days,
                archive_before_delete: v.archive_before_delete, legal_hold: v.legal_hold,
                schedule_enabled: v.schedule_enabled, schedule_hour: v.schedule_hour, reason, version: p.version },
                { onSuccess: () => { setDraft((d) => ({ ...d, [p.domain]: {} })); toast(t('backupSettings.arc_saved')); }, onError: err })}>
              {t('backupSettings.arc_save')}</button>
            <button type="button" className="btn" data-testid={`backup-arc-${p.domain}-test`} disabled={test.isPending}
              onClick={() => test.mutate(p.domain, { onSuccess: (r) => setResult(t('backupSettings.arc_due', { count: r.due })), onError: err })}>
              {t('backupSettings.arc_test')}</button>
            <button type="button" className="btn btn-accent" data-testid={`backup-arc-${p.domain}-run`}
              disabled={run.isPending || reason.trim().length < 3 || !p.enabled || p.legal_hold}
              onClick={() => run.mutate({ domain: p.domain, reason },
                { onSuccess: (r) => setResult(t('backupSettings.arc_ran', { archived: r.archived, deleted: r.deleted })), onError: err })}>
              {t('backupSettings.arc_run')}</button>
            <button type="button" className="btn" data-testid={`backup-arc-${p.domain}-reset`}
              disabled={reset.isPending || reason.trim().length < 3}
              onClick={() => reset.mutate({ domain: p.domain, reason, version: p.version },
                { onSuccess: () => { setDraft((d) => ({ ...d, [p.domain]: {} })); toast(t('backupSettings.arc_reset_done')); }, onError: err })}>
              {t('backupSettings.arc_reset')}</button>
          </div>
        </div>); })}
    </div>
  );
}
