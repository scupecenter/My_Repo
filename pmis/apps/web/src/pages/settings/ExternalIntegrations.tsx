import { PlugZap } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useExternalIntegrations, useGoogleMeetTest, useSaveExternalIntegration, useTeamsDispatch, useTeamsMessages, useTeamsNotify, useTeamsTestConnection, type ExtIntegrationSetting } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { IntegrationFramework } from './IntegrationFramework'; // 9991 (own line)

type FieldDef = { key: string; label: string; type: 'text' | 'number' | 'select' | 'multi' | 'bool'; options?: { value: string; label: string }[]; min?: number; max?: number };
const NOTIFY_EVENTS = ['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published', 'meeting_created', 'meeting_cancelled', 'meeting_decision', 'minutes_ready', 'recording_ready', 'transcript_ready'] as const;
const ENTITY_TYPES = ['task', 'record', 'site', 'contractor', 'invoice', 'document'] as const;

const DIRECTION_OPTIONS = [
  { value: 'two_way', label: 'extint.direction_two_way' },
  { value: 'inbound', label: 'extint.direction_inbound' },
  { value: 'outbound', label: 'extint.direction_outbound' },
];
const CONFLICT_OPTIONS = [
  { value: 'manual', label: 'extint.conflict_manual' },
  { value: 'external_wins', label: 'extint.conflict_external_wins' },
  { value: 'local_wins', label: 'extint.conflict_local_wins' },
];
/** ARCH46-27 replay expiry on every inbound provider webhook card (e-sign callback, ERP/Jira sync). */
const WEBHOOK_REPLAY_FIELDS: FieldDef[] = [
  { key: 'webhook_require_fresh', label: 'extint.webhook_require_fresh', type: 'bool' },
  { key: 'webhook_replay_window_seconds', label: 'extint.webhook_replay_window_seconds', type: 'number', min: 60, max: 900 },
  { key: 'webhook_nonce_retention_seconds', label: 'extint.webhook_nonce_retention_seconds', type: 'number', min: 900, max: 2592000 },
];
const SYNC_FIELDS: FieldDef[] = [
  { key: 'direction', label: 'extint.direction', type: 'select', options: DIRECTION_OPTIONS },
  { key: 'conflict_policy', label: 'extint.conflict_policy', type: 'select', options: CONFLICT_OPTIONS },
  { key: 'sync_interval_minutes', label: 'extint.sync_interval_minutes', type: 'number' },
  { key: 'push_path', label: 'extint.push_path', type: 'text' },
  ...WEBHOOK_REPLAY_FIELDS,
];

