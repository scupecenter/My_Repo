import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Destination {
  id: string; kind: string; driver: string; name: string;
  config: Record<string, unknown>; has_secret: boolean;
  encryption_key_id: string | null; schedule: string | null;
  retention_lock_days: number | null; is_active: boolean;
  last_test_at: string | null; last_test_status: string | null;
  last_restore_test_at: string | null; last_restore_test_status: string | null;
  cutover: { total_objects: number; copied_objects: number;
    checksum_mismatches: number; state: string } | null;
}

const BASE = '/settings/integrations/connections/storage-destinations';

/** CON-14 Settings > Data > Storage / Backup: Test > Activate, sealed keys. */
export function StorageDestinationsPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState({
    kind: 'backup', driver: 's3', name: '', endpoint: '', bucket: '',
    access_key_id: '', secret: '', encryption_key_id: '', schedule: 'daily',
    retention_lock_days: '30', host: '', username: '', remote_path: '',
    directory: '', port: '3310',
  });
  const q = useQuery({
    queryKey: ['storageDestinations'], retry: false,
    queryFn: () => api.get<{ items: Destination[] }>(BASE),
  });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['storageDestinations'] });
  const save = useMutation({
    mutationFn: () => api.put(BASE, { body: {
      kind: form.kind, driver: form.driver, name: form.name,
      config: form.driver === 's3'
        ? { endpoint: form.endpoint, bucket: form.bucket, access_key_id: form.access_key_id }
        : form.driver === 'sftp'
          ? { host: form.host, username: form.username, remote_path: form.remote_path }
          : form.driver === 'clamd'
            ? { host: form.host, port: Number(form.port) }
            : { directory: form.directory },
      secret: form.secret || undefined,
      encryption_key_id: form.encryption_key_id || undefined,
      schedule: form.kind === 'backup' ? form.schedule : undefined,
      retention_lock_days: form.kind === 'backup' ? Number(form.retention_lock_days) : undefined,
      reason: 'Save storage/backup destination from Settings',
    } }),
    onSettled: invalidate,
  });
  const act = useMutation({
    mutationFn: (v: { id: string; action: string }) =>
      api.post(`${BASE}/${v.id}/${v.action}`,
        { body: { reason: `${v.action} destination from Settings` } }),
    onSettled: invalidate,
  });
  const set = (k: string) => (e: { target: { value: string } }) =>
    setForm({ ...form, [k]: e.target.value });
  return (
    <section className="card space-y-3 p-4" data-testid="con14-storage-destinations">
      <h3 className="font-semibold">{t('con14.title')}</h3>
      <p className="text-sm text-mute">{t('con14.help')}</p>
      <div className="flex flex-wrap gap-2">
        <select className="input" value={form.kind} onChange={set('kind')} aria-label={t('con14.kind')}>
          <option value="storage">{t('con14.kind_storage')}</option>
          <option value="backup">{t('con14.kind_backup')}</option>
          <option value="scan">{t('con14.kind_scan')}</option>
        </select>
        <select className="input" value={form.driver} onChange={set('driver')} aria-label={t('con14.driver')}>
          <option value="s3">S3 / MinIO</option><option value="sftp">SFTP</option>
          <option value="local">{t('con14.local')}</option><option value="clamd">ClamAV</option>
        </select>
        <input className="input" value={form.name} onChange={set('name')} placeholder={t('con14.name')} />
        {form.driver === 's3' && <>
          <input className="input" value={form.endpoint} onChange={set('endpoint')} placeholder={t('con14.endpoint')} />
          <input className="input" value={form.bucket} onChange={set('bucket')} placeholder={t('con14.bucket')} />
          <input className="input" value={form.access_key_id} onChange={set('access_key_id')} placeholder={t('con14.access_key')} />
        </>}
        {(form.driver === 'sftp' || form.driver === 'clamd') &&
          <input className="input" value={form.host} onChange={set('host')} placeholder={t('con14.host')} />}
        {form.driver === 'sftp' && <>
          <input className="input" value={form.username} onChange={set('username')} placeholder={t('con14.username')} />
          <input className="input" value={form.remote_path} onChange={set('remote_path')} placeholder={t('con14.remote_path')} />
        </>}
        {form.driver === 'local' &&
          <input className="input" value={form.directory} onChange={set('directory')} placeholder={t('con14.directory')} />}
        <input className="input" type="password" value={form.secret} onChange={set('secret')}
          placeholder={t('con14.secret')} autoComplete="new-password" />
        {form.kind === 'backup' && <>
          <input className="input" value={form.encryption_key_id} onChange={set('encryption_key_id')}
            placeholder={t('con14.encryption_key')} />
          <select className="input" value={form.schedule} onChange={set('schedule')} aria-label={t('con14.schedule')}>
            <option value="daily">{t('con14.daily')}</option>
            <option value="weekly">{t('con14.weekly')}</option>
          </select>
          <input className="input" type="number" value={form.retention_lock_days}
            onChange={set('retention_lock_days')} aria-label={t('con14.retention')} />
        </>}
        <button type="button" className="btn" data-testid="con14-save"
          onClick={() => save.mutate()}>{t('con14.save')}</button>
      </div>
      <ul className="space-y-1">
        {(q.data?.items ?? []).map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`con14-${d.id}`}>
            <span className="font-semibold">{d.name}</span>
            <span>{d.kind} · {d.driver}{d.is_active ? ` · ${t('con14.active')}` : ''}</span>
            <span>{t('con14.last_test')}: {d.last_test_status ?? '—'} {d.last_test_at ?? ''}</span>
            {d.kind === 'backup' && <span>{t('con14.last_restore')}: {d.last_restore_test_status ?? '—'}</span>}
            {d.cutover && <span>{t('con14.cutover')}: {d.cutover.copied_objects}/{d.cutover.total_objects} · {d.cutover.state}</span>}
            <button type="button" className="btn" onClick={() => act.mutate({ id: d.id, action: 'test' })}>{t('con14.test')}</button>
            {d.kind === 'backup' &&
              <button type="button" className="btn" onClick={() => act.mutate({ id: d.id, action: 'restore-test' })}>{t('con14.restore_test')}</button>}
            <button type="button" className="btn" onClick={() => act.mutate({ id: d.id, action: 'activate' })}>{t('con14.activate')}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
