import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { useCreateLink, useIntegrationLinks, useLinkPolicies, useSaveLinkPolicies, type LinkPolicies } from '@/api/integrations';
import { ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings > Integration > Link policies: the Link editor. Every per-link setting of the Settings matrix - channel, mode,
 * contract pin, retry and health overrides, dead-letter policy, schedule, masking, mTLS, entity and fiscal maps, attachments,
 * EDI template, provenance, transforms and the silence window - one document, saved with a reason and If-Match.
 * A new link starts off, in test mode, optionally from a template.
 */
const CHANNELS = ['rest', 'webhook', 'file_sftp', 'folder', 'email'] as const;
const REQUEUE = ['never', 'after_fix', 'interval'] as const;

function Bool({ label, value, onChange, testid }: { label: string; value: boolean; onChange: (v: boolean) => void; testid: string }) {
  return <label className="flex items-center justify-between gap-2 text-sm" data-testid={testid}><span>{label}</span><input type="checkbox" className="h-4 w-4" checked={value} onChange={(e) => onChange(e.target.checked)} /></label>;
}
function Num({ label, value, onChange, testid, min, max }: { label: string; value: number; onChange: (v: number) => void; testid: string; min?: number; max?: number }) {
  return <label className="flex items-center justify-between gap-2 text-sm" data-testid={testid}><span>{label}</span><input type="number" className="input w-28" value={value} min={min} max={max} onChange={(e) => onChange(Number(e.target.value))} /></label>;
}
function Txt({ label, value, onChange, testid }: { label: string; value: string; onChange: (v: string) => void; testid: string }) {
  return <label className="flex items-center justify-between gap-2 text-sm" data-testid={testid}><span>{label}</span><input className="input w-56" value={value} onChange={(e) => onChange(e.target.value)} /></label>;
}
function Sel({ label, value, onChange, testid, options }: { label: string; value: string; onChange: (v: string) => void; testid: string; options: readonly string[] }) {
  const { t } = useTranslation();
  return <label className="flex items-center justify-between gap-2 text-sm" data-testid={testid}><span>{label}</span>
    <select className="input w-40" value={value} onChange={(e) => onChange(e.target.value)}>{options.map((o) => <option key={o} value={o}>{t(`integration.opt_${o}`, o)}</option>)}</select></label>;
}

export function IntegrationLinkPolicies() {
  const { t } = useTranslation();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const links = useIntegrationLinks();
  const [id, setId] = useState(params.get('link') ?? '');
  const policies = useLinkPolicies(id || null);
  const save = useSaveLinkPolicies();
  const create = useCreateLink();
  const [draft, setDraft] = useState<LinkPolicies | null>(null);
  const [reason, setReason] = useState('');
  const [fresh, setFresh] = useState(params.get('new') === '1');
  const [newLink, setNewLink] = useState({ code: '', label: '', channel: 'rest' as string });

  const cur = draft ?? policies.data ?? null;

  const v = (k: string, d: unknown) => (cur?.[k] as typeof d) ?? d;
  const setV = (k: string, nv: unknown) => cur && setDraft({ ...cur, [k]: nv });

  return (
    <section className="space-y-3" data-testid="integration-link-policies">
      <div className="flex flex-wrap items-center gap-2">
        <select className="input" data-testid="policies-link" value={id} onChange={(e) => { setId(e.target.value); setDraft(null); setParams(e.target.value ? { link: e.target.value } : {}); }}>
          <option value="">{t('integration.pick_link')}</option>
          {(links.data?.items ?? []).map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
        <button type="button" className="btn" data-testid="policies-new" onClick={() => setFresh(true)}>{t('integration.new_link')}</button>
      </div>

      {fresh && (
        <div className="card space-y-2 p-4" data-testid="policies-create">
          <h2 className="font-bold">{t('integration.create_title')}</h2>
          <p className="text-sm text-mute">{t('integration.create_hint')}</p>
          <Txt label={t('integration.col_code')} testid="create-code" value={newLink.code} onChange={(x) => setNewLink({ ...newLink, code: x })} />
          <Txt label={t('integration.col_label')} testid="create-label" value={newLink.label} onChange={(x) => setNewLink({ ...newLink, label: x })} />
          <Sel label={t('integration.col_channel')} testid="create-channel" value={newLink.channel} onChange={(x) => setNewLink({ ...newLink, channel: x })} options={CHANNELS} />
          <input className="input w-full" data-testid="create-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('integration.reason')} aria-label={t('integration.reason')} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" onClick={() => setFresh(false)}>{t('common.cancel')}</button>
            <button type="button" className="btn btn-accent" data-testid="create-save" disabled={!newLink.code.trim() || !newLink.label.trim() || !reason.trim() || create.isPending}
              onClick={() => create.mutate({ code: newLink.code.trim(), label: newLink.label.trim(), channel: newLink.channel as 'rest', reason: reason.trim() }, { onSuccess: (r) => { toast(t('integration.done')); setFresh(false); setReason(''); setId(r.id); } , onError: (e) => toast(e.message) })}>
              {t('common.save')}
            </button>
          </div>
        </div>
      )}

      {id && (policies.isLoading ? <LoadingSkeleton /> : policies.isError || !cur ? <ErrorState onRetry={() => void policies.refetch()} /> : (
        <div className="space-y-3" data-testid="policies-editor">
          <div className="card grid gap-2 p-4 sm:grid-cols-2">
            <h2 className="font-bold sm:col-span-2">{t('integration.grp_main')}</h2>
            <Bool label={t('integration.g_link_enabled')} testid="p-enabled" value={!!v('enabled', false)} onChange={(x) => setV('enabled', x)} />
            <Sel label={t('integration.col_mode')} testid="p-mode" value={String(v('mode', 'test'))} onChange={(x) => setV('mode', x)} options={['test', 'live']} />
            <Sel label={t('integration.col_channel')} testid="p-channel" value={String(v('channel', 'rest'))} onChange={(x) => setV('channel', x)} options={CHANNELS} />
            <Txt label={t('integration.g_contract_version')} testid="p-contract" value={String(v('contract_version', 'latest'))} onChange={(x) => setV('contract_version', x)} />
            <Bool label={t('integration.g_idempotency_required')} testid="p-idem" value={!!v('idempotency_required', false)} onChange={(x) => setV('idempotency_required', x)} />
            <Txt label={t('integration.g_silence_window')} testid="p-silence" value={String(v('silence_window', ''))} onChange={(x) => setV('silence_window', x)} />
          </div>
          <div className="card grid gap-2 p-4 sm:grid-cols-2">
            <h2 className="font-bold sm:col-span-2">{t('integration.grp_retry')}</h2>
            <Num label={t('integration.g_retry_max_attempts')} testid="p-retry-max" value={Number(v('retry_max_attempts', 3))} min={0} max={20} onChange={(x) => setV('retry_max_attempts', x)} />
            <Sel label={t('integration.g_retry_backoff')} testid="p-retry-backoff" value={String(v('retry_backoff', 'fixed'))} onChange={(x) => setV('retry_backoff', x)} options={['fixed', 'exponential']} />
            <Num label={t('integration.g_retry_base_seconds')} testid="p-retry-base" value={Number(v('retry_base_seconds', 60))} min={5} max={3600} onChange={(x) => setV('retry_base_seconds', x)} />
            <Bool label={t('integration.g_retry_jitter')} testid="p-retry-jitter" value={!!v('retry_jitter', true)} onChange={(x) => setV('retry_jitter', x)} />
          </div>
          <div className="card grid gap-2 p-4 sm:grid-cols-2">
            <h2 className="font-bold sm:col-span-2">{t('integration.grp_dlq')}</h2>
            <Sel label={t('integration.g_dlq_requeue')} testid="p-dlq" value={String(v('dlq_requeue', 'never'))} onChange={(x) => setV('dlq_requeue', x)} options={REQUEUE} />
            <Num label={t('integration.g_dlq_interval')} testid="p-dlq-hours" value={Number(v('dlq_requeue_interval_hours', 24))} min={1} max={168} onChange={(x) => setV('dlq_requeue_interval_hours', x)} />
            <Num label={t('integration.g_dlq_cap')} testid="p-dlq-cap" value={Number(v('dlq_requeue_cap', 3))} min={0} max={20} onChange={(x) => setV('dlq_requeue_cap', x)} />
          </div>
          <div className="card grid gap-2 p-4 sm:grid-cols-2">
            <h2 className="font-bold sm:col-span-2">{t('integration.grp_schedule')}</h2>
            <Txt label={t('integration.g_schedule_cron')} testid="p-cron" value={String(v('schedule_cron', ''))} onChange={(x) => setV('schedule_cron', x)} />
            <Sel label={t('integration.g_schedule_window')} testid="p-window" value={String(v('schedule_window', 'anytime'))} onChange={(x) => setV('schedule_window', x)} options={['anytime', 'offhours']} />
            <Num label={t('integration.g_schedule_batch')} testid="p-batch" value={Number(v('schedule_batch_size', 500))} min={1} max={5000} onChange={(x) => setV('schedule_batch_size', x)} />
            <Txt label={t('integration.g_recon_cron')} testid="p-recon-cron" value={String(v('recon_schedule', ''))} onChange={(x) => setV('recon_schedule', x)} />
            <Num label={t('integration.g_recon_cap')} testid="p-recon-cap" value={Number(v('recon_mismatch_cap', 1000))} min={1} max={100000} onChange={(x) => setV('recon_mismatch_cap', x)} />
          </div>
          <div className="card grid gap-2 p-4 sm:grid-cols-2">
            <h2 className="font-bold sm:col-span-2">{t('integration.grp_health')}</h2>
            <Num label={t('integration.g_health_dead_threshold')} testid="p-h-dead" value={Number(v('health_dead_threshold', 1))} min={0} max={1000} onChange={(x) => setV('health_dead_threshold', x)} />
            <Num label={t('integration.g_health_failure_rate_pct')} testid="p-h-rate" value={Number(v('health_failure_rate_pct', 20))} min={1} max={100} onChange={(x) => setV('health_failure_rate_pct', x)} />
            <Num label={t('integration.g_health_no_success_hours')} testid="p-h-hours" value={Number(v('health_no_success_hours', 24))} min={1} max={720} onChange={(x) => setV('health_no_success_hours', x)} />
          </div>
          <div className="card grid gap-2 p-4 sm:grid-cols-2">
            <h2 className="font-bold sm:col-span-2">{t('integration.grp_channels')}</h2>
            <Bool label={t('integration.g_mtls_enabled')} testid="p-mtls" value={!!v('mtls_enabled', false)} onChange={(x) => setV('mtls_enabled', x)} />
            <Bool label={t('integration.g_attach_enabled')} testid="p-attach" value={!!v('attach_enabled', false)} onChange={(x) => setV('attach_enabled', x)} />
            <Sel label={t('integration.g_attach_direction')} testid="p-attach-dir" value={String(v('attach_direction', 'both'))} onChange={(x) => setV('attach_direction', x)} options={['in', 'out', 'both']} />
            <Num label={t('integration.g_attach_max_mb')} testid="p-attach-mb" value={Number(v('attach_max_mb', 10))} min={1} max={100} onChange={(x) => setV('attach_max_mb', x)} />
            <Txt label={t('integration.g_edi_template')} testid="p-edi" value={String(v('edi_template', ''))} onChange={(x) => setV('edi_template', x)} />
            <Bool label={t('integration.g_provenance_enabled')} testid="p-prov" value={!!v('provenance_enabled', false)} onChange={(x) => setV('provenance_enabled', x)} />
            <Bool label={t('integration.g_transforms_enabled')} testid="p-trans" value={!!v('transforms_enabled', false)} onChange={(x) => setV('transforms_enabled', x)} />
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <input className="input min-w-64 flex-1" data-testid="policies-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('integration.reason')} aria-label={t('integration.reason')} />
            <button type="button" className="btn btn-accent" data-testid="policies-save" disabled={!reason.trim() || save.isPending}
              onClick={() => save.mutate({ id, value: cur, reason: reason.trim() }, { onSuccess: () => { setDraft(null); setReason(''); toast(t('integration.done')); }, onError: (e) => toast(e.message) })}>
              {t('common.save')}
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
