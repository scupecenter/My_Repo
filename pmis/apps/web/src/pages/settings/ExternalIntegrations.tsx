import { PlugZap } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useDeleteExternalIntegration, useEsignAdapters, useEsignPolicies, useEsignTestSend, useEsignTests,
  useExternalIntegrations, useSaveEsignAdapter, useSaveEsignPolicy, useSaveExternalIntegration,
  useTeamsMessages, useTeamsNotify,
  type EsignAdapter, type EsignPolicy, type EsignTestRun, type ExtIntegrationSetting,
} from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

type FieldDef = { key: string; label: string; type: 'text' | 'select' | 'multi' | 'textarea' | 'bool' | 'number'; options?: { value: string; label: string }[]; defaultOn?: boolean };
const NOTIFY_EVENTS = ['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published'] as const;
const ENTITY_TYPES = ['task', 'record', 'site', 'contractor', 'invoice', 'document'] as const;

const KIND_FIELDS: Record<string, FieldDef[]> = {
  teams: [
    { key: 'channel', label: 'extint.channel', type: 'text' },
    { key: 'team_name', label: 'extint.team_name', type: 'text' },
    { key: 'notify_on', label: 'extint.notify_on', type: 'multi', options: NOTIFY_EVENTS.map((e) => ({ value: e, label: `extint.ev_${e}` })) },
    { key: 'message_format', label: 'extint.message_format', type: 'select', options: [{ value: 'card', label: 'extint.format_card' }, { value: 'text', label: 'extint.format_text' }] },
  ],
  esign: [
    { key: 'provider', label: 'extint.provider', type: 'select', options: [
      { value: 'docusign', label: 'extint.provider_docusign' },
      { value: 'dropbox_sign', label: 'extint.provider_dropbox_sign' },
      { value: 'generic', label: 'extint.provider_generic' },
    ] },
    { key: 'base_url', label: 'extint.base_url', type: 'text' },
    { key: 'esign_account_id', label: 'extint.esign_account_id', type: 'text' },
    { key: 'esign_auth_mode', label: 'extint.esign_auth_mode', type: 'select', options: [
      { value: 'bearer', label: 'extint.auth_bearer' },
      { value: 'oauth_client_credentials', label: 'extint.auth_oauth_client_credentials' },
      { value: 'oauth_jwt', label: 'extint.auth_oauth_jwt' },
    ] },
    { key: 'esign_oauth_client_id', label: 'extint.esign_oauth_client_id', type: 'text' },
    { key: 'esign_oauth_token_url', label: 'extint.esign_oauth_token_url', type: 'text' },
    { key: 'esign_oauth_scope', label: 'extint.esign_oauth_scope', type: 'text' },
    { key: 'esign_oauth_user_id', label: 'extint.esign_oauth_user_id', type: 'text' },
    { key: 'esign_userinfo_url', label: 'extint.esign_userinfo_url', type: 'text' },
    { key: 'esign_download_path', label: 'extint.esign_download_path', type: 'text' },
    { key: 'esign_void_path', label: 'extint.esign_void_path', type: 'text' },
    { key: 'esign_reminder_path', label: 'extint.esign_reminder_path', type: 'text' },
    { key: 'esign_webhook_tolerance_seconds', label: 'extint.esign_webhook_tolerance_seconds', type: 'number' },
    { key: 'trust_ca_pem', label: 'extint.trust_ca_pem', type: 'textarea' },
    { key: 'trust_intermediate_pem', label: 'extint.trust_intermediate_pem', type: 'textarea' },
    { key: 'trust_require_chain', label: 'extint.trust_require_chain', type: 'bool' },
    { key: 'trust_tsa_url', label: 'extint.trust_tsa_url', type: 'text' },
    { key: 'trust_tsa_policy_oid', label: 'extint.trust_tsa_policy_oid', type: 'text' },
    { key: 'trust_require_timestamp', label: 'extint.trust_require_timestamp', type: 'bool' },
    { key: 'trust_pades_enabled', label: 'extint.trust_pades_enabled', type: 'bool', defaultOn: true },
    { key: 'trust_cades_enabled', label: 'extint.trust_cades_enabled', type: 'bool', defaultOn: true },
    { key: 'trust_ocsp_url', label: 'extint.trust_ocsp_url', type: 'text' },
    { key: 'trust_require_ocsp', label: 'extint.trust_require_ocsp', type: 'bool' },
    { key: 'trust_crl_url', label: 'extint.trust_crl_url', type: 'text' },
    { key: 'trust_require_crl', label: 'extint.trust_require_crl', type: 'bool' },
  ],
  // __MORE_KIND_FIELDS__
};