/** Every kind's full config surface: the admin enters data here and activates, nothing else. */
export const KIND_FIELDS: Record<string, FieldDef[]> = {
  scim: [
    { key: 'issuer', label: 'extint.issuer', type: 'text' },
    { key: 'system_name', label: 'extint.system_name', type: 'text' },
  ],
  esign: [
    { key: 'base_url', label: 'extint.base_url', type: 'text' },
    { key: 'provider', label: 'extint.provider', type: 'select', options: [
      { value: 'docusign', label: 'extint.provider_docusign' },
      { value: 'dropbox_sign', label: 'extint.provider_dropbox_sign' },
      { value: 'generic', label: 'extint.provider_generic' },
    ] },
    { key: 'system_name', label: 'extint.system_name', type: 'text' },
    { key: 'push_path', label: 'extint.push_path', type: 'text' },
    ...WEBHOOK_REPLAY_FIELDS,
  ],
  erp: [
    { key: 'base_url', label: 'extint.base_url', type: 'text' },
    { key: 'system_name', label: 'extint.system_name', type: 'text' },
    { key: 'company_code', label: 'extint.company_code', type: 'text' },
    ...SYNC_FIELDS,
  ],
  jira: [
    { key: 'base_url', label: 'extint.base_url', type: 'text' },
    { key: 'project_key', label: 'extint.project_key', type: 'text' },
    { key: 'system_name', label: 'extint.system_name', type: 'text' },
    ...SYNC_FIELDS,
  ],
  release: [
    { key: 'system_name', label: 'extint.system_name', type: 'text' },
    { key: 'base_url', label: 'extint.base_url', type: 'text' },
    { key: 'test_path', label: 'intfw.test_path', type: 'text' },
    { key: 'push_path', label: 'extint.push_path', type: 'text' },
    { key: 'notify_on', label: 'extint.notify_on', type: 'multi', options: NOTIFY_EVENTS.map((e) => ({ value: e, label: `extint.ev_${e}` })) },
  ],
  google_meet: [
    { key: 'client_id', label: 'extint.client_id', type: 'text' },
    { key: 'calendar_id', label: 'extint.calendar_id', type: 'text' },
    { key: 'organizer_email', label: 'extint.organizer_email', type: 'text' },
    { key: 'timezone', label: 'extint.timezone', type: 'text' },
    { key: 'send_updates', label: 'extint.send_updates', type: 'select', options: [
      { value: 'all', label: 'extint.send_all' },
      { value: 'externalOnly', label: 'extint.send_external' },
      { value: 'none', label: 'extint.send_none' },
    ] },
  ],
  teams: [
    { key: 'channel', label: 'extint.channel', type: 'text' },
    { key: 'team_name', label: 'extint.team_name', type: 'text' },
    { key: 'notify_on', label: 'extint.notify_on', type: 'multi', options: NOTIFY_EVENTS.map((e) => ({ value: e, label: `extint.ev_${e}` })) },
    { key: 'message_format', label: 'extint.message_format', type: 'select', options: [{ value: 'card', label: 'extint.format_card' }, { value: 'text', label: 'extint.format_text' }] },
    { key: 'graph_enabled', label: 'extint.graph_enabled', type: 'bool' },
    { key: 'tenant_id', label: 'extint.tenant_id', type: 'text' },
    { key: 'client_id', label: 'extint.client_id', type: 'text' },
    { key: 'organizer_upn', label: 'extint.organizer_upn', type: 'text' },
    { key: 'team_id', label: 'extint.team_id', type: 'text' },
    { key: 'channel_id', label: 'extint.channel_id', type: 'text' },
    { key: 'cloud', label: 'extint.cloud', type: 'select', options: [{ value: 'global', label: 'extint.cloud_global' }, { value: 'us_gov', label: 'extint.cloud_us_gov' }, { value: 'china', label: 'extint.cloud_china' }] },
    { key: 'timezone', label: 'extint.timezone', type: 'text' },
    { key: 'auto_create_meetings', label: 'extint.auto_create_meetings', type: 'bool' },
    { key: 'sync_recording', label: 'extint.sync_recording', type: 'bool' },
    { key: 'sync_transcript', label: 'extint.sync_transcript', type: 'bool' },
    { key: 'apply_transcript_as_minutes', label: 'extint.apply_transcript_as_minutes', type: 'bool' },
    { key: 'post_decisions', label: 'extint.post_decisions', type: 'bool' },
    { key: 'post_minutes', label: 'extint.post_minutes', type: 'bool' },
    { key: 'record_automatically', label: 'extint.record_automatically', type: 'bool' },
    { key: 'allow_transcription', label: 'extint.allow_transcription', type: 'bool' },
    { key: 'lobby_bypass', label: 'extint.lobby_bypass', type: 'select', options: ['organizer', 'organization', 'organizationAndFederated', 'everyone', 'invited'].map((v) => ({ value: v, label: `extint.lobby_${v}` })) },
  ],
};

/** Empty fields are omitted, never sent: the server config schema rejects '' for URL/enum/pattern keys. */
export function pruneConfig(config: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(config).filter(([, v]) => v !== '' && v !== undefined && v !== null));
}

