import { PlugZap } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useCalendarSynchronization, useCalendarSyncCalendars, useCalendarSyncLinks, useCalendarSyncOAuthCallback, useCalendarSyncOAuthStart, useCalendarSyncRuns, useCalendarSyncStatus, useCalendarSyncTest, useExternalIntegrations, useGoogleMeetTest, useSaveExternalIntegration, useSlackMessages, useSlackNotify, useSlackTestConnection, useTeamsDispatch, useTeamsMessages, useTeamsNotify, useTeamsTestConnection, useZoomCreateMeeting, useZoomMeetingAction, useZoomMeetings, useZoomOauthStart, useZoomProcessQueue, useZoomTest, type ExtIntegrationSetting } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { IntegrationFramework } from './IntegrationFramework'; // 9991 (own line)

type FieldDef = { key: string; label: string; type: 'text' | 'number' | 'select' | 'multi' | 'bool' | 'boolean' | 'csv'; options?: { value: string; label: string }[] };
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
const SYNC_FIELDS: FieldDef[] = [
  { key: 'direction', label: 'extint.direction', type: 'select', options: DIRECTION_OPTIONS },
  { key: 'conflict_policy', label: 'extint.conflict_policy', type: 'select', options: CONFLICT_OPTIONS },
  { key: 'sync_interval_minutes', label: 'extint.sync_interval_minutes', type: 'number' },
  { key: 'push_path', label: 'extint.push_path', type: 'text' },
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
  slack: [
    { key: 'channel', label: 'extint.channel', type: 'text' },
    { key: 'workspace_name', label: 'extint.workspace_name', type: 'text' },
    { key: 'notify_on', label: 'extint.notify_on', type: 'multi', options: NOTIFY_EVENTS.map((e) => ({ value: e, label: `extint.ev_${e}` })) },
    { key: 'message_format', label: 'extint.message_format', type: 'select', options: [{ value: 'card', label: 'extint.format_card' }, { value: 'text', label: 'extint.format_text' }] },
    { key: 'base_url', label: 'extint.base_url', type: 'text' },
  ],
  zoom: [
    { key: 'auth_mode', label: 'extint.zoom_auth_mode', type: 'select', options: [{ value: 'server_to_server', label: 'extint.zoom_s2s' }, { value: 'oauth', label: 'extint.zoom_oauth' }] },
    { key: 'account_id', label: 'extint.zoom_account_id', type: 'text' },
    { key: 'client_id', label: 'extint.zoom_client_id', type: 'text' },
    { key: 'host_email', label: 'extint.zoom_host_email', type: 'text' },
    { key: 'timezone', label: 'extint.zoom_timezone', type: 'text' },
    { key: 'api_base_url', label: 'extint.zoom_api_base', type: 'text' },
    { key: 'oauth_base_url', label: 'extint.zoom_oauth_base', type: 'text' },
    { key: 'auto_create_on_meeting', label: 'extint.zoom_auto_create', type: 'boolean' },
    { key: 'decision_notify', label: 'extint.zoom_decision_notify', type: 'boolean' },
    { key: 'recording_enabled', label: 'extint.zoom_recording', type: 'boolean' },
    { key: 'transcript_enabled', label: 'extint.zoom_transcript', type: 'boolean' },
    { key: 'waiting_room', label: 'extint.zoom_waiting_room', type: 'boolean' },
    { key: 'join_before_host', label: 'extint.zoom_join_before_host', type: 'boolean' },
    { key: 'mute_upon_entry', label: 'extint.zoom_mute_upon_entry', type: 'boolean' },
    { key: 'registration_required', label: 'extint.zoom_registration', type: 'boolean' },
  ],
  google_calendar: [
    { key: 'client_id', label: 'extint.client_id', type: 'text' },
    { key: 'account_email', label: 'extint.account_email', type: 'text' },
    { key: 'oauth_redirect_uri', label: 'extint.oauth_redirect_uri', type: 'text' },
    { key: 'calendar_ids', label: 'extint.calendar_ids', type: 'csv' },
    { key: 'direction', label: 'extint.direction', type: 'select', options: DIRECTION_OPTIONS },
    { key: 'sync_enabled', label: 'extint.sync_enabled', type: 'bool' },
    { key: 'sync_interval_minutes', label: 'extint.sync_interval_minutes', type: 'number' },
    { key: 'sync_window_past_days', label: 'extint.sync_window_past_days', type: 'number' },
    { key: 'sync_window_future_days', label: 'extint.sync_window_future_days', type: 'number' },
    { key: 'sync_max_events', label: 'extint.sync_max_events', type: 'number' },
    { key: 'timezone', label: 'extint.timezone', type: 'text' },
    { key: 'send_updates', label: 'extint.send_updates', type: 'select', options: [
      { value: 'all', label: 'extint.send_all' },
      { value: 'externalOnly', label: 'extint.send_external' },
      { value: 'none', label: 'extint.send_none' },
    ] },
  ],
  outlook_calendar: [
    { key: 'tenant_id', label: 'extint.tenant_id', type: 'text' },
    { key: 'client_id', label: 'extint.client_id', type: 'text' },
    { key: 'account_email', label: 'extint.account_email', type: 'text' },
    { key: 'oauth_redirect_uri', label: 'extint.oauth_redirect_uri', type: 'text' },
    { key: 'calendar_ids', label: 'extint.calendar_ids', type: 'csv' },
    { key: 'direction', label: 'extint.direction', type: 'select', options: DIRECTION_OPTIONS },
    { key: 'sync_enabled', label: 'extint.sync_enabled', type: 'bool' },
    { key: 'sync_interval_minutes', label: 'extint.sync_interval_minutes', type: 'number' },
    { key: 'sync_window_past_days', label: 'extint.sync_window_past_days', type: 'number' },
    { key: 'sync_window_future_days', label: 'extint.sync_window_future_days', type: 'number' },
    { key: 'sync_max_events', label: 'extint.sync_max_events', type: 'number' },
    { key: 'timezone', label: 'extint.timezone', type: 'text' },
  ],
};

