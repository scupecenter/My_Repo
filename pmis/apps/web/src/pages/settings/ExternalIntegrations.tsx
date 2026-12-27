import { PlugZap } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useErpDeadLetters, useErpResendDeadLetter, useErpSyncRun, useErpSyncStatus, useErpSyncTest, useDeleteErpConnection, useExternalIntegrations, useSaveExternalIntegration, useTeamsMessages, useTeamsNotify, type ExtIntegrationSetting } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

type FieldDef = { key: string; label: string; type: 'text' | 'number' | 'select' | 'multi' | 'json'; options?: { value: string; label: string }[] };
const NOTIFY_EVENTS = ['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published'] as const;
const ENTITY_TYPES = ['task', 'record', 'site', 'contractor', 'invoice', 'document'] as const;

const KIND_FIELDS: Record<string, FieldDef[]> = {
  teams: [
    { key: 'channel', label: 'extint.channel', type: 'text' },
    { key: 'team_name', label: 'extint.team_name', type: 'text' },
    { key: 'notify_on', label: 'extint.notify_on', type: 'multi', options: NOTIFY_EVENTS.map((e) => ({ value: e, label: `extint.ev_${e}` })) },
    { key: 'message_format', label: 'extint.message_format', type: 'select', options: [{ value: 'card', label: 'extint.format_card' }, { value: 'text', label: 'extint.format_text' }] },
  ],
  erp: [
    { key: 'base_url', label: 'extint.base_url', type: 'text' },
    { key: 'system_name', label: 'extint.system_name', type: 'text' },
    { key: 'company_code', label: 'extint.company_code', type: 'text' },
    { key: 'erp_provider', label: 'extint.erp_provider', type: 'select', options: [{ value: 'sap', label: 'SAP' }, { value: 'oracle', label: 'Oracle' }, { value: 'dynamics', label: 'Dynamics' }, { value: 'odoo', label: 'Odoo' }, { value: 'netsuite', label: 'NetSuite' }, { value: 'quickbooks', label: 'QuickBooks' }, { value: 'xero', label: 'Xero' }, { value: 'generic', label: 'extint.provider_generic' }] },
    { key: 'direction', label: 'extint.direction', type: 'select', options: [{ value: 'two_way', label: 'extint.dir_two_way' }, { value: 'inbound', label: 'extint.dir_inbound' }, { value: 'outbound', label: 'extint.dir_outbound' }] },
    { key: 'conflict_policy', label: 'extint.conflict_policy', type: 'select', options: [{ value: 'manual', label: 'extint.cp_manual' }, { value: 'external_wins', label: 'extint.cp_external_wins' }, { value: 'local_wins', label: 'extint.cp_local_wins' }] },
    { key: 'sync_interval_minutes', label: 'extint.sync_interval_minutes', type: 'number' },
    { key: 'max_items_per_run', label: 'extint.max_items_per_run', type: 'number' },
    { key: 'push_path', label: 'extint.push_path', type: 'text' },
    { key: 'read_path', label: 'extint.read_path', type: 'text' },
    { key: 'read_method', label: 'extint.read_method', type: 'select', options: [{ value: 'GET', label: 'extint.method_get' }, { value: 'POST', label: 'extint.method_post' }] },
    { key: 'read_limit_param', label: 'extint.read_limit_param', type: 'text' },
    { key: 'auth_type', label: 'extint.auth_type', type: 'select', options: [{ value: 'bearer', label: 'extint.auth_bearer' }, { value: 'api_key', label: 'extint.auth_api_key' }, { value: 'basic', label: 'extint.auth_basic' }, { value: 'none', label: 'extint.auth_none' }, { value: 'oauth2_client_credentials', label: 'extint.auth_oauth2_client_credentials' }, { value: 'oauth2_refresh_token', label: 'extint.auth_oauth2_refresh_token' }] },
    { key: 'oauth_token_url', label: 'extint.oauth_token_url', type: 'text' },
    { key: 'oauth_scope', label: 'extint.oauth_scope', type: 'text' },
    { key: 'oauth_client_id', label: 'extint.oauth_client_id', type: 'text' },
    { key: 'auth_header', label: 'extint.auth_header', type: 'text' },
    { key: 'auth_prefix', label: 'extint.auth_prefix', type: 'text' },
    { key: 'items_path', label: 'extint.items_path', type: 'text' },
    { key: 'field_item_code', label: 'extint.field_item_code', type: 'text' },
    { key: 'field_name', label: 'extint.field_name', type: 'text' },
    { key: 'field_unit', label: 'extint.field_unit', type: 'text' },
    { key: 'field_quantity_on_hand', label: 'extint.field_quantity_on_hand', type: 'text' },
    { key: 'field_erp_updated_at', label: 'extint.field_erp_updated_at', type: 'text' },
    { key: 'erp_entity_mappings', label: 'extint.erp_entity_mappings', type: 'json' },
  ],
  // __MORE_KIND_FIELDS__
};