function IntegrationCard({ item }: { item: ExtIntegrationSetting }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveExternalIntegration();
  const [enabled, setEnabled] = useState(item.enabled);
  const [config, setConfig] = useState<Record<string, unknown>>(item.config);
  const [secret, setSecret] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [securityToken, setSecurityToken] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const fields = KIND_FIELDS[item.kind] ?? [];
  const teamsSecret = item.kind === 'teams' && (webhookUrl || securityToken || clientSecret)
    ? JSON.stringify({ ...(webhookUrl ? { webhook_url: webhookUrl } : {}), ...(securityToken ? { security_token: securityToken } : {}), ...(clientSecret ? { client_secret: clientSecret } : {}) })
    : secret;
  const dirty = enabled !== item.enabled || JSON.stringify(config) !== JSON.stringify(item.config) || teamsSecret !== '' || clearSecret;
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
              <input className="input w-full" data-testid={`extint-field-${item.kind}-${f.key}`} value={typeof config[f.key] === 'string' ? (config[f.key] as string) : ''} onChange={(e) => setField(f.key, e.target.value)} />
            )}
            {f.type === 'number' && (
              <input className="input w-full" type="number" min={f.min ?? 5} max={f.max ?? 1440} data-testid={`extint-field-${item.kind}-${f.key}`} value={typeof config[f.key] === 'number' ? (config[f.key] as number) : ''} onChange={(e) => setField(f.key, e.target.value === '' ? '' : Number(e.target.value))} />
            )}
            {f.type === 'select' && (
              <select className="input w-full" data-testid={`extint-field-${item.kind}-${f.key}`} value={typeof config[f.key] === 'string' ? (config[f.key] as string) : ''} onChange={(e) => setField(f.key, e.target.value)}>
                <option value="" />
                {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
              </select>
            )}
            {f.type === 'bool' && (
              <input type="checkbox" checked={config[f.key] === true || (f.key === 'webhook_require_fresh' && config[f.key] !== false)} onChange={(e) => setField(f.key, e.target.checked)} aria-label={t(f.label)} />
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
        {item.kind === 'teams' ? (
          <>
            {([['webhook_url', webhookUrl, setWebhookUrl], ['security_token', securityToken, setSecurityToken], ['client_secret', clientSecret, setClientSecret]] as const).map(([key, value, set]) => (
              <label key={key} className="block text-sm">
                <span className="mb-1 block font-medium">{t(`extint.${key}`)}</span>
                <input className="input w-full" type="password" autoComplete="new-password" value={value}
                  placeholder={item.has_secret ? t('extint.secret_kept') : t('extint.secret_placeholder')} onChange={(e) => set(e.target.value)} />
              </label>
            ))}
          </>
        ) : (
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.secret')}</span>
          <input className="input w-full" type="password" autoComplete="new-password" value={secret} placeholder={item.has_secret ? t('extint.secret_kept') : t('extint.secret_placeholder')} onChange={(e) => setSecret(e.target.value)} />
        </label>
        )}
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.secret')}</span>
          {item.has_secret && (
            <label className="mt-1 flex items-center gap-1 text-xs text-mute">
              <input type="checkbox" checked={clearSecret} onChange={(e) => setClearSecret(e.target.checked)} />
              {t('extint.clear_secret')}
            </label>
          )}
        </label>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        {item.kind === 'teams' && (
          <button type="button" className="btn text-sm" data-testid="extint-teams-delete" disabled={save.isPending}
            onClick={() => { if (window.confirm(t('extint.delete_confirm'))) setDeleteOpen(true); }}>{t('extint.delete_config')}</button>
        )}
        <button className="btn btn-primary" disabled={!dirty || save.isPending} onClick={() => setReasonOpen(true)}>{t('extint.save')}</button>
      </div>
      {save.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(save.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.save')} testid={`extint-save-${item.kind}`} onSubmit={async (reason) => {
        await save.mutateAsync({ kind: item.kind, enabled, config: pruneConfig(config), secret: teamsSecret || undefined, clear_secret: clearSecret || undefined, reason });
        toast(t('settings.audited'));
        setSecret(''); setWebhookUrl(''); setSecurityToken(''); setClientSecret('');
        setClearSecret(false);
        setReasonOpen(false);
      }} />
      {item.kind === 'teams' && (
        <FormDialog open={deleteOpen} onClose={() => setDeleteOpen(false)} title={t('extint.delete_config')} testid="extint-delete-teams" onSubmit={async (reason) => {
          // Delete = wipe config and the sealed secret and switch off, in one audited save:
          // the kind returns unconfigured and nothing can send or receive until re-entered.
          await save.mutateAsync({ kind: item.kind, enabled: false, config: {}, clear_secret: true, reason });
          toast(t('settings.audited'));
          setEnabled(false); setConfig({}); setSecret(''); setWebhookUrl(''); setSecurityToken(''); setClientSecret('');
          setClearSecret(false);
          setDeleteOpen(false);
        }} />
      )}
    </div>
  );
}

function TeamsActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const list = useTeamsMessages();
  const notify = useTeamsNotify();
  const testConnection = useTeamsTestConnection();
  const dispatch = useTeamsDispatch();
  const [testResult, setTestResult] = useState<string>('');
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
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="btn text-sm" data-testid="extint-teams-test" disabled={testConnection.isPending}
          onClick={() => testConnection.mutate({ reason: 'Teams connection test from settings.' }, {
            onSuccess: (r) => setTestResult(`${r.ok ? t('extint.test_ok') : t('extint.test_failed')}: ${r.checks.map((c) => `${c.name}=${c.ok ? 'ok' : c.detail}`).join(' · ')}`),
            onError: (e) => setTestResult(errText(e, t)),
          })}>{t('extint.test_connection')}</button>
        <button type="button" className="btn text-sm" data-testid="extint-teams-dispatch" disabled={dispatch.isPending}
          onClick={() => dispatch.mutate({ reason: 'Dispatch queued Teams events from settings.' }, {
            onSuccess: (r) => toast(`${t('extint.dispatch')}: ${r.messages_sent}/${r.messages_sent + r.messages_failed} · ${r.meetings_created}`),
            onError: (e) => toast(errText(e, t)),
          })}>{t('extint.dispatch')}</button>
        {testResult && <span className="text-sm text-mute" data-testid="extint-teams-test-result">{testResult}</span>}
      </div>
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

function GoogleMeetActivity() {
  const { t } = useTranslation();
  const toast = useToast();
  const test = useGoogleMeetTest();
  const [reasonOpen, setReasonOpen] = useState(false);
  const [result, setResult] = useState<string>('');
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-google_meet">
      <h3 className="font-semibold">{t('extint.kind_google_meet')}</h3>
      <p className="text-sm text-mute">{t('extint.desc_google_meet')}</p>
      <div className="mt-3 flex items-center gap-3">
        <button className="btn" disabled={test.isPending} onClick={() => setReasonOpen(true)}>{t('extint.test_connection')}</button>
        {result && <span className="text-sm" role="status">{result}</span>}
      </div>
      {test.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(test.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.test_connection')} testid="extint-google-meet-test" onSubmit={async (reason) => {
        const r = await test.mutateAsync({ reason });
        setResult(r.ok ? t('extint.test_ok') : `${t('extint.test_failed')}${r.missing.length ? `: ${r.missing.join(', ')}` : ''}`);
        toast(t('settings.audited'));
        setReasonOpen(false);
      }} />
    </div>
  );
}

function KindActivity({ kind, ar }: { kind: string; ar: boolean }) {
  if (kind === 'teams') return <TeamsActivity ar={ar} />;
  if (kind === 'google_meet') return <GoogleMeetActivity />;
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
      <IntegrationFramework />
    </section>
  );
}