// Kinds whose sealed secret is a JSON envelope entered part by part: one password field per
// credential, only the filled parts are sent, and the server merges them over the stored
// envelope so a partial rotation never drops the other credentials. Values are never shown.
const SECRET_PARTS: Record<string, string[]> = {
  teams: ['webhook_url', 'security_token', 'client_secret'],
  slack: ['webhook_url', 'bot_token', 'signing_secret'],
  zoom: ['client_secret', 'webhook_secret_token'],
  google_calendar: ['client_secret', 'refresh_token'],
  outlook_calendar: ['client_secret', 'refresh_token'],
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
  const [secretParts, setSecretParts] = useState<Record<string, string>>({});
  const [clearSecret, setClearSecret] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const fields = KIND_FIELDS[item.kind] ?? [];
  const partKeys = SECRET_PARTS[item.kind] ?? [];
  const partsSecret = partKeys.some((k) => secretParts[k])
    ? JSON.stringify(Object.fromEntries(partKeys.filter((k) => secretParts[k]).map((k) => [k, secretParts[k]])))
    : '';
  const effectiveSecret = partsSecret || secret;
  const dirty = enabled !== item.enabled || JSON.stringify(config) !== JSON.stringify(item.config) || effectiveSecret !== '' || clearSecret;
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
        {fields.filter((f) => f.type !== 'boolean').map((f) => (
          <label key={f.key} className="block text-sm">
            <span className="mb-1 block font-medium">{t(f.label)}</span>
            {f.type === 'text' && (
              <input className="input w-full" data-testid={`extint-field-${item.kind}-${f.key}`} value={typeof config[f.key] === 'string' ? (config[f.key] as string) : ''} onChange={(e) => setField(f.key, e.target.value)} />
            )}
            {f.type === 'csv' && (
              <input className="input w-full" data-testid={`extint-field-${item.kind}-${f.key}`} value={Array.isArray(config[f.key]) ? (config[f.key] as string[]).join(', ') : ''} onChange={(e) => setField(f.key, e.target.value.split(',').map((v) => v.trim()).filter(Boolean))} />
            )}
            {f.type === 'number' && (
              <input className="input w-full" type="number" min={5} max={1440} data-testid={`extint-field-${item.kind}-${f.key}`} value={typeof config[f.key] === 'number' ? (config[f.key] as number) : ''} onChange={(e) => setField(f.key, e.target.value === '' ? '' : Number(e.target.value))} />
            )}
            {f.type === 'select' && (
              <select className="input w-full" data-testid={`extint-field-${item.kind}-${f.key}`} value={typeof config[f.key] === 'string' ? (config[f.key] as string) : ''} onChange={(e) => setField(f.key, e.target.value)}>
                <option value="" />
                {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
              </select>
            )}
            {f.type === 'bool' && (
              <input type="checkbox" checked={config[f.key] === true} onChange={(e) => setField(f.key, e.target.checked)} aria-label={t(f.label)} />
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
        {fields.filter((f) => f.type === 'boolean').map((f) => (
          <label key={f.key} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={config[f.key] === true} onChange={(e) => setField(f.key, e.target.checked)} />
            <span>{t(f.label)}</span>
          </label>
        ))}
        {partKeys.length ? (
          <>
            {partKeys.map((key) => (
              <label key={key} className="block text-sm">
                <span className="mb-1 block font-medium">{t(`extint.${key}`)}</span>
                <input className="input w-full" type="password" autoComplete="new-password" value={secretParts[key] ?? ''}
                  data-testid={`extint-${item.kind}-secret-${key}`}
                  placeholder={item.has_secret ? t('extint.secret_kept') : t('extint.secret_placeholder')}
                  onChange={(e) => setSecretParts((parts) => ({ ...parts, [key]: e.target.value }))} />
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
        {partKeys.length > 0 && (
          <button type="button" className="btn text-sm" data-testid={`extint-${item.kind}-delete`} disabled={save.isPending}
            onClick={() => { if (window.confirm(t('extint.delete_confirm'))) setDeleteOpen(true); }}>{t('extint.delete_config')}</button>
        )}
        <button className="btn btn-primary" disabled={!dirty || save.isPending} onClick={() => setReasonOpen(true)}>{t('extint.save')}</button>
      </div>
      {partKeys.length > 0 && (
        <FormDialog open={deleteOpen} onClose={() => setDeleteOpen(false)} title={t('extint.delete_config')} testid={`extint-delete-${item.kind}`} onSubmit={async (reason) => {
          // Delete = wipe config and the sealed secret and switch off, in one audited save:
          // the card returns unconfigured and nothing is left to revive.
          await save.mutateAsync({ kind: item.kind, enabled: false, config: {}, clear_secret: true, reason });
          toast(t('settings.audited'));
          setEnabled(false); setConfig({}); setSecret(''); setSecretParts({}); setClearSecret(false);
          setDeleteOpen(false);
        }} />
      )}
      {save.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(save.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.save')} testid={`extint-save-${item.kind}`} onSubmit={async (reason) => {
        await save.mutateAsync({ kind: item.kind, enabled, config: pruneConfig(config), secret: effectiveSecret || undefined, clear_secret: clearSecret || undefined, reason });
        toast(t('settings.audited'));
        setSecret(''); setSecretParts({});
        setClearSecret(false);
        setReasonOpen(false);
      }} />
    </div>
  );
}

type ChannelMessage = { id: string; direction: string; event_type: string; title: string; status: string; created_at: string };
type ChannelTestResult = { ok: boolean; checks: { name: string; ok: boolean; detail: string }[] };
type ChannelActivityProps = {
  kind: 'teams' | 'slack';
  ar: boolean;
  list: { data?: { items: ChannelMessage[] }; isError: boolean; error: unknown; refetch: () => unknown };
  notify: {
    isPending: boolean; isError: boolean; error: unknown;
    mutateAsync: (v: { event_type: string; entity_type?: string; local_id?: string; title: string; text?: string; reason: string }) => Promise<unknown>;
  };
  testConnection: {
    isPending: boolean;
    mutate: (v: { reason: string }, opts: { onSuccess: (r: ChannelTestResult) => void; onError: (e: unknown) => void }) => void;
  };
  testReason: string;
  extraAction?: ReactNode;
};

/** One channel-chat activity card (Teams/Slack): send form, connection test and the message log; only the hooks and the Teams dispatch button differ. */
function ChannelActivity({ kind, ar, list, notify, testConnection, testReason, extraAction }: ChannelActivityProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [testResult, setTestResult] = useState('');
  const [event, setEvent] = useState<string>('task_created');
  const [entity, setEntity] = useState<string>('task');
  const [localId, setLocalId] = useState('');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [reasonOpen, setReasonOpen] = useState(false);
  if (!list.data) return <QueryFallback queries={[list]} testid={`${kind}-messages-loading`} />;
  return (
    <div className="rounded border border-border p-3" data-testid={`extint-activity-${kind}`}>
      <h3 className="font-semibold">{t(`extint.kind_${kind}`)}</h3>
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
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.notify')} testid={`extint-${kind}-notify`} onSubmit={async (reason) => {
        await notify.mutateAsync({ event_type: event, entity_type: entity, local_id: localId || undefined, title, text: text || undefined, reason });
        toast(t('settings.audited'));
        setReasonOpen(false);
      }} />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="btn text-sm" data-testid={`extint-${kind}-test`} disabled={testConnection.isPending}
          onClick={() => testConnection.mutate({ reason: testReason }, {
            onSuccess: (r) => setTestResult(`${r.ok ? t('extint.test_ok') : t('extint.test_failed')}: ${r.checks.map((c) => `${c.name}=${c.ok ? 'ok' : c.detail}`).join(' · ')}`),
            onError: (e) => setTestResult(errText(e, t)),
          })}>{t('extint.test_connection')}</button>
        {extraAction}
        {testResult && <span className="text-sm text-mute" data-testid={`extint-${kind}-test-result`}>{testResult}</span>}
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

function TeamsActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const dispatch = useTeamsDispatch();
  const list = useTeamsMessages();
  const notify = useTeamsNotify();
  const testConnection = useTeamsTestConnection();
  return (
    <ChannelActivity kind="teams" ar={ar} list={list} notify={notify}
      testConnection={testConnection} testReason="Teams connection test from settings."
      extraAction={(
        <button type="button" className="btn text-sm" data-testid="extint-teams-dispatch" disabled={dispatch.isPending}
          onClick={() => dispatch.mutate({ reason: 'Dispatch queued Teams events from settings.' }, {
            onSuccess: (r) => toast(`${t('extint.dispatch')}: ${r.messages_sent}/${r.messages_sent + r.messages_failed} · ${r.meetings_created}`),
            onError: (e) => toast(errText(e, t)),
          })}>{t('extint.dispatch')}</button>
      )} />
  );
}

function SlackActivity({ ar }: { ar: boolean }) {
  const list = useSlackMessages();
  const notify = useSlackNotify();
  const testConnection = useSlackTestConnection();
  return (
    <ChannelActivity kind="slack" ar={ar} list={list} notify={notify}
      testConnection={testConnection} testReason="Slack connection test from settings." />
  );
}


function ZoomActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const list = useZoomMeetings();
  const test = useZoomTest();
  const oauth = useZoomOauthStart();
  const create = useZoomCreateMeeting();
  const action = useZoomMeetingAction();
  const queue = useZoomProcessQueue();
  const [topic, setTopic] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [duration, setDuration] = useState(60);
  const [inviteEmail, setInviteEmail] = useState('');
  const [reasonOpen, setReasonOpen] = useState<null | 'test' | 'oauth' | 'create' | 'queue'>(null);
  if (!list.data) return <QueryFallback queries={[list]} testid="zoom-meetings-loading" />;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-zoom">
      <h3 className="font-semibold">{t('extint.kind_zoom')}</h3>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className="btn" onClick={() => setReasonOpen('test')} disabled={test.isPending}>{t('extint.zoom_test')}</button>
        <button className="btn" onClick={() => setReasonOpen('oauth')} disabled={oauth.isPending}>{t('extint.zoom_connect_oauth')}</button>
        <button className="btn" onClick={() => setReasonOpen('queue')} disabled={queue.isPending}>{t('extint.zoom_process_queue')}</button>
      </div>
      {test.data && <p className="mt-2 text-sm">{t('extint.zoom_test_ok')}: {test.data.email ?? test.data.account_id ?? ''}</p>}
      <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setReasonOpen('create'); }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.zoom_topic')}</span>
          <input className="input w-full" value={topic} onChange={(e) => setTopic(e.target.value)} required />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.zoom_starts_at')}</span>
          <input className="input w-full" type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} required />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.zoom_duration')}</span>
          <input className="input w-full" type="number" min={1} max={1440} value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.zoom_invite_email')}</span>
          <input className="input w-full" type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
        </label>
        <div className="sm:col-span-2 flex justify-end">
          <button className="btn btn-primary" type="submit" disabled={!topic || !startsAt || create.isPending}>{t('extint.zoom_create_meeting')}</button>
        </div>
      </form>
      <FormDialog open={reasonOpen !== null} onClose={() => setReasonOpen(null)} title={t('extint.kind_zoom')} testid="extint-zoom-action" onSubmit={async (reason) => {
        if (reasonOpen === 'test') await test.mutateAsync({ reason });
        else if (reasonOpen === 'oauth') {
          const r = await oauth.mutateAsync({ redirect_uri: `${window.location.origin}/api/integrations/zoom/oauth/callback`, reason });
          window.open(r.authorize_url, '_blank', 'noopener');
        } else if (reasonOpen === 'queue') await queue.mutateAsync({ reason });
        else await create.mutateAsync({
          topic, starts_at: new Date(startsAt).toISOString(), duration_minutes: duration,
          invites: inviteEmail ? [{ email: inviteEmail, name: '', role: 'required' }] : [], reason,
        });
        toast(t('settings.audited'));
        setReasonOpen(null);
      }} />
      <h4 className="mt-4 font-semibold">{t('extint.zoom_meetings')}</h4>
      {list.data.items.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.zoom_empty_meetings')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {list.data.items.map((m) => (
            <li key={m.id} className="py-2 text-sm">
              <span className="font-medium">{m.topic}</span>
              <span className="text-mute"> · {m.status} · {fmtDateTime(m.created_at, ar ? 'ar' : 'en')}</span>
              {m.join_url && <> · <a className="underline" href={m.join_url} target="_blank" rel="noreferrer">{t('extint.zoom_join')}</a></>}
              <span className="ms-2 inline-flex gap-2">
                <button className="btn btn-sm" onClick={() => void action.mutateAsync({ id: m.id, action: 'sync-artifacts', reason: 'Sync Zoom recordings and transcript.' })}>{t('extint.zoom_sync_artifacts')}</button>
                <button className="btn btn-sm" onClick={() => void action.mutateAsync({ id: m.id, action: 'sync-attendance', reason: 'Sync Zoom attendance.' })}>{t('extint.zoom_sync_attendance')}</button>
                <button className="btn btn-sm" onClick={() => void action.mutateAsync({ id: m.id, action: 'cancel', reason: 'Cancel the Zoom meeting.' })}>{t('extint.zoom_cancel')}</button>
              </span>
              {(m.attendance?.length ?? 0) > 0 && (
                <p className="mt-1 text-sm text-mute" data-testid="zoom-attendance">
                  {t('extint.zoom_attendance')}: {m.attendance!.map((a) => a.email ?? a.name ?? '').filter(Boolean).join(', ')}
                </p>
              )}
              {m.artifacts.filter((a) => a.has_transcript).map((a) => (
                <pre key={a.id} className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-surface p-2 text-xs">{a.transcript_text}</pre>
              ))}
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


function CalendarActivity({ item }: { item: ExtIntegrationSetting }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const toast = useToast();
  const kind = item.kind;
  const status = useCalendarSyncStatus(kind);
  const test = useCalendarSyncTest(kind);
  const oauthStart = useCalendarSyncOAuthStart(kind);
  const oauthCallback = useCalendarSyncOAuthCallback(kind);
  const sync = useCalendarSynchronization(kind);
  const links = useCalendarSyncLinks(kind);
  const runs = useCalendarSyncRuns(kind);
  const save = useSaveExternalIntegration();
  const [showCalendars, setShowCalendars] = useState(false);
  const calendars = useCalendarSyncCalendars(kind, showCalendars);
  const [picked, setPicked] = useState<string[]>([]);
  const [action, setAction] = useState<'test' | 'link' | 'sync' | 'dry' | 'save-calendars' | null>(null);
  const [result, setResult] = useState('');
  const [code, setCode] = useState('');
  const [state, setState] = useState('');
  const [callbackOpen, setCallbackOpen] = useState(false);
  const busy = test.isPending || oauthStart.isPending || oauthCallback.isPending || sync.isPending || save.isPending;
  const err = test.error ?? oauthStart.error ?? oauthCallback.error ?? sync.error ?? save.error ?? calendars.error;
  return (
    <div className="rounded border border-border p-3" data-testid={`extint-activity-${kind}`}>
      <h3 className="font-semibold">{t(`extint.kind_${kind}`)}</h3>
      <p className="text-sm text-mute">{t(`extint.desc_${kind}`)}</p>
      <p className="mt-1 text-sm text-mute">
        {t('extint.cal_links')}: {status.data?.links ?? 0}
        {status.data?.last_run ? ` · ${t('extint.cal_last_run')}: ${status.data.last_run.status} ${fmtDateTime(status.data.last_run.created_at, ar ? 'ar' : 'en')}` : ''}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button className="btn" disabled={busy} onClick={() => setAction('link')}>{t('extint.cal_link_account')}</button>
        <button className="btn" disabled={busy} onClick={() => setCallbackOpen(true)}>{t('extint.cal_complete_link')}</button>
        <button className="btn" disabled={busy} onClick={() => setAction('test')}>{t('extint.test_connection')}</button>
        <button className="btn" disabled={busy} onClick={() => { setShowCalendars(true); setPicked(Array.isArray(item.config.calendar_ids) ? (item.config.calendar_ids as string[]) : []); }}>{t('extint.cal_pick')}</button>
        <button className="btn" disabled={busy} onClick={() => setAction('dry')}>{t('extint.cal_preview')}</button>
        <button className="btn btn-primary" disabled={busy} onClick={() => setAction('sync')}>{t('extint.cal_sync_now')}</button>
        {result && <span className="text-sm" role="status">{result}</span>}
      </div>
      {showCalendars && calendars.data && (
        <div className="mt-3">
          <ul className="space-y-1 text-sm">
            {calendars.data.items.map((c) => (
              <li key={c.id}>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={picked.includes(c.id)} onChange={(e) => setPicked((p) => e.target.checked ? [...p, c.id] : p.filter((v) => v !== c.id))} />
                  <span>{c.name}{c.primary ? ` (${t('extint.cal_primary')})` : ''}</span>
                  <span className="text-mute">{c.can_edit ? t('extint.cal_editable') : t('extint.cal_read_only')}</span>
                </label>
              </li>
            ))}
          </ul>
          <button className="btn mt-2" disabled={busy} onClick={() => setAction('save-calendars')}>{t('extint.cal_save_selection')}</button>
        </div>
      )}
      {(links.data?.items.length ?? 0) > 0 && (
        <ul className="mt-3 space-y-1 text-sm">
          {links.data?.items.slice(0, 10).map((l) => (
            <li key={l.id} className="flex justify-between gap-2"><span>{l.external_id}</span><span className="text-mute">{l.status} · {fmtDateTime(l.last_synced_at, ar ? 'ar' : 'en')}</span></li>
          ))}
        </ul>
      )}
      {(runs.data?.items.length ?? 0) > 0 && (
        <p className="mt-2 text-sm text-mute">{runs.data?.items.slice(0, 5).map((r) => `${r.status} ${fmtDateTime(r.created_at, ar ? 'ar' : 'en')}`).join(' · ')}</p>
      )}
      {err && <p className="mt-2 text-sm text-danger" role="alert">{errText(err, t)}</p>}
      <FormDialog open={callbackOpen} onClose={() => setCallbackOpen(false)} title={t('extint.cal_complete_link')} testid={`extint-${kind}-oauth-callback`} onSubmit={async (reason) => {
        await oauthCallback.mutateAsync({ code, state, reason });
        setResult(t('extint.cal_connected'));
        toast(t('settings.audited'));
        setCallbackOpen(false);
      }}>
        <label className="block text-sm"><span className="mb-1 block font-medium">{t('extint.cal_oauth_code')}</span>
          <input className="input w-full" value={code} onChange={(e) => setCode(e.target.value)} /></label>
        <label className="block text-sm"><span className="mb-1 block font-medium">{t('extint.cal_oauth_state')}</span>
          <input className="input w-full" value={state} onChange={(e) => setState(e.target.value)} /></label>
      </FormDialog>
      <FormDialog open={action !== null} onClose={() => setAction(null)} title={t(`extint.kind_${kind}`)} testid={`extint-${kind}-action`} onSubmit={async (reason) => {
        if (action === 'test') {
          const r = await test.mutateAsync({ reason });
          setResult(`${t('extint.test_ok')} · ${r.calendars} ${t('extint.cal_calendars')} · ${r.selected} ${t('extint.cal_selected')}`);
        } else if (action === 'link') {
          const r = await oauthStart.mutateAsync({ reason });
          window.open(r.authorize_url, '_blank', 'noopener,noreferrer');
          setResult(t('extint.cal_link_opened'));
        } else if (action === 'save-calendars') {
          await save.mutateAsync({ kind, enabled: item.enabled, config: pruneConfig({ ...item.config, calendar_ids: picked }), reason });
          setResult(t('extint.cal_selection_saved'));
        } else if (action === 'sync' || action === 'dry') {
          const r = await sync.mutateAsync({ dry_run: action === 'dry', reason });
          setResult(`${t('extint.cal_applied')}: ${r.applied} · ${t('extint.cal_failed')}: ${r.failed} · ${Object.entries(r.counts).map(([k, v]) => `${k}=${v}`).join(' ')}`);
        }
        toast(t('settings.audited'));
        setAction(null);
      }} />
    </div>
  );
}

function KindActivity({ item, ar }: { item: ExtIntegrationSetting; ar: boolean }) {
  const kind = item.kind;
  if (kind === 'teams') return <TeamsActivity ar={ar} />;
  if (kind === 'zoom') return <ZoomActivity ar={ar} />;
  if (kind === 'slack') return <SlackActivity ar={ar} />;
  if (kind === 'google_meet') return <GoogleMeetActivity />;
  if (kind === 'google_calendar' || kind === 'outlook_calendar') return <CalendarActivity item={item} />;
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
      {list.data.items.map((item) => <KindActivity key={`act-${item.kind}`} item={item} ar={ar} />)}
      <IntegrationFramework />
    </section>
  );
}

