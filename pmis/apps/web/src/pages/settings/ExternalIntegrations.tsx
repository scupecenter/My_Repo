import { PlugZap } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useExternalIntegrations, useSaveExternalIntegration, useSlackMessages, useSlackNotify, useSlackTestConnection, useTeamsDispatch, useTeamsMessages, useTeamsNotify, useTeamsTestConnection, useZoomCreateMeeting, useZoomMeetingAction, useZoomMeetings, useZoomOauthStart, useZoomProcessQueue, useZoomTest, useCalendarLinks, useSaveCalendarLink, usePushCalendarLink, usePullCalendar, useCalendarFreeBusy, useCalendarTestConnection, useDeleteCalendar, type ExtIntegrationSetting, useGoogleMeetTest } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { IntegrationFramework } from './IntegrationFramework'; // 9991 (own line)

type FieldDef = { key: string; label: string; type: 'text' | 'number' | 'select' | 'multi' | 'bool' | 'boolean'; options?: { value: string; label: string }[] };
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
  calendar: [
    { key: 'calendar_provider', label: 'extint.calendar_provider', type: 'select', options: [{ value: 'google', label: 'extint.provider_google' }, { value: 'outlook', label: 'extint.provider_outlook' }] },
    { key: 'calendar_id', label: 'extint.calendar_id', type: 'text' },
    { key: 'client_id', label: 'extint.client_id', type: 'text' },
    { key: 'tenant_id', label: 'extint.tenant_id', type: 'text' },
    { key: 'outlook_user_id', label: 'extint.outlook_user_id', type: 'text' },
    { key: 'timezone', label: 'extint.timezone', type: 'text' },
    { key: 'direction', label: 'extint.direction', type: 'select', options: [{ value: 'two_way', label: 'extint.dir_two_way' }, { value: 'inbound', label: 'extint.dir_inbound' }, { value: 'outbound', label: 'extint.dir_outbound' }] },
    { key: 'sync_interval_minutes', label: 'extint.sync_interval_minutes', type: 'text' },
    { key: 'conflict_policy', label: 'extint.conflict_policy', type: 'select', options: [{ value: 'manual', label: 'extint.conflict_manual' }, { value: 'external_wins', label: 'extint.conflict_external_wins' }, { value: 'local_wins', label: 'extint.conflict_local_wins' }] },
    { key: 'per_user_enabled', label: 'extint.per_user_enabled', type: 'boolean' },
    { key: 'google_client_id', label: 'extint.google_client_id', type: 'text' },
    { key: 'outlook_client_id', label: 'extint.outlook_client_id', type: 'text' },
    { key: 'pull_days', label: 'extint.pull_days', type: 'text' },
    { key: 'field_map_title', label: 'extint.field_map_title', type: 'text' },
    { key: 'field_map_start', label: 'extint.field_map_start', type: 'text' },
    { key: 'field_map_end', label: 'extint.field_map_end', type: 'text' },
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
};

/** Empty fields are omitted, never sent: the server config schema rejects '' for URL/enum/pattern keys. */
export function pruneConfig(config: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(config).filter(([, v]) => v !== '' && v !== undefined && v !== null));
}
// Kinds whose sealed secret is a JSON envelope entered part by part: one password field per
// credential, only the filled parts are sent, and the server merges them over the stored
// envelope so a partial rotation never drops the other credentials. Values are never shown.
const SECRET_PARTS: Record<string, string[]> = {
  teams: ['webhook_url', 'security_token', 'client_secret'],
  calendar: ['google_service_account_key', 'outlook_client_secret', 'google_oauth_client_secret', 'outlook_oauth_client_secret'],
};

