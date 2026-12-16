import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import {
  useCreateStorageDriverRequest, useMarkStorageDriverApplied, useStorageDriver, useStorageDriverRequests,
  useWithdrawStorageDriverRequest, type StorageDriverRequest,
} from '@/api/storageDriver';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { fmtDateTime } from '@/lib/time';
import { FieldErr } from './Calendar';
import { StorageProtectionSettings } from './StorageProtectionSettings';

type Dlg =
  | { t: 'new' }
  | { t: 'withdraw'; req: StorageDriverRequest }
  | { t: 'applied'; req: StorageDriverRequest };

const S3_BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

/**
 * Settings > Documents > Storage (settings-completeness audit P15 gap #13, migration 9637): the file storage driver.
 * The driver is install-time-only (ADR 0008 amendment 3): the storage client is built once from the environment at
 * start-up, the objects already stored stay in the old store, and the keys live only in the environment — so this
 * screen never flips the driver at runtime and never shows or asks for a key. It shows the live driver, bucket and
 * key status (set or not set), and files validated change requests for the installer: the installer sets the
 * environment, mirrors the store (`mc mirror`), restarts, and a System Admin other than the requester marks the
 * request applied. A half-set S3 target is refused here and by the API, with the start-up guard's own rule.
 */
export function StorageDriverSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const me = useMe(true);
  const q = useStorageDriver();
  const reqs = useStorageDriverRequests();
  const create = useCreateStorageDriverRequest();
  const withdraw = useWithdrawStorageDriverRequest();
  const markApplied = useMarkStorageDriverApplied();
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [driver, setDriver] = useState<'local' | 's3'>('s3');
  const [endpoint, setEndpoint] = useState('');
  const [bucket, setBucket] = useState('');
  const [region, setRegion] = useState('us-east-1');
  const [localDir, setLocalDir] = useState('./storage');
  const errs = fieldErrors(create.error ?? markApplied.error);
  const isAdmin = me.data?.is_system_admin === true;
  const myId = me.data?.user.id;
  if (!q.data) return <QueryFallback queries={[q]} testid="storage-driver-loading" />;
  const d = q.data;
  const requests = reqs.data ?? [];
  const pending = requests.some((r) => r.status === 'pending');
  const targetBad =
    driver === 's3'
      ? endpoint.trim() === '' || bucket.trim() === '' || !S3_BUCKET_RE.test(bucket.trim()) || !/^https?:\/\//.test(endpoint.trim())
      : false;
  const when = (iso: string | null) => (iso ? fmtDateTime(iso, i18n.language) : '');
  const close = () => setDlg(null);
  const done = () => { toast(t('settings.audited')); close(); };
  const targetSummary = (r: StorageDriverRequest) =>
    r.requested_driver === 's3' ? `${r.endpoint ?? ''} / ${r.bucket ?? ''}` : `${t('sds.local')} (${r.local_dir ?? './storage'})`;
  return (
    <div className="space-y-4" data-testid="settings-storage-driver">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('sds.title')}</h2><p className="text-sm text-mute">{t('sds.note')}</p></div>
        <p className={`card max-w-xl p-3 text-sm ${d.driver === 's3' ? '' : 'border-warn'}`} data-testid={d.driver === 's3' ? 'sds-driver-s3' : 'sds-driver-local'}>
          {d.driver === 's3' ? t('sds.on_s3', { variant: t(`sds.variant_${d.variant}`) }) : t('sds.on_local')}
        </p>
        <dl className="grid max-w-xl gap-2 text-sm sm:grid-cols-2">
          <div className="card p-3"><dt className="text-sm text-mute">{t('sds.driver')}</dt><dd className="font-bold" data-testid="sds-driver">{d.driver === 's3' ? t(`sds.variant_${d.variant}`) : t('sds.local')}</dd></div>
          <div className="card p-3"><dt className="text-sm text-mute">{t('sds.bucket')}</dt><dd className="font-mono" dir="ltr" data-testid="sds-bucket">{d.bucket ?? '—'}</dd></div>
          <div className="card p-3"><dt className="text-sm text-mute">{t('sds.endpoint')}</dt><dd className="break-all font-mono" dir="ltr" data-testid="sds-endpoint">{d.endpoint ?? '—'}</dd></div>
          <div className="card p-3"><dt className="text-sm text-mute">{t('sds.region')}</dt><dd className="font-mono" dir="ltr" data-testid="sds-region">{d.region ?? '—'}</dd></div>
          <div className="card p-3"><dt className="text-sm text-mute">{t('sds.local_dir')}</dt><dd className="break-all font-mono" dir="ltr" data-testid="sds-local-dir">{d.local_dir}</dd></div>
          <div className="card p-3"><dt className="text-sm text-mute">{t('sds.keys')}</dt><dd data-testid="sds-keys">{d.access_key_set && d.secret_key_set ? t('sds.keys_set') : t('sds.keys_not_set')}</dd></div>
        </dl>
        <p className="text-sm text-mute">{t('sds.configured_from')}</p>
        {d.problems.length > 0 && (
          <p role="alert" className="text-sm text-lateInk" data-testid="sds-problems">{d.problems.map((p) => p.message).join(' ')}</p>
        )}
        <p className="card max-w-xl border-warn p-3 text-sm" data-testid="sds-install-note">{t('sds.install_note')}</p>
      </section>

      <section className="card space-y-3 p-4" data-testid="sds-request-form">
        <div><h3 className="font-semibold">{t('sds.request_title')}</h3><p className="text-sm text-mute">{t('sds.request_note')}</p></div>
        {pending && <p role="alert" className="text-sm text-lateInk" data-testid="sds-pending-note">{t('sds.pending_note')}</p>}
        <div className="flex flex-wrap gap-4" role="radiogroup" aria-label={t('sds.driver')}>
          {(['local', 's3'] as const).map((v) => (
            <label key={v} className="flex items-center gap-1 text-sm">
              <input type="radio" name="sds-driver" value={v} checked={driver === v} disabled={pending} onChange={() => setDriver(v)} data-testid={`sds-radio-${v}`} />
              {v === 's3' ? t('sds.s3') : t('sds.local')}
            </label>
          ))}
        </div>
        {driver === 's3' ? (
          <div className="flex flex-wrap gap-4">
            <label className="block text-sm"><span className="font-semibold">{t('sds.endpoint')}</span>
              <input className="input mt-1 w-72" dir="ltr" value={endpoint} disabled={pending} onChange={(e) => setEndpoint(e.target.value)} data-testid="sds-input-endpoint" placeholder="http://minio.sham.local:9000" />
              <FieldErr errs={errs} path="/endpoint" /></label>
            <label className="block text-sm"><span className="font-semibold">{t('sds.bucket')}</span>
              <input className="input mt-1 w-56" dir="ltr" value={bucket} disabled={pending} onChange={(e) => setBucket(e.target.value)} data-testid="sds-input-bucket" placeholder="pmis-docs" />
              <FieldErr errs={errs} path="/bucket" /></label>
            <label className="block text-sm"><span className="font-semibold">{t('sds.region')}</span>
              <input className="input mt-1 w-40" dir="ltr" value={region} disabled={pending} onChange={(e) => setRegion(e.target.value)} data-testid="sds-input-region" />
              <FieldErr errs={errs} path="/region" /></label>
          </div>
        ) : (
          <label className="block text-sm"><span className="font-semibold">{t('sds.local_dir')}</span>
            <input className="input mt-1 w-72" dir="ltr" value={localDir} disabled={pending} onChange={(e) => setLocalDir(e.target.value)} data-testid="sds-input-local-dir" />
            <FieldErr errs={errs} path="/local_dir" /></label>
        )}
        {targetBad && <p role="alert" className="text-xs text-lateInk" data-testid="sds-invalid">{t('sds.invalid')}</p>}
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="sds-request-save" disabled={pending || targetBad || !isAdmin} onClick={() => setDlg({ t: 'new' })}>{t('sds.request_save')}</button>
        </div>
        {create.isError && !Object.keys(errs).length && <p role="alert" className="text-sm text-lateInk" data-testid="sds-request-error">{errText(create.error, t)}</p>}
      </section>

      <section className="card space-y-2 p-4" data-testid="sds-requests">
        <h3 className="font-bold">{t('sds.requests')}</h3>
        {requests.length === 0 ? <p className="text-sm text-mute" data-testid="sds-requests-empty">{t('sds.requests_empty')}</p> : (
          <ul className="space-y-2">
            {requests.map((r) => (
              <li key={r.id} className="rounded border border-line p-2 text-sm" data-testid={`sds-req-${r.id}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">{r.requested_driver === 's3' ? t('sds.s3') : t('sds.local')} · <span dir="ltr">{targetSummary(r)}</span></span>
                  <span className="chip" data-testid={`sds-req-status-${r.id}`}>{t(`sds.status_${r.status}`)}</span>
                </div>
                <p className="text-xs text-mute">
                  {t('sds.role_requester', { who: r.requester_name })}
                  {r.applier_name && ` · ${t('sds.role_applier', { who: r.applier_name })}`}
                  {r.decider_name && ` · ${t('sds.role_decider', { who: r.decider_name })}`}
                </p>
                <p className="text-xs text-mute">{t('sds.created', { at: when(r.created_at) })}{r.applied_at && ` · ${t('sds.applied', { at: when(r.applied_at) })}`}</p>
                {r.reason && <p className="text-xs">{r.reason}</p>}
                {r.decision_reason && <p className="text-xs text-mute">{t('sds.reason_line', { why: r.decision_reason })}</p>}
                <div className="mt-1 flex flex-wrap gap-2">
                  {r.status === 'pending' && (myId === r.requested_by || isAdmin) && (
                    <button type="button" className="btn px-2 py-1 text-xs" data-testid={`sds-withdraw-${r.id}`} onClick={() => setDlg({ t: 'withdraw', req: r })}>{t('sds.withdraw')}</button>
                  )}
                  {r.status === 'pending' && isAdmin && myId !== r.requested_by && (
                    <button type="button" className="btn btn-accent px-2 py-1 text-xs" data-testid={`sds-applied-${r.id}`} disabled={markApplied.isPending} onClick={() => setDlg({ t: 'applied', req: r })}>{t('sds.mark_applied')}</button>
                  )}
                  {r.status === 'pending' && isAdmin && myId === r.requested_by && (
                    <span className="text-xs text-mute" data-testid={`sds-separation-${r.id}`}>{t('sds.separation')}</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <StorageProtectionSettings />

      {dlg?.t === 'new' && (
        <FormDialog open onClose={close} testid="sds-dialog" title={t('sds.request_title')} busy={create.isPending} error={create.isError && !Object.keys(errs).length ? errText(create.error, t) : null}
          onSubmit={(reason) => create.mutate(driver === 's3'
            ? { driver, endpoint: endpoint.trim(), bucket: bucket.trim(), region: region.trim() || undefined, reason }
            : { driver, local_dir: localDir.trim() || undefined, reason }, { onSuccess: done })} />
      )}
      {dlg?.t === 'withdraw' && (
        <FormDialog open onClose={close} testid="sds-withdraw-dialog" title={t('sds.withdraw')} busy={withdraw.isPending} error={withdraw.isError ? errText(withdraw.error, t) : null}
          onSubmit={(reason) => withdraw.mutate({ id: dlg.req.id, reason }, { onSuccess: done })} />
      )}
      {dlg?.t === 'applied' && (
        <FormDialog open onClose={close} testid="sds-applied-dialog" title={t('sds.mark_applied')} busy={markApplied.isPending} error={markApplied.isError ? errText(markApplied.error, t) : null}
          onSubmit={(reason) => markApplied.mutate({ id: dlg.req.id, version: dlg.req.row_version, reason }, { onSuccess: done })} />
      )}
    </div>
  );
}