function IntegrationCard({ item }: { item: ExtIntegrationSetting }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveExternalIntegration();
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
            {f.type === 'json' && (
              <textarea className="input w-full font-mono text-xs" rows={6} spellCheck={false}
                placeholder='[{"entity":"invoices","enabled":true,"format":"edifact","read_path":"/invoices","push_path":"/invoices/sync","field_map":{"external_id":"BGM.2"},"custom_fields":{"tax_code":"MOA.1.2"}}]'
                value={typeof config[f.key] === 'string' ? (config[f.key] as string) : config[f.key] ? JSON.stringify(config[f.key], null, 2) : ''}
                onChange={(e) => setField(f.key, e.target.value)} />
            )}
            {f.type === 'number' && (
              <input className="input w-full" type="number" value={typeof config[f.key] === 'number' ? (config[f.key] as number) : ''} onChange={(e) => setField(f.key, e.target.value === '' ? undefined : Number(e.target.value))} />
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
      <div className="mt-3 flex justify-end">
        <button className="btn btn-primary" disabled={!dirty || save.isPending} onClick={() => setReasonOpen(true)}>{t('extint.save')}</button>
      </div>
      {save.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(save.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.save')} testid={`extint-save-${item.kind}`} onSubmit={async (reason) => {
        await save.mutateAsync({ kind: item.kind, enabled, config: Object.fromEntries(Object.entries(config).filter(([, v]) => v !== '')), secret: secret || undefined, clear_secret: clearSecret || undefined, reason });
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

function ErpActivity() {
  const { t } = useTranslation();
  const toast = useToast();
  const status = useErpSyncStatus();
  const test = useErpSyncTest();
  const run = useErpSyncRun();
  const deleteConnection = useDeleteErpConnection();
  const deadLetters = useErpDeadLetters();
  const resend = useErpResendDeadLetter();
  const [resendId, setResendId] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const s = status.data;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-erp">
      <h3 className="font-semibold">{t('extint.kind_erp')}</h3>
      {s && (
        <p className="mt-1 text-sm text-mute">
          {s.provider} · {s.provider_pack} · {s.company_field} · {t('extint.direction')}: {t(`extint.dir_${s.direction}`)} · {t('extint.conflict_policy')}: {t(`extint.cp_${s.conflict_policy}`)} · {t('extint.push_path')}: {s.push_path} · {t('extint.read_path')}: {s.read_method} {s.read_path} · {t('extint.auth_type')}: {t(`extint.auth_${s.auth_type}`)} · {s.mirror.count} · {t('extint.erp_entities')}: {s.entities?.filter((e) => e.enabled).length ?? 0}/{s.entities?.length ?? 0} · {t('extint.erp_test_gate')}: {s.test_gate?.ok ? t('extint.erp_test_ok', { count: s.mirror.count }) : t('extint.erp_test_fail')}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="btn" data-testid="erp-test" disabled={test.isPending} onClick={() => test.mutate(undefined, {
          onSuccess: (r) => toast(r.ok ? t('extint.erp_test_ok', { count: r.items }) : t('extint.erp_test_fail')),
          onError: () => toast(t('extint.erp_test_fail')),
        })}>{t('extint.erp_test')}</button>
        <button className="btn btn-primary" data-testid="erp-run" disabled={run.isPending || !status.data?.enabled} onClick={() => setReasonOpen(true)}>{t('extint.erp_run')}</button>
        <button className="btn" data-testid="erp-delete-connection" disabled={deleteConnection.isPending} onClick={() => setDeleteOpen(true)}>{t('extint.erp_delete_connection')}</button>
      </div>
      {test.data && (
        <p className="mt-2 text-sm" role="status" data-testid="erp-preview-result">
          {test.data.provider} · {test.data.provider_pack} · {test.data.company_field} · {test.data.company_mismatch ? t('extint.erp_test_fail') : t('ui.preview')}: {test.data.preview?.previewed ?? 0} · {t('registers.duplicate')}: {test.data.preview?.duplicates ?? 0} · {t('tmap.review_status_conflict')}: {test.data.preview?.conflicts ?? 0}
        </p>
      )}
      {test.data?.sample && (
        <p className="mt-2 text-sm" role="status" data-testid="erp-test-sample">
          {t('extint.erp_test_sample', { code: test.data.sample.item_code, name: test.data.sample.name, quantity: test.data.sample.quantity_on_hand ?? '—', unit: test.data.sample.unit ?? '' })}
        </p>
      )}
      {run.data && (
        <p className="mt-2 text-sm" role="status">
          {t('extint.erp_run_done', { fetched: run.data.fetched, stored: run.data.stored, skipped: run.data.skipped, conflicts: run.data.conflicts, pushed: run.data.pushed })}
        </p>
      )}
      {(test.isError || run.isError) && <p className="mt-2 text-sm text-danger" role="alert">{errText(test.error ?? run.error, t)}</p>}
      {s?.framework && (
        <p className="mt-2 text-sm text-mute" data-testid="erp-framework">
          {t('extint.erp_framework')}: {s.framework.link_code} · {s.framework.protocol}
          {s.oauth ? ` · OAuth2 ${s.oauth.grant}` : ''}
        </p>
      )}
      {(deadLetters.data?.dead_letters.length ?? 0) > 0 && (
        <div className="mt-3" data-testid="erp-dead-letters">
          <h4 className="font-semibold">{t('extint.erp_dead_letters')} ({deadLetters.data!.count})</h4>
          <ul className="mt-1 space-y-1 text-sm">
            {deadLetters.data!.dead_letters.map((d) => (
              <li key={d.event_id} className="flex flex-wrap items-center gap-2">
                <span>{d.entity} · {d.status} · {t('extint.erp_resends')}: {d.resends}</span>
                {d.status === 'failed' && (
                  <button className="btn" data-testid={`erp-resend-${d.event_id}`} disabled={resend.isPending}
                    onClick={() => setResendId(d.event_id)}>{t('extint.erp_resend')}</button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <FormDialog open={resendId !== null} onClose={() => setResendId(null)} title={t('extint.erp_resend')} testid="extint-erp-resend" onSubmit={async (reason) => {
        if (resendId) await resend.mutateAsync({ id: resendId, reason });
        setResendId(null);
        toast(t('settings.audited'));
      }} />
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.erp_run')} testid="extint-erp-run" onSubmit={async (reason) => {
        await run.mutateAsync({ reason, confirm: true });
        setReasonOpen(false);
      }} />
      <FormDialog open={deleteOpen} onClose={() => setDeleteOpen(false)} title={t('extint.erp_delete_connection')} testid="extint-erp-delete" onSubmit={async (reason) => {
        await deleteConnection.mutateAsync({ reason });
        toast(t('extint.erp_connection_deleted'));
        setDeleteOpen(false);
      }} />
    </div>
  );
}

function KindActivity({ kind, ar }: { kind: string; ar: boolean }) {
  if (kind === 'teams') return <TeamsActivity ar={ar} />;
  if (kind === 'erp') return <ErpActivity />;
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