function IntegrationCard({ item }: { item: ExtIntegrationSetting }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveExternalIntegration();
  const calendarTest = useCalendarTestConnection();
  const deleteCalendar = useDeleteCalendar();
  const [testNote, setTestNote] = useState('');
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
  const resetSecrets = () => { setSecret(''); setSecretParts({}); setClearSecret(false); };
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
              <input className="input w-full" data-testid={`extint-field-${item.kind}-${f.key}`} value={typeof config[f.key] === 'string' || typeof config[f.key] === 'number' ? String(config[f.key]) : ''} onChange={(e) => setField(f.key, e.target.value)} />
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
                  placeholder={item.has_secret ? t('extint.secret_kept') : t('extint.secret_placeholder')}
                  onChange={(e) => setSecretParts((v) => ({ ...v, [key]: e.target.value }))} />
              </label>
            ))}
          </>
        ) : (
          <label className="block text-sm">
            <span className="mb-1 block font-medium">{t('extint.secret')}</span>
            <input className="input w-full" type="password" autoComplete="new-password" value={secret} placeholder={item.has_secret ? t('extint.secret_kept') : t('extint.secret_placeholder')} onChange={(e) => setSecret(e.target.value)} />
          </label>
        )}
        {item.has_secret && (
          <label className="mt-1 flex items-center gap-1 text-xs text-mute">
            <input type="checkbox" checked={clearSecret} onChange={(e) => setClearSecret(e.target.checked)} />
            {t('extint.clear_secret')}
          </label>
        )}
      </div>
      <div className="mt-3 flex justify-end gap-2">
        {item.kind === 'teams' && (
          <button type="button" className="btn text-sm" data-testid="extint-teams-delete" disabled={save.isPending}
            onClick={() => { if (window.confirm(t('extint.delete_confirm'))) setDeleteOpen(true); }}>{t('extint.delete_config')}</button>
        )}
        {item.kind === 'calendar' && (
          <button type="button" className="btn text-sm" data-testid="extint-calendar-delete" disabled={save.isPending}
            onClick={() => { if (window.confirm(t('extint.delete_confirm_calendar'))) setDeleteOpen(true); }}>{t('extint.delete_config')}</button>
        )}
        {item.kind === 'calendar' && (
          <button type="button" className="btn text-sm" data-testid="extint-calendar-test-draft" disabled={calendarTest.isPending}
            onClick={() => {
              const cleanConfig = Object.fromEntries(Object.entries(pruneConfig(config))
                .map(([k, v]) => [k, (k === 'sync_interval_minutes' || k === 'pull_days') && typeof v === 'string' ? Number(v) : v]));
              calendarTest.mutate({ config: cleanConfig, secret: effectiveSecret || undefined, reason: 'Calendar draft connection test from settings.' }, {
                onSuccess: (r) => setTestNote(`${t('extint.test_ok')}: ${r.summary ?? r.calendar_id}`),
                onError: () => setTestNote(t('extint.test_failed')),
              });
            }}>{t('extint.test_connection')}</button>
        )}
        {testNote && <span className="text-sm text-mute" data-testid="extint-calendar-test-note">{testNote}</span>}
        <button className="btn btn-primary" disabled={!dirty || save.isPending} onClick={() => setReasonOpen(true)}>{t('extint.save')}</button>
      </div>
      {save.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(save.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.save')} testid={`extint-save-${item.kind}`} onSubmit={async (reason) => {
        // Blank fields are dropped (an empty string is not a valid enum/id) and the one
        // numeric field is sent as a number, so the card alone can activate the kind.
        const cleanConfig = Object.fromEntries(Object.entries(pruneConfig(config))
          .map(([k, v]) => [k, (k === 'sync_interval_minutes' || k === 'pull_days') && typeof v === 'string' ? Number(v) : v]));
        await save.mutateAsync({ kind: item.kind, enabled, config: cleanConfig, secret: effectiveSecret || undefined, clear_secret: clearSecret || undefined, reason });
        toast(t('settings.audited'));
        resetSecrets();
        setReasonOpen(false);
      }} />
      {(item.kind === 'teams' || item.kind === 'calendar') && (
        <FormDialog open={deleteOpen} onClose={() => setDeleteOpen(false)} title={t('extint.delete_config')} testid={`extint-delete-${item.kind}`} onSubmit={async (reason) => {
          // Delete = wipe config and the sealed secret and switch off, in one audited save:
          // the kind returns unconfigured and nothing is left to revive.
          if (item.kind === 'calendar') await deleteCalendar.mutateAsync({ reason });
          else await save.mutateAsync({ kind: item.kind, enabled: false, config: {}, clear_secret: true, reason });
          toast(t('settings.audited'));
          setEnabled(false); setConfig({}); resetSecrets();
          setDeleteOpen(false);
        }} />
      )}
    </div>
  );
}

type NotifyMessage = { id: string; title: string; direction: string; event_type: string; status: string; created_at: string };

function NotifyForm({ event, setEvent, entity, setEntity, localId, setLocalId, title, setTitle, text, setText, pending, onOpenReason }: {
  event: string; setEvent: (v: string) => void; entity: string; setEntity: (v: string) => void;
  localId: string; setLocalId: (v: string) => void; title: string; setTitle: (v: string) => void;
  text: string; setText: (v: string) => void; pending: boolean; onOpenReason: () => void;
}) {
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
      <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); onOpenReason(); }}>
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
          <button className="btn btn-primary" type="submit" disabled={!title || pending}>{t('extint.send')}</button>
        </div>
      </form>
  );
}

