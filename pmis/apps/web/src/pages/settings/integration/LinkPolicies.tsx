import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { useCreateLink, useIntegrationLinks, useLinkPolicies, useSaveLinkPolicies, type LinkPolicies } from '@/api/integrations';
import { ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Integration > Link policies. This form edits the fields served by the policy endpoint.
 * A new link starts off, in test mode.
 */
const CHANNELS = ['rest', 'webhook', 'file_sftp', 'folder', 'email'] as const;
const REQUEUE = ['never', 'interval'] as const;
const RUN_KINDS = ['pull', 'push', 'reconciliation', 'health'] as const;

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
    <select className="input w-40" value={value} onChange={(e) => onChange(e.target.value)}>{options.map((o) => <option key={o} value={o}>{t(`integration.opt_${o}`, { defaultValue: t(`integration.kind_${o}`, { defaultValue: t(`integration.res_${o}`, o) }) })}</option>)}</select></label>;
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
  const [mask, setMask] = useState<string | null>(null);
  const [draft, setDraft] = useState<LinkPolicies | null>(null);
  const [reason, setReason] = useState('');
  const [fresh, setFresh] = useState(params.get('new') === '1');
  const [newLink, setNewLink] = useState({ code: '', label: '', channel: 'rest' as string });

  const cur = draft ?? policies.data ?? null;

  const getGroup = (k: string) => (cur?.[k] ?? {}) as Record<string, unknown>;
  const setV = (k: string, nv: unknown) => cur && setDraft({ ...cur, [k]: nv });
  const setNested = (group: string, k: string, nv: unknown) => setV(group, { ...getGroup(group), [k]: nv });
  const dlq = getGroup('dlq');
  const schedule = getGroup('schedule');
  const dirty = !!cur && !!policies.data && JSON.stringify(cur) !== JSON.stringify(policies.data);
  return (
    <section className="space-y-3" data-testid="integration-link-policies">
      <UnsavedGuard scope="settings" dirty={!!draft || !!reason.trim() || (fresh && (!!newLink.code.trim() || !!newLink.label.trim() || newLink.channel !== 'rest'))} needsReason label={t('integration.title')} onSave={async (why) => {
        let did = false;
        if (draft && cur && id) { await save.mutateAsync({ id, value: cur, reason: why }); setDraft(null); setMask(null); did = true; }
        if (fresh && newLink.code.trim() && newLink.label.trim()) { const r = await create.mutateAsync({ code: newLink.code.trim(), label: newLink.label.trim(), channel: newLink.channel as 'rest', reason: why }); setFresh(false); setId(r.id); did = true; }
        if (!did) return false;
        setReason(''); toast(t('integration.done')); return true;
      }} />
      <div className="flex flex-wrap items-center gap-2">
        <select className="input" data-testid="policies-link" value={id} onChange={(e) => { setId(e.target.value); setDraft(null); setMask(null); setReason(''); setParams(e.target.value ? { link: e.target.value } : {}); }}>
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
            <Bool label={t('integration.g_idempotency_required')} testid="p-idem" value={cur.idempotency_required === true} onChange={(x) => setV('idempotency_required', x)} />
            <Bool label={t('integration.g_provenance_enabled')} testid="p-prov" value={cur.provenance_enabled === true} onChange={(x) => setV('provenance_enabled', x)} />
            <Sel label={t('integration.policy_conflicts')} testid="p-conflicts" value={String(cur.conflict_policy ?? 'queue')} onChange={(x) => setV('conflict_policy', x)} options={['queue', 'erp_wins', 'system_wins', 'newest_wins']} />
          </div>
          <div className="card grid gap-2 p-4 sm:grid-cols-2">
            <h2 className="font-bold sm:col-span-2">{t('integration.grp_dlq')}</h2>
            <Sel label={t('integration.g_dlq_requeue')} testid="p-dlq" value={String(dlq.requeue ?? 'never')} onChange={(x) => setNested('dlq', 'requeue', x)} options={REQUEUE} />
            <Num label={t('integration.g_dlq_interval')} testid="p-dlq-hours" value={Number(dlq.interval_hours ?? 24)} min={1} max={720} onChange={(x) => setNested('dlq', 'interval_hours', x)} />
            <Num label={t('integration.g_dlq_cap')} testid="p-dlq-cap" value={Number(dlq.cap ?? 3)} min={0} max={10} onChange={(x) => setNested('dlq', 'cap', x)} />
          </div>
          <div className="card grid gap-2 p-4 sm:grid-cols-2">
            <h2 className="font-bold sm:col-span-2">{t('integration.grp_schedule')}</h2>
            <Sel label={t('integration.col_kind')} testid="p-schedule-kind" value={String(schedule.kind ?? 'pull')} onChange={(x) => setNested('schedule', 'kind', x)} options={RUN_KINDS} />
            <Num label={t('integration.schedule_interval')} testid="p-schedule-minutes" value={Number(schedule.every_minutes ?? 60)} min={5} max={10080} onChange={(x) => setNested('schedule', 'every_minutes', x)} />
          </div>
          <label className="card block p-4">{t('integration.link_mask_label')}
            <textarea className="input mt-1 w-full font-mono" data-testid="p-mask" value={mask ?? ((cur.mask_list ?? []) as string[]).join('\n')} onChange={(e) => {
              setMask(e.target.value);
              setV('mask_list', e.target.value.split('\n').map((s) => s.trim()).filter(Boolean));
            }} />
          </label>
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <input className="input min-w-64 flex-1" data-testid="policies-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('integration.reason')} aria-label={t('integration.reason')} />
            <button type="button" className="btn btn-accent" data-testid="policies-save" disabled={!draft || reason.trim().length < 3 || save.isPending}
              onClick={() => save.mutate({ id, value: cur, reason: reason.trim() }, { onSuccess: () => { setDraft(null); setMask(null); setReason(''); toast(t('integration.done')); }, onError: (e) => toast(e.message) })}>
              {t('common.save')}
            </button>
          </div>
        </div>
      ))}
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => { if (!id || !cur) { res(false); return; } save.mutate({ id, value: cur, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }); })} />
    </section>
  );
}