function IntegrationCard({ item }: { item: ExtIntegrationSetting }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveExternalIntegration();
  const remove = useDeleteExternalIntegration();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [enabled, setEnabled] = useState(item.enabled);
  const [config, setConfig] = useState<Record<string, unknown>>(item.config);
  const [secret, setSecret] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const fields = KIND_FIELDS[item.kind] ?? [];
  const dirty = enabled !== item.enabled || JSON.stringify(config) !== JSON.stringify(item.config) || secret !== '' || clearSecret;
  const setField = (key: string, value: unknown) => setConfig((c) => ({ ...c, [key]: value }));
  return (
    <div className="rounded border border-border p-3" data-testid={`extint-card-${item.kind}`}>
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold">{t(`extint.kind_${item.kind}`)}</h3>
          <p className="text-sm text-mute">{t(`extint.desc_${item.kind}`)}</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span>{t('extint.enabled')}</span>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} aria-label={t('extint.enabled')} />
          <span className="text-mute">{enabled ? t('extint.on') : t('extint.off')}</span>
        </label>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {fields.map((f) => (
          <label key={f.key} className="block text-sm">
            <span className="mb-1 block font-medium">{t(f.label)}</span>
            {f.type === 'text' && (
              <input className="input w-full" value={typeof config[f.key] === 'string' ? (config[f.key] as string) : ''} onChange={(e) => setField(f.key, e.target.value)} />
            )}
            {f.type === 'textarea' && (
              <textarea className="input w-full mono" rows={4} data-testid={`extint-field-${f.key}`} value={typeof config[f.key] === 'string' ? (config[f.key] as string) : ''} onChange={(e) => setField(f.key, e.target.value)} />
            )}
            {f.type === 'bool' && (
              <input type="checkbox" data-testid={`extint-field-${f.key}`} checked={f.defaultOn ? config[f.key] !== false : config[f.key] === true} onChange={(e) => setField(f.key, e.target.checked)} />
            )}
            {f.type === 'number' && (
              <input type="number" className="input w-full" data-testid={`extint-field-${f.key}`} value={typeof config[f.key] === 'number' ? String(config[f.key]) : ''} onChange={(e) => setField(f.key, e.target.value === '' ? undefined : Number(e.target.value))} />
            )}
            {f.type === 'select' && (
              <select className="input w-full" value={typeof config[f.key] === 'string' ? (config[f.key] as string) : ''} onChange={(e) => setField(f.key, e.target.value)}>
                <option value="" />
                {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
              </select>
            )}
            {f.type === 'multi' && (
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {(f.options ?? []).map((o) => {
                  const cur = Array.isArray(config[f.key]) ? (config[f.key] as string[]) : [];
                  return (
                    <label key={o.value} className="flex items-center gap-1">
                      <input type="checkbox" checked={cur.includes(o.value)} onChange={(e) => setField(f.key, e.target.checked ? [...cur, o.value] : cur.filter((v) => v !== o.value))} />
                      {t(o.label)}
                    </label>
                  );
                })}
              </div>
            )}
          </label>
        ))}
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.secret')}</span>
          <input className="input w-full" type="password" autoComplete="new-password" value={secret} placeholder={item.has_secret ? t('extint.secret_kept') : t('extint.secret_placeholder')} onChange={(e) => setSecret(e.target.value)} />
          {item.has_secret && (
            <label className="mt-1 flex items-center gap-1 text-xs text-mute">
              <input type="checkbox" checked={clearSecret} onChange={(e) => setClearSecret(e.target.checked)} />
              {t('extint.clear_secret')}
            </label>
          )}
        </label>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <button className="btn" disabled={remove.isPending} data-testid={`extint-delete-${item.kind}`}
            onClick={() => setDeleteOpen(true)}>{t('extint.delete')}</button>
          <span className="text-xs text-mute">{t('extint.delete_hint')}</span>
        </span>
        <button className="btn btn-primary" disabled={!dirty || save.isPending} onClick={() => setReasonOpen(true)}>{t('extint.save')}</button>
      </div>
      {save.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(save.error, t)}</p>}
      {remove.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(remove.error, t)}</p>}
      <FormDialog open={deleteOpen} onClose={() => setDeleteOpen(false)} title={t('extint.delete')} testid={`extint-delete-confirm-${item.kind}`} onSubmit={async (reason) => {
        await remove.mutateAsync({ kind: item.kind, reason });
        toast(t('settings.audited'));
        setEnabled(false);
        setConfig({});
        setSecret('');
        setClearSecret(false);
        setDeleteOpen(false);
      }} />
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.save')} testid={`extint-save-${item.kind}`} onSubmit={async (reason) => {
        await save.mutateAsync({ kind: item.kind, enabled, config, secret: secret || undefined, clear_secret: clearSecret || undefined, reason });
        toast(t('settings.audited'));
        setSecret('');
        setClearSecret(false);
        setReasonOpen(false);
      }} />
    </div>
  );
}

function TeamsActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const list = useTeamsMessages();
  const notify = useTeamsNotify();
  const [event, setEvent] = useState<string>('task_created');
  const [entity, setEntity] = useState<string>('task');
  const [localId, setLocalId] = useState('');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [reasonOpen, setReasonOpen] = useState(false);
  if (!list.data) return <QueryFallback queries={[list]} testid="teams-messages-loading" />;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-teams">
      <h3 className="font-semibold">{t('extint.kind_teams')}</h3>
      <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setReasonOpen(true); }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.event')}</span>
          <select className="input w-full" value={event} onChange={(e) => setEvent(e.target.value)}>
            {NOTIFY_EVENTS.map((e) => <option key={e} value={e}>{t(`extint.ev_${e}`)}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.entity')}</span>
          <select className="input w-full" value={entity} onChange={(e) => setEntity(e.target.value)}>
            {ENTITY_TYPES.map((e) => <option key={e} value={e}>{t(`extint.ent_${e}`)}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.local_id')}</span>
          <input className="input w-full" value={localId} onChange={(e) => setLocalId(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.event_title')}</span>
          <input className="input w-full" value={title} onChange={(e) => setTitle(e.target.value)} required />
        </label>
        <label className="block text-sm sm:col-span-2">
          <span className="mb-1 block font-medium">{t('extint.message_format')}</span>
          <input className="input w-full" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <div className="sm:col-span-2 flex justify-end">
          <button className="btn btn-primary" type="submit" disabled={!title || notify.isPending}>{t('extint.send')}</button>
        </div>
      </form>
      {notify.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(notify.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.notify')} testid="extint-teams-notify" onSubmit={async (reason) => {
        await notify.mutateAsync({ event_type: event, entity_type: entity, local_id: localId || undefined, title, text: text || undefined, reason });
        toast(t('settings.audited'));
        setReasonOpen(false);
      }} />
      <h4 className="mt-4 font-semibold">{t('extint.messages')}</h4>
      {list.data.items.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_messages')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {list.data.items.map((m) => (
            <li key={m.id} className="py-2 text-sm">
              <span className="font-medium">{m.title}</span>
              <span className="text-mute"> · {m.direction} · {m.event_type} · {m.status} · {fmtDateTime(m.created_at, ar ? 'ar' : 'en')}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EsignToggleRow({ title, detail, enabled, disabled, onToggle }: {
  title: string; detail: string; enabled: boolean; disabled: boolean; onToggle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <li className="flex items-center justify-between gap-2 py-2 text-sm">
      <span>
        <span className="font-medium">{title}</span>
        <span className="text-mute">{detail}</span>
      </span>
      <button className="btn" disabled={disabled} onClick={onToggle}>
        {enabled ? t('extint.off') : t('extint.on')}
      </button>
    </li>
  );
}

function EsignActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const tests = useEsignTests();
  const adapters = useEsignAdapters();
  const policies = useEsignPolicies();
  const testSend = useEsignTestSend();
  const saveAdapter = useSaveEsignAdapter();
  const savePolicy = useSaveEsignPolicy();
  const [pending, setPending] = useState<null | { title: string; run: (reason: string) => Promise<unknown> }>(null);
  const [lastTest, setLastTest] = useState<EsignTestRun | null>(null);
  if (!tests.data || !adapters.data || !policies.data) {
    return <QueryFallback queries={[tests, adapters, policies]} testid="esign-loading" />;
  }
  const runs: EsignTestRun[] = tests.data.items;
  const adapterRows: EsignAdapter[] = adapters.data.items;
  const policyRows: EsignPolicy[] = policies.data.items;
  const ask = (title: string, run: (reason: string) => Promise<unknown>) => setPending({ title, run });
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-esign">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{t('extint.kind_esign')}</h3>
        <button className="btn" disabled={testSend.isPending}
          onClick={() => ask(t('extint.test_send'), async (reason) => {
            setLastTest(await testSend.mutateAsync({ reason }));
          })}>
          {t('extint.test_send')}
        </button>
      </div>
      <p className="text-sm text-mute">{t('extint.test_send_hint')}</p>
      {lastTest?.trust_checks && (
        <div data-testid="extint-trust-checks">
          <h4 className="mt-4 font-semibold">{t('extint.trust_checks')}</h4>
          <ul className="mt-2 divide-y divide-border">
            {lastTest.trust_checks.map((c) => (
              <li key={c.service} className="py-2 text-sm">
                <span className="font-medium">{c.service}</span>
                <span className="text-mute"> · {c.ok ? t('extint.test_ok') : t('extint.test_failed')} · {c.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <h4 className="mt-4 font-semibold">{t('extint.adapter')}</h4>
      {adapterRows.length === 0 ? <p className="text-sm text-mute">{t('extint.desc_esign')}</p> : (
        <ul className="mt-2 divide-y divide-border">
          {adapterRows.map((a) => (
            <EsignToggleRow key={a.id} title={t(`extint.provider_${a.provider}`)}
              detail={` · ${a.scope_kind}${a.scope_id ? `:${a.scope_id}` : ''} · ${a.enabled ? t('extint.on') : t('extint.off')}`}
              enabled={a.enabled} disabled={saveAdapter.isPending}
              onToggle={() => ask(t('extint.adapter'), (reason) =>
                saveAdapter.mutateAsync({ scope_kind: a.scope_kind, scope_id: a.scope_id || undefined,
                  provider: a.provider, enabled: !a.enabled, config: a.config, reason }))} />
          ))}
        </ul>
      )}
      <h4 className="mt-4 font-semibold">{t('extint.policy')}</h4>
      {policyRows.length === 0 ? <p className="text-sm text-mute">{t('extint.policy')}</p> : (
        <ul className="mt-2 divide-y divide-border">
          {policyRows.map((p) => (
            <EsignToggleRow key={p.id} title={`${p.scope_kind}${p.scope_id ? `:${p.scope_id}` : ''}`}
              detail={` · ${p.requirement ?? ''} · ${t('extint.quorum')} ${p.quorum ?? ''} · ${p.routing_mode === 'parallel' ? t('extint.routing_parallel') : t('extint.routing_sequential')} · ${p.enabled ? t('extint.on') : t('extint.off')}`}
              enabled={p.enabled ?? false} disabled={savePolicy.isPending}
              onToggle={() => ask(t('extint.policy'), (reason) =>
                savePolicy.mutateAsync({ scope_kind: p.scope_kind, scope_id: p.scope_id || undefined,
                  enabled: !(p.enabled ?? false), reason }))} />
          ))}
        </ul>
      )}
      <h4 className="mt-4 font-semibold">{t('extint.tests')}</h4>
      {runs.length === 0 ? <p className="text-sm text-mute">{t('extint.empty_tests')}</p> : (
        <ul className="mt-2 divide-y divide-border">
          {runs.map((r) => (
            <li key={r.id} className="py-2 text-sm">
              <span className="font-medium">{r.ok ? t('extint.test_ok') : t('extint.test_failed')}</span>
              <span className="text-mute">
                {' · '}{t(`extint.provider_${r.provider}`)}{' · '}{r.auth_mode}{' · '}{r.endpoint_host}
                {' · '}{fmtDateTime(r.created_at, ar ? 'ar' : 'en')}{r.error ? ` · ${r.error}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      {(testSend.isError || saveAdapter.isError || savePolicy.isError) && (
        <p className="mt-2 text-sm text-danger" role="alert">
          {errText(testSend.error ?? saveAdapter.error ?? savePolicy.error, t)}
        </p>
      )}
      <FormDialog open={pending !== null} onClose={() => setPending(null)}
        title={pending?.title ?? ''} testid="extint-esign-action" onSubmit={async (reason) => {
          await pending?.run(reason);
          toast(t('settings.audited'));
          setPending(null);
        }} />
    </div>
  );
}

function KindActivity({ kind, ar }: { kind: string; ar: boolean }) {
  if (kind === 'teams') return <TeamsActivity ar={ar} />;
  if (kind === 'esign') return <EsignActivity ar={ar} />;
  // __MORE_ACTIVITIES__
  return null;
}

/** External integrations (migrations 4296, 9619-9622): all kinds, off by default, admin-activated. */
export function ExternalIntegrations() {
  const { t, i18n } = useTranslation();
  const list = useExternalIntegrations();
  if (!list.data) return <QueryFallback queries={[list]} testid="extint-loading" />;
  const ar = i18n.language === 'ar';
  return (
    <section className="card space-y-5 p-4" data-testid="page-external-integrations">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><PlugZap size={16} aria-hidden />{t('extint.title')}</h2>
        <p className="text-sm text-mute">{t('extint.note')}</p>
      </div>
      {list.data.items.map((item) => <IntegrationCard key={item.kind} item={item} />)}
      {list.data.items.map((item) => <KindActivity key={`act-${item.kind}`} kind={item.kind} ar={ar} />)}
    </section>
  );
}