function NotifyMessages({ items, ar }: { items: NotifyMessage[]; ar: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <h4 className="mt-4 font-semibold">{t('extint.messages')}</h4>
      {items.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_messages')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {items.map((m) => (
            <li key={m.id} className="py-2 text-sm">
              <span className="font-medium">{m.title}</span>
              <span className="text-mute"> · {m.direction} · {m.event_type} · {m.status} · {fmtDateTime(m.created_at, ar ? 'ar' : 'en')}</span>
            </li>
          ))}
        </ul>
      )}
    </>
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
      <NotifyForm event={event} setEvent={setEvent} entity={entity} setEntity={setEntity} localId={localId} setLocalId={setLocalId} title={title} setTitle={setTitle} text={text} setText={setText} pending={notify.isPending} onOpenReason={() => setReasonOpen(true)} />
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
        <NotifyMessages items={list.data.items} ar={ar} />
      )}
    </div>
  );
}


function SlackActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const list = useSlackMessages();
  const notify = useSlackNotify();
  const testConnection = useSlackTestConnection();
  const [testResult, setTestResult] = useState('');
  const [event, setEvent] = useState<string>('task_created');
  const [entity, setEntity] = useState<string>('task');
  const [localId, setLocalId] = useState('');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [reasonOpen, setReasonOpen] = useState(false);
  if (!list.data) return <QueryFallback queries={[list]} testid="slack-messages-loading" />;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-slack">
      <h3 className="font-semibold">{t('extint.kind_slack')}</h3>
      <NotifyForm event={event} setEvent={setEvent} entity={entity} setEntity={setEntity} localId={localId} setLocalId={setLocalId} title={title} setTitle={setTitle} text={text} setText={setText} pending={notify.isPending} onOpenReason={() => setReasonOpen(true)} />
      {notify.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(notify.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.notify')} testid="extint-slack-notify" onSubmit={async (reason) => {
        await notify.mutateAsync({ event_type: event, entity_type: entity, local_id: localId || undefined, title, text: text || undefined, reason });
        toast(t('settings.audited'));
        setReasonOpen(false);
      }} />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="btn text-sm" data-testid="extint-slack-test" disabled={testConnection.isPending}
          onClick={() => testConnection.mutate({ reason: 'Slack connection test from settings.' }, {
            onSuccess: (r) => setTestResult(`${r.ok ? t('extint.test_ok') : t('extint.test_failed')}: ${r.checks.map((c) => `${c.name}=${c.ok ? 'ok' : c.detail}`).join(' · ')}`),
            onError: (e) => setTestResult(errText(e, t)),
          })}>{t('extint.test_connection')}</button>
        {testResult && <span className="text-sm text-mute" data-testid="extint-slack-test-result">{testResult}</span>}
      </div>
      <NotifyMessages items={list.data.items} ar={ar} />
    </div>
  );
}


function CalendarActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const links = useCalendarLinks();
  const saveLink = useSaveCalendarLink();
  const push = usePushCalendarLink();
  const pull = usePullCalendar();
  const testConnection = useCalendarTestConnection();
  const [testResult, setTestResult] = useState('');
  const [entity, setEntity] = useState('task');
  const [localId, setLocalId] = useState('');
  const [extId, setExtId] = useState('');
  const [title, setTitle] = useState('');
  const [direction, setDirection] = useState('two_way');
  const [reasonOpen, setReasonOpen] = useState(false);
  const [pushId, setPushId] = useState<string | null>(null);
  const [pullOpen, setPullOpen] = useState(false);
  const [timeMin, setTimeMin] = useState('');
  const [timeMax, setTimeMax] = useState('');
  const [fbMin, setFbMin] = useState('');
  const [fbMax, setFbMax] = useState('');
  const [fbGo, setFbGo] = useState(false);
  const fb = useCalendarFreeBusy(fbGo ? fbMin : '', fbGo ? fbMax : '');
  if (!links.data) return <QueryFallback queries={[links]} testid="calendar-links-loading" />;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-calendar">
      <h3 className="font-semibold">{t('extint.kind_calendar')}</h3>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" className="btn text-sm" data-testid="extint-calendar-test" disabled={testConnection.isPending}
          onClick={() => testConnection.mutate({ reason: 'Calendar connection test from settings.' }, {
            onSuccess: (r) => setTestResult(`${r.ok ? t('extint.test_ok') : t('extint.test_failed')}: ${r.summary ?? r.calendar_id}`),
            onError: (e) => setTestResult(errText(e, t)),
          })}>{t('extint.test_connection')}</button>
        {testResult && <span className="text-sm text-mute" data-testid="extint-calendar-test-result">{testResult}</span>}
      </div>
      <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setReasonOpen(true); }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.entity')}</span>
          <select className="input w-full" value={entity} onChange={(e) => setEntity(e.target.value)}>
            <option value="task">{t('extint.ent_task')}</option>
            <option value="record">{t('extint.ent_record')}</option>
            <option value="site">{t('extint.ent_site')}</option>
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.local_id')}</span>
          <input className="input w-full" value={localId} onChange={(e) => setLocalId(e.target.value)} required />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.external_event_id')}</span>
          <input className="input w-full" value={extId} onChange={(e) => setExtId(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.event_title')}</span>
          <input className="input w-full" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.direction')}</span>
          <select className="input w-full" value={direction} onChange={(e) => setDirection(e.target.value)}>
            <option value="two_way">{t('extint.dir_two_way')}</option>
            <option value="inbound">{t('extint.dir_inbound')}</option>
            <option value="outbound">{t('extint.dir_outbound')}</option>
          </select>
        </label>
        <div className="flex items-end justify-end">
          <button className="btn btn-primary" type="submit" disabled={!localId || saveLink.isPending}>{t('extint.new_link')}</button>
        </div>
      </form>
      {saveLink.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(saveLink.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.new_link')} testid="extint-calendar-link" onSubmit={async (reason) => {
        await saveLink.mutateAsync({ entity_type: entity, local_id: localId, external_event_id: extId || undefined, title: title || undefined, direction, reason });
        toast(t('settings.audited'));
        setReasonOpen(false);
      }} />
      <h4 className="mt-4 font-semibold">{t('extint.links')}</h4>
      {links.data.items.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_links')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {links.data.items.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2 py-2 text-sm">
              <span><span className="font-medium">{l.title || l.local_id}</span><span className="text-mute"> · {l.entity_type} · {l.direction} · {l.status}</span></span>
              <button className="btn btn-secondary" disabled={push.isPending} onClick={() => setPushId(l.id)}>{t('extint.push')}</button>
            </li>
          ))}
        </ul>
      )}
      <FormDialog open={pushId !== null} onClose={() => setPushId(null)} title={t('extint.push')} testid="extint-calendar-push" onSubmit={async (reason) => {
        if (pushId) await push.mutateAsync({ id: pushId, reason });
        toast(t('settings.audited'));
        setPushId(null);
      }} />
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn btn-secondary" onClick={() => setPullOpen(true)}>{t('extint.pull')}</button>
      </div>
      <FormDialog open={pullOpen} onClose={() => setPullOpen(false)} title={t('extint.pull')} testid="extint-calendar-pull" onSubmit={async (reason) => {
        await pull.mutateAsync({ time_min: timeMin || undefined, time_max: timeMax || undefined, reason });
        toast(t('settings.audited'));
        setPullOpen(false);
      }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.time_min')}</span>
          <input className="input w-full" type="datetime-local" value={timeMin} onChange={(e) => setTimeMin(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.time_max')}</span>
          <input className="input w-full" type="datetime-local" value={timeMax} onChange={(e) => setTimeMax(e.target.value)} />
        </label>
      </FormDialog>
      <h4 className="mt-4 font-semibold">{t('extint.freebusy')}</h4>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.time_min')}</span>
          <input className="input w-full" type="datetime-local" value={fbMin} onChange={(e) => setFbMin(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.time_max')}</span>
          <input className="input w-full" type="datetime-local" value={fbMax} onChange={(e) => setFbMax(e.target.value)} />
        </label>
        <div className="flex items-end">
          <button className="btn btn-secondary" disabled={!fbMin || !fbMax} onClick={() => setFbGo(true)}>{t('extint.check')}</button>
        </div>
      </div>
      {fb.data && (
        <ul className="mt-2 divide-y divide-border">
          {fb.data.busy.map((b, i) => (
            <li key={i} className="py-1 text-sm">{JSON.stringify(b)}</li>
          ))}
        </ul>
      )}
      <h4 className="mt-4 font-semibold">{t('extint.events')}</h4>
      {links.data.events.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_messages')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {links.data.events.map((e) => (
            <li key={e.id} className="py-2 text-sm">
              <span className="font-medium">{e.event_type}</span>
              <span className="text-mute"> · {e.direction} · {e.status} · {fmtDateTime(e.received_at, ar ? 'ar' : 'en')}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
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
                <button className="btn btn-sm" onClick={() => void action.mutateAsync({ id: m.id, action: 'cancel', reason: 'Cancel the Zoom meeting.' })}>{t('extint.zoom_cancel')}</button>
              </span>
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

function KindActivity({ kind, ar }: { kind: string; ar: boolean }) {
  if (kind === 'teams') return <TeamsActivity ar={ar} />;
  if (kind === 'google_meet') return <GoogleMeetActivity />;
  if (kind === 'calendar') return <CalendarActivity ar={ar} />;
  if (kind === 'zoom') return <ZoomActivity ar={ar} />;
  if (kind === 'slack') return <SlackActivity ar={ar} />;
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
