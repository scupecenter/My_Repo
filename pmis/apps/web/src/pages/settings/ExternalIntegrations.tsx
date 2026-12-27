import { PlugZap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useErpSyncRun, useErpSyncStatus, useErpSyncTest, useDeleteErpConnection, useExternalIntegrations, useGoogleMeetTest, useM365Copy, useM365CreateFolder, useM365DefaultFolders, useM365DeleteItem, useM365Download, useM365Invite, useM365Items, useM365Libraries, useM365LinkDecision, useM365Links, useM365OAuthCallback, useM365OAuthStart, useM365Permissions, useM365ProcessQueue, useM365Roundtrip, useM365ShareLink, useM365Status, useM365Synchronization, useM365Test, useM365Upload, useSaveExternalIntegration, useSlackChannels, useSlackDispatch, useSlackOauthStart, useSlackTest, useSlackWorkspaces, useSaveSlackWorkspace, useSlackWorkspaceAction, useSlackWorkspaceRotate, useSlackWorkspaceLinkUser, useSlackWorkspacePost, type SlackWorkspace, useSlackMessages, useSlackNotify, useSlackTestConnection, useTeamsDispatch, useTeamsMessages, useTeamsNotify, useTeamsTestConnection, useZoomCreateMeeting, useZoomMeetingAction, useZoomMeetings, useZoomOauthStart, useZoomProcessQueue, useZoomTest, type ExtIntegrationSetting, useTeamsSubscriptions, useGoogleMeetImported, useGoogleMeetOauthStart, useGoogleMeetSync, useJiraLinks, useSaveJiraLink, usePushJiraLink, useJiraSyncNow, useJiraSyncRuns, useJiraTestConnection, useDeleteJiraConnection, useJiraImportTemplate, useImportJiraLinks, useJiraWebhookRegistrations, useCreateJiraWebhookRegistration, useDeleteJiraWebhookRegistration, type JiraImportResult, useScheduleLinks, useSaveScheduleLink, useScheduleTestConnection, useImportSchedule, useExportSchedule, useImportScheduleFile, useSyncSchedule, useDeleteScheduleLink, useDeleteSchedule } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { IntegrationFramework } from './IntegrationFramework';
import { Select } from '@/components/ui/Select'; // 9991 (own line)
import { UnsavedGuard } from '@/lib/unsavedGuard';

type FieldDef = { key: string; label: string; type: 'text' | 'number' | 'select' | 'multi' | 'bool' | 'boolean' | 'map'; options?: { value: string; label: string }[] };
const NOTIFY_EVENTS = ['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published', 'meeting_created', 'meeting_cancelled', 'meeting_decision', 'minutes_ready', 'recording_ready', 'transcript_ready', 'decision_recorded', 'decision_approved'] as const;
const ENTITY_TYPES = ['task', 'record', 'site', 'contractor', 'invoice', 'document', 'decision', 'meeting'] as const;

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

const m365Fields = (target: FieldDef[]): FieldDef[] => [
  { key: 'tenant_id', label: 'extint.tenant_id', type: 'text' },
  { key: 'client_id', label: 'extint.client_id', type: 'text' },
  { key: 'auth_mode', label: 'extint.auth_mode', type: 'select', options: [{ value: 'client_credentials', label: 'extint.auth_app' }, { value: 'delegated_refresh', label: 'extint.auth_delegated' }] },
  { key: 'cloud', label: 'extint.cloud', type: 'select', options: ['global', 'gcc', 'gcc_high', 'dod', 'china'].map((v) => ({ value: v, label: `extint.cloud_${v}` })) },
  ...target,
  { key: 'drive_id', label: 'extint.drive_id', type: 'text' },
  { key: 'root_folder', label: 'extint.root_folder', type: 'text' },
  { key: 'decision_folder', label: 'extint.decision_folder', type: 'text' },
  { key: 'auto_link_on_decision', label: 'extint.auto_link_on_decision', type: 'bool' },
  { key: 'sharing_scope', label: 'extint.sharing_scope', type: 'select', options: ['anonymous', 'organization', 'users'].map((v) => ({ value: v, label: `extint.scope_${v}` })) },
  { key: 'sharing_type', label: 'extint.sharing_type', type: 'select', options: ['view', 'edit', 'embed'].map((v) => ({ value: v, label: `extint.share_${v}` })) },
  { key: 'max_upload_mb', label: 'extint.max_upload_mb', type: 'number' },
  { key: 'oauth_redirect_uri', label: 'extint.oauth_redirect_uri', type: 'text' },
  { key: 'library_name', label: 'extint.library_name', type: 'text' },
  { key: 'sync_enabled', label: 'extint.sync_enabled', type: 'bool' },
  { key: 'direction', label: 'extint.direction', type: 'select', options: DIRECTION_OPTIONS },
  { key: 'conflict_policy', label: 'extint.conflict_policy', type: 'select', options: CONFLICT_OPTIONS },
  { key: 'sync_interval_minutes', label: 'extint.sync_interval_minutes', type: 'number' },
  { key: 'sync_delete_propagation', label: 'extint.sync_delete_propagation', type: 'bool' },
  { key: 'sync_folder', label: 'extint.sync_folder', type: 'text' },
  { key: 'sync_max_items', label: 'extint.sync_max_items', type: 'number' },
  { key: 'project_folder_template', label: 'extint.project_folder_template', type: 'text' },
  { key: 'record_folder_template', label: 'extint.record_folder_template', type: 'text' },
  { key: 'register_folder_template', label: 'extint.register_folder_template', type: 'text' },
  { key: 'default_subfolders', label: 'extint.default_subfolders', type: 'text' },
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
    { key: 'erp_provider', label: 'extint.erp_provider', type: 'select', options: [{ value: 'sap', label: 'SAP' }, { value: 'oracle', label: 'Oracle' }, { value: 'dynamics', label: 'Dynamics' }, { value: 'odoo', label: 'Odoo' }, { value: 'generic', label: 'extint.provider_generic' }] },
    ...SYNC_FIELDS,
    { key: 'max_items_per_run', label: 'extint.max_items_per_run', type: 'number' },
    { key: 'read_path', label: 'extint.read_path', type: 'text' },
    { key: 'read_method', label: 'extint.read_method', type: 'select', options: [{ value: 'GET', label: 'extint.method_get' }, { value: 'POST', label: 'extint.method_post' }] },
    { key: 'read_limit_param', label: 'extint.read_limit_param', type: 'text' },
    { key: 'auth_type', label: 'extint.auth_type', type: 'select', options: [{ value: 'bearer', label: 'extint.auth_bearer' }, { value: 'api_key', label: 'extint.auth_api_key' }, { value: 'basic', label: 'extint.auth_basic' }, { value: 'none', label: 'extint.auth_none' }] },
    { key: 'auth_header', label: 'extint.auth_header', type: 'text' },
    { key: 'auth_prefix', label: 'extint.auth_prefix', type: 'text' },
    { key: 'items_path', label: 'extint.items_path', type: 'text' },
    { key: 'field_item_code', label: 'extint.field_item_code', type: 'text' },
    { key: 'field_name', label: 'extint.field_name', type: 'text' },
    { key: 'field_unit', label: 'extint.field_unit', type: 'text' },
    { key: 'field_quantity_on_hand', label: 'extint.field_quantity_on_hand', type: 'text' },
    { key: 'field_erp_updated_at', label: 'extint.field_erp_updated_at', type: 'text' },
    { key: 'sync_mode', label: 'extint.sync_mode', type: 'select', options: [{ value: 'full', label: 'extint.sync_mode_full' }, { value: 'delta', label: 'extint.sync_mode_delta' }] },
    { key: 'sap_client', label: 'extint.sap_client', type: 'text' },
    { key: 'sap_language', label: 'extint.sap_language', type: 'text' },
    { key: 'sap_odata_version', label: 'extint.sap_odata_version', type: 'select', options: [{ value: 'v2', label: 'OData v2' }, { value: 'v4', label: 'OData v4' }] },
    { key: 'sap_service_path', label: 'extint.sap_service_path', type: 'text' },
    { key: 'sap_entity_set', label: 'extint.sap_entity_set', type: 'text' },
    { key: 'oracle_api_version', label: 'extint.oracle_api_version', type: 'text' },
    { key: 'oracle_organization_code', label: 'extint.oracle_organization_code', type: 'text' },
    { key: 'oracle_resource', label: 'extint.oracle_resource', type: 'text' },
  ],
  jira: [
    { key: 'base_url', label: 'extint.base_url', type: 'text' },
    { key: 'project_key', label: 'extint.project_key', type: 'text' },
    { key: 'system_name', label: 'extint.system_name', type: 'text' },
    ...SYNC_FIELDS,
    { key: 'issue_type_map', label: 'extint.issue_type_map', type: 'map', options: ENTITY_TYPES.map((e) => ({ value: e, label: `extint.ent_${e}` })) },
    { key: 'status_map', label: 'extint.status_map', type: 'map' },
    { key: 'auth_email', label: 'extint.jira_auth_email', type: 'text' },
    { key: 'webhook_enabled', label: 'extint.jira_webhook_enabled', type: 'bool' },
    { key: 'webhook_url', label: 'extint.jira_webhook_url', type: 'text' },
    { key: 'webhook_events', label: 'extint.jira_webhook_events', type: 'multi', options: ['jira:issue_created', 'jira:issue_updated', 'jira:issue_deleted', 'comment_created', 'comment_updated', 'comment_deleted', 'issuelink_created', 'issuelink_deleted', 'worklog_created', 'worklog_updated', 'worklog_deleted'].map((v) => ({ value: v, label: v })) },
    { key: 'webhook_jql', label: 'extint.jira_webhook_jql', type: 'text' },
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
    { key: 'sync_attendance', label: 'extint.sync_attendance', type: 'bool' },
    { key: 'import_window_days', label: 'extint.import_window_days', type: 'number' },
    { key: 'secret_expires_at', label: 'extint.secret_expires_at', type: 'text' },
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
    { key: 'webhook_notification_url', label: 'extint.webhook_notification_url', type: 'text' },
    { key: 'secret_expires_at', label: 'extint.secret_expires_at', type: 'text' },
    { key: 'deployment_mode', label: 'extint.deployment_mode', type: 'select', options: [{ value: 'cloud', label: 'intfw.deployment_cloud' }] },
    { key: 'lobby_bypass', label: 'extint.lobby_bypass', type: 'select', options: ['organizer', 'organization', 'organizationAndFederated', 'everyone', 'invited'].map((v) => ({ value: v, label: `extint.lobby_${v}` })) },
  ],
  sharepoint: m365Fields([
    { key: 'site_hostname', label: 'extint.site_hostname', type: 'text' },
    { key: 'site_path', label: 'extint.site_path', type: 'text' },
  ]),
  onedrive: m365Fields([
    { key: 'user_principal_name', label: 'extint.user_principal_name', type: 'text' },
  ]),
  schedule: [
    { key: 'schedule_provider', label: 'extint.schedule_provider', type: 'select', options: [{ value: 'ms_project', label: 'extint.provider_ms_project' }, { value: 'p6', label: 'extint.provider_p6' }] },
    { key: 'project_key', label: 'extint.project_key', type: 'text' },
    { key: 'base_url', label: 'extint.base_url', type: 'text' },
    { key: 'file_format', label: 'extint.file_format', type: 'select', options: [{ value: 'mpp', label: 'MPP' }, { value: 'xml', label: 'XML' }, { value: 'xer', label: 'XER' }] },
    { key: 'direction', label: 'extint.direction', type: 'select', options: DIRECTION_OPTIONS },
    { key: 'conflict_policy', label: 'extint.conflict_policy', type: 'select', options: CONFLICT_OPTIONS },
    { key: 'sync_interval_minutes', label: 'extint.sync_interval_minutes', type: 'number' },
    { key: 'page_size', label: 'extint.page_size', type: 'number' },
    { key: 'webhook_enabled', label: 'extint.webhook_enabled', type: 'bool' },
    { key: 'webhook_callback_url', label: 'extint.webhook_callback_url', type: 'text' },
    { key: 'delete_propagation', label: 'extint.delete_propagation', type: 'bool' },
    { key: 'evm_in_export', label: 'extint.evm_in_export', type: 'bool' },
    { key: 'mpp_template_base64', label: 'extint.mpp_template', type: 'text' },
  ],
  // __MORE_KIND_FIELDS__
  slack: [
    { key: 'channel', label: 'extint.channel', type: 'text' },
    { key: 'workspace_name', label: 'extint.workspace_name', type: 'text' },
    { key: 'notify_on', label: 'extint.notify_on', type: 'multi', options: NOTIFY_EVENTS.map((e) => ({ value: e, label: `extint.ev_${e}` })) },
    { key: 'message_format', label: 'extint.message_format', type: 'select', options: [{ value: 'card', label: 'extint.format_card' }, { value: 'text', label: 'extint.format_text' }] },
    { key: 'base_url', label: 'extint.base_url', type: 'text' },
    { key: 'oauth_client_id', label: 'extint.oauth_client_id', type: 'text' },
    { key: 'oauth_redirect_uri', label: 'extint.oauth_redirect_uri', type: 'text' },
    { key: 'oauth_scopes', label: 'extint.oauth_scopes', type: 'text' },
    { key: 'bot_user_id', label: 'extint.slack_bot_user_id', type: 'text' },
    { key: 'events_enabled', label: 'extint.slack_events_enabled', type: 'bool' },
    { key: 'actions_enabled', label: 'extint.slack_actions_enabled', type: 'bool' },
    { key: 'thread_replies_enabled', label: 'extint.slack_thread_replies_enabled', type: 'bool' },
    { key: 'thread_reply_text', label: 'extint.slack_thread_reply_text', type: 'text' },
    { key: 'commands_enabled', label: 'extint.slack_commands_enabled', type: 'bool' },
    { key: 'command_name', label: 'extint.slack_command_name', type: 'text' },
  ],
  // __MORE_KIND_FIELDS__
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
    { key: 'secret_expires_at', label: 'extint.secret_expires_at', type: 'text' },
  ],
};

// Kinds whose sealed secret is a JSON envelope entered part by part: one password field per
// credential, only the filled parts are sent, and the server merges them over the stored
// envelope so a partial rotation never drops the other credentials. Values are never shown.
const SECRET_PARTS: Record<string, string[]> = {
  jira: ['api_token', 'webhook_secret'],
  teams: ['webhook_url', 'security_token', 'client_secret'],
  slack: ['webhook_url', 'bot_token', 'signing_secret', 'client_secret'],
  zoom: ['client_secret', 'webhook_secret_token'],
  google_meet: ['client_secret', 'refresh_token'],
  schedule: ['api_token', 'webhook_secret'],
};

/** Empty fields are omitted, never sent: the server config schema rejects '' for URL/enum/pattern keys. */
export function pruneConfig(config: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(config).filter(([, v]) => v !== '' && v !== undefined && v !== null));
}

/** A record editor (migration 9625): local value to provider value, one row per mapping. */
function MapEditor({ value, keys, onChange }: { value: Record<string, string>; keys?: string[]; onChange: (v: Record<string, string>) => void }) {
  const { t } = useTranslation();
  const [newKey, setNewKey] = useState(keys?.[0] ?? '');
  const [newValue, setNewValue] = useState('');
  const entries = Object.entries(value);
  const unused = (keys ?? []).filter((k) => !(k in value));
  return (
    <div className="space-y-1">
      {entries.map(([k, v]) => (
        <div key={k} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-medium">{keys ? t(`extint.ent_${k}`) : k}</span>
          <input className="input min-w-0 flex-1" value={v} onChange={(e) => onChange({ ...value, [k]: e.target.value })} aria-label={t('extint.map_value')} />
          <button type="button" className="btn btn-secondary" onClick={() => { const next = { ...value }; delete next[k]; onChange(next); }}>{t('extint.map_remove')}</button>
        </div>
      ))}
      <div className="flex items-center gap-2">
        {keys ? (
          <Select className="input min-w-0 flex-1" value={newKey} onChange={(e) => setNewKey(e.target.value)} aria-label={t('extint.map_key')}>
            {unused.map((k) => <option key={k} value={k}>{t(`extint.ent_${k}`)}</option>)}
          </Select>
        ) : (
          <input className="input min-w-0 flex-1" value={newKey} onChange={(e) => setNewKey(e.target.value)} placeholder={t('extint.map_key')} aria-label={t('extint.map_key')} />
        )}
        <input className="input min-w-0 flex-1" value={newValue} onChange={(e) => setNewValue(e.target.value)} placeholder={t('extint.map_value')} aria-label={t('extint.map_value')} />
        <button type="button" className="btn btn-secondary" disabled={!newKey.trim() || !newValue.trim()} onClick={() => { onChange({ ...value, [newKey.trim()]: newValue.trim() }); setNewValue(''); }}>{t('extint.map_add')}</button>
      </div>
    </div>
  );
}

/** The one entity-type select shared by the Jira link form and the Teams notify form. */
function EntitySelect({ entity, onChange }: { entity: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">{t('extint.entity')}</span>
      <Select className="input w-full" value={entity} onChange={(e) => onChange(e.target.value)}>
        {ENTITY_TYPES.map((e) => <option key={e} value={e}>{t(`extint.ent_${e}`)}</option>)}
      </Select>
    </label>
  );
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
  const jiraTest = useJiraTestConnection();
  const jiraDelete = useDeleteJiraConnection();
  const [testOpen, setTestOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testProof, setTestProof] = useState<{ snapshot: string; expiresAt: number } | null>(null);
  const fields = KIND_FIELDS[item.kind] ?? [];
  const partKeys = SECRET_PARTS[item.kind] ?? [];
  const partsSecret = partKeys.some((k) => secretParts[k])
    ? JSON.stringify(Object.fromEntries(partKeys.filter((k) => secretParts[k]).map((k) => [k, secretParts[k]])))
    : secret;
  const dirty = enabled !== item.enabled || JSON.stringify(config) !== JSON.stringify(item.config) || partsSecret !== '' || clearSecret;
  // Jira activation gate (the server enforces it too): enabling, or changing the base URL,
  // project key or secret while on, needs a successful test of exactly this draft, still fresh.
  // Any change to those fields makes the snapshot differ and invalidates the proof at once.
  const jiraSnapshot = JSON.stringify([config.base_url ?? '', config.project_key ?? '', partsSecret, clearSecret]);
  const jiraConnectionChanged = (config.base_url ?? '') !== (item.config.base_url ?? '')
    || (config.project_key ?? '') !== (item.config.project_key ?? '') || partsSecret !== '' || clearSecret;
  const jiraNeedsTest = item.kind === 'jira' && enabled && (!item.enabled || jiraConnectionChanged);
  // The proof expires on a timer (the server enforces the same expiry), so render stays pure.
  useEffect(() => {
    if (!testProof) return undefined;
    const ms = testProof.expiresAt - Date.now();
    const id = setTimeout(() => setTestProof(null), Math.max(0, ms));
    return () => clearTimeout(id);
  }, [testProof]);
  const jiraTestFresh = testProof !== null && testProof.snapshot === jiraSnapshot;
  const jiraBlocked = jiraNeedsTest && !jiraTestFresh;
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
              <input className="input w-full" type="number" min={1} max={1440} data-testid={`extint-field-${item.kind}-${f.key}`} value={typeof config[f.key] === 'number' ? (config[f.key] as number) : ''} onChange={(e) => setField(f.key, e.target.value === '' ? '' : Number(e.target.value))} />
            )}
            {f.type === 'number' && (
              <input className="input w-full" type="number" value={typeof config[f.key] === 'number' ? (config[f.key] as number) : ''} onChange={(e) => setField(f.key, e.target.value === '' ? undefined : Number(e.target.value))} />
            )}
            {f.type === 'select' && (
              <Select className="input w-full" data-testid={`extint-field-${item.kind}-${f.key}`} value={typeof config[f.key] === 'string' ? (config[f.key] as string) : ''} onChange={(e) => setField(f.key, e.target.value)}>
                <option value="" />
                {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
              </Select>
            )}
            {(f.type === 'bool' || f.type === 'boolean') && (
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
            {f.type === 'map' && (
              <MapEditor value={typeof config[f.key] === 'object' && config[f.key] !== null ? (config[f.key] as Record<string, string>) : {}} keys={f.options ? f.options.map((o) => o.value) : undefined} onChange={(v) => setField(f.key, v)} />
            )}
          </label>
        ))}
        {partKeys.length > 0 ? (
          <>
            {partKeys.map((key) => (
              <label key={key} className="block text-sm">
                <span className="mb-1 block font-medium">{t(`extint.${key}`)}</span>
                <input className="input w-full" type="password" autoComplete="new-password" value={secretParts[key] ?? ''}
                  placeholder={item.has_secret ? t('extint.secret_kept') : t('extint.secret_placeholder')}
                  onChange={(e) => setSecretParts((s) => ({ ...s, [key]: e.target.value }))} />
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
          {item.has_secret && (
            <label className="mt-1 flex items-center gap-1 text-xs text-mute">
              <input type="checkbox" checked={clearSecret} onChange={(e) => setClearSecret(e.target.checked)} />
              {t('extint.clear_secret')}
            </label>
          )}
        </label>
      </div>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {item.kind === 'jira' && (
          <>
            <button className="btn btn-secondary" disabled={jiraTest.isPending} onClick={() => setTestOpen(true)}>{t('extint.test_connection')}</button>
            <button className="btn btn-secondary" disabled={jiraDelete.isPending} onClick={() => setDeleteOpen(true)}>{t('extint.delete_connection')}</button>
          </>
        )}
        {partKeys.length > 0 && item.kind !== 'jira' && (
          <button type="button" className="btn text-sm" data-testid={`extint-${item.kind}-delete`} disabled={save.isPending}
            onClick={() => { if (window.confirm(t(item.kind === 'slack' ? 'extint.delete_confirm_slack' : 'extint.delete_confirm'))) setDeleteOpen(true); }}>{t('extint.delete_config')}</button>
        )}
        <button className="btn btn-primary" disabled={!dirty || save.isPending || jiraBlocked} onClick={() => setReasonOpen(true)}>{t('extint.save')}</button>
      </div>
      {jiraBlocked && <p className="mt-2 text-sm text-mute" role="status">{t('extint.test_required_before_enable')}</p>}
      {testResult && <p className="mt-2 text-sm" role="status">{testResult}</p>}
      {jiraTest.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(jiraTest.error, t)}</p>}
      {jiraDelete.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(jiraDelete.error, t)}</p>}
      <FormDialog open={testOpen && item.kind === 'jira'} onClose={() => setTestOpen(false)} title={t('extint.test_connection')} testid="extint-jira-test" onSubmit={async (reason) => {
        const r = await jiraTest.mutateAsync({ config, secret: partsSecret || undefined, reason });
        setTestProof(r.ok && r.activation_proof_expires_at
          ? { snapshot: jiraSnapshot, expiresAt: Date.parse(r.activation_proof_expires_at) } : null);
        setTestResult(r.ok ? `${t('extint.test_ok')}${r.project_name ? ` · ${r.project_name}` : ''} · ${r.project_key}` : `${t('extint.test_failed')} · ${r.error ?? ''}`);
        setTestOpen(false);
      }} />
      <FormDialog open={deleteOpen && item.kind === 'jira'} onClose={() => setDeleteOpen(false)} title={t('extint.delete_connection')} testid="extint-jira-delete" onSubmit={async (reason) => {
        await jiraDelete.mutateAsync({ reason });
        setEnabled(false);
        setConfig({});
        setSecret('');
        setClearSecret(false);
        setTestResult(null);
        setTestProof(null);
        toast(t('extint.deleted'));
        setDeleteOpen(false);
      }} />
      {save.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(save.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.save')} testid={`extint-save-${item.kind}`} onSubmit={async (reason) => {
        await save.mutateAsync({ kind: item.kind, enabled, config: pruneConfig(config), secret: partsSecret || undefined, clear_secret: clearSecret || undefined, reason });
        toast(t('settings.audited'));
        setSecret(''); setSecretParts({});
        setClearSecret(false);
        setReasonOpen(false);
      }} />
      {partKeys.length > 0 && (
        <FormDialog open={deleteOpen && item.kind !== 'jira'} onClose={() => setDeleteOpen(false)} title={t('extint.delete_config')} testid={`extint-delete-${item.kind}`} onSubmit={async (reason) => {
          // Delete = wipe config and the sealed secret and switch off, in one audited save:
          // the kind returns unconfigured and nothing can send or receive until re-entered.
          await save.mutateAsync({ kind: item.kind, enabled: false, config: {}, clear_secret: true, reason });
          toast(t('settings.audited'));
          setEnabled(false); setConfig({}); setSecret(''); setSecretParts({});
          setClearSecret(false);
          setDeleteOpen(false);
        }} />
      )}
    </div>
  );
}


function JiraActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const links = useJiraLinks();
  const runs = useJiraSyncRuns();
  const saveLink = useSaveJiraLink();
  const push = usePushJiraLink();
  const syncNow = useJiraSyncNow();
  const webhookRegs = useJiraWebhookRegistrations();
  const createWebhookReg = useCreateJiraWebhookRegistration();
  const deleteWebhookReg = useDeleteJiraWebhookRegistration();
  const [webhookRegOpen, setWebhookRegOpen] = useState(false);
  const [deleteWebhookRegId, setDeleteWebhookRegId] = useState<string | null>(null);
  const importTemplate = useJiraImportTemplate();
  const importLinks = useImportJiraLinks();
  const [importFile, setImportFile] = useState<{ template: string; version: number; project_key: string; rows: unknown[] } | null>(null);
  const [importMode, setImportMode] = useState<'preview' | 'apply'>('preview');
  const [importOpen, setImportOpen] = useState(false);
  const [importResult, setImportResult] = useState<JiraImportResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [entity, setEntity] = useState('task');
  const [localId, setLocalId] = useState('');
  const [extId, setExtId] = useState('');
  const [extKey, setExtKey] = useState('');
  const [direction, setDirection] = useState('two_way');
  const [reasonOpen, setReasonOpen] = useState(false);
  const [pushId, setPushId] = useState<string | null>(null);
  const [syncOpen, setSyncOpen] = useState(false);
  if (!links.data || !runs.data) return <QueryFallback queries={[links, runs]} testid="jira-links-loading" />;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-jira">
      <h3 className="font-semibold">{t('extint.kind_jira')}</h3>
      <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setReasonOpen(true); }}>
        <EntitySelect entity={entity} onChange={setEntity} />
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.local_id')}</span>
          <input className="input w-full" value={localId} onChange={(e) => setLocalId(e.target.value)} required />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.external_id')}</span>
          <input className="input w-full" value={extId} onChange={(e) => setExtId(e.target.value)} required />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.external_key')}</span>
          <input className="input w-full" value={extKey} onChange={(e) => setExtKey(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.direction')}</span>
          <Select className="input w-full" value={direction} onChange={(e) => setDirection(e.target.value)}>
            <option value="two_way">{t('extint.dir_two_way')}</option>
            <option value="inbound">{t('extint.dir_inbound')}</option>
            <option value="outbound">{t('extint.dir_outbound')}</option>
          </Select>
        </label>
        <div className="flex items-end justify-end">
          <button className="btn btn-primary" type="submit" disabled={!localId || !extId || saveLink.isPending}>{t('extint.new_link')}</button>
        </div>
      </form>
      {saveLink.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(saveLink.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.new_link')} testid="extint-jira-new-link" onSubmit={async (reason) => {
        await saveLink.mutateAsync({ entity_type: entity, local_id: localId, external_id: extId, external_key: extKey || undefined, direction, reason });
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
              <span><span className="font-medium">{l.external_key || l.external_id}</span><span className="text-mute"> · {l.entity_type} · {l.direction} · {l.status}</span></span>
              <button className="btn btn-secondary" disabled={push.isPending} onClick={() => setPushId(l.id)}>{t('extint.push')}</button>
            </li>
          ))}
        </ul>
      )}
      <FormDialog open={pushId !== null} onClose={() => setPushId(null)} title={t('extint.push')} testid="extint-jira-push" onSubmit={async (reason) => {
        if (pushId) await push.mutateAsync({ id: pushId, reason });
        toast(t('settings.audited'));
        setPushId(null);
      }} />
      {push.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(push.error, t)}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button className="btn btn-secondary" onClick={() => setSyncOpen(true)} disabled={syncNow.isPending}>{t('extint.sync_now')}</button>
        <button className="btn btn-secondary" disabled={importTemplate.isPending} onClick={async () => {
          const tpl = await importTemplate.mutateAsync();
          const url = URL.createObjectURL(new Blob([JSON.stringify(tpl, null, 2)], { type: 'application/json' }));
          const a = document.createElement('a');
          a.href = url;
          a.download = 'jira-import-template.json';
          a.click();
          URL.revokeObjectURL(url);
        }}>{t('extint.import_template')}</button>
        <label className="btn btn-secondary">
          {t('extint.import_file')}
          <input type="file" accept="application/json,.json" className="hidden" onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            try {
              const parsed = JSON.parse(await file.text()) as { template?: unknown; version?: unknown; project_key?: unknown; rows?: unknown };
              if (typeof parsed.template !== 'string' || typeof parsed.version !== 'number' || typeof parsed.project_key !== 'string' || !Array.isArray(parsed.rows)) {
                setImportError(t('extint.import_bad_template'));
                return;
              }
              setImportError(null);
              setImportFile({ template: parsed.template, version: parsed.version, project_key: parsed.project_key, rows: parsed.rows });
              setImportMode('preview');
              setImportOpen(true);
            } catch {
              setImportError(t('extint.import_bad_template'));
            }
          }} />
        </label>
      </div>
      {importError && <p className="mt-2 text-sm text-danger" role="alert">{importError}</p>}
      {importLinks.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(importLinks.error, t)}</p>}
      {importResult && (
        <div className="mt-2 text-sm" role="status">
          <p>{importResult.project_key} · {importResult.mode} · {importResult.status}</p>
          <p>{t('extint.imported')}: {importResult.imported} · {t('ui.preview')}: {importResult.previewed} · {t('registers.duplicate')}: {importResult.duplicates} · {t('tmap.review_status_conflict')}: {importResult.conflicts} · {t('extint.rejected')}: {importResult.rejected}</p>
          {importResult.items.length > 0 && (<ul className="mt-1 list-disc ps-5">{importResult.items.map((x) => <li key={x.row}>{x.row}: {x.external_id} · {x.status}</li>)}</ul>)}
          {importResult.errors.length > 0 && (
            <ul className="mt-1 list-disc ps-5 text-danger">
              {importResult.errors.map((x) => <li key={x.row}>{x.row}: {x.error}</li>)}
            </ul>
          )}
        </div>
      )}
      {importFile && importResult?.mode === 'preview' && (
        <button className="btn btn-primary mt-2" onClick={() => { setImportMode('apply'); setImportOpen(true); }}>{t('extint.import_file')}</button>
      )}
      <FormDialog open={importOpen} onClose={() => setImportOpen(false)} title={importMode === 'preview' ? t('ui.preview') : t('extint.import_file')} testid="extint-jira-import" onSubmit={async (reason) => {
        if (importFile) setImportResult(await importLinks.mutateAsync({ ...importFile, mode: importMode, confirm: importMode === 'apply', reason }));
        toast(t('settings.audited'));
        setImportOpen(false);
      }} />
      <div className="mt-3">
        <h4 className="font-medium">{t('extint.jira_webhook_registrations')}</h4>
        <p className="text-sm text-mute">{t('extint.jira_webhook_hint')}</p>
        <ul className="mt-1 text-sm">
          {((webhookRegs.data?.items ?? []) as Record<string, unknown>[]).map((w, i) => (
            <li key={String(w.id ?? i)}>{String(w.id ?? '')} · {String(w.url ?? '')}{typeof w.id === 'string' && w.id !== '' && (<button className="btn btn-secondary ms-2" disabled={deleteWebhookReg.isPending} onClick={() => setDeleteWebhookRegId(w.id as string)}>{t('extint.jira_webhook_delete')}</button>)}</li>
          ))}
        </ul>
        <button className="btn btn-secondary mt-2" disabled={createWebhookReg.isPending} onClick={() => setWebhookRegOpen(true)}>{t('extint.jira_webhook_register')}</button>
        {createWebhookReg.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(createWebhookReg.error, t)}</p>}
        {deleteWebhookReg.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(deleteWebhookReg.error, t)}</p>}
      </div>
      <FormDialog open={webhookRegOpen} onClose={() => setWebhookRegOpen(false)} title={t('extint.jira_webhook_register')} testid="extint-jira-webhook-register" onSubmit={async (reason) => {
        await createWebhookReg.mutateAsync({ reason });
        toast(t('settings.audited'));
        setWebhookRegOpen(false);
      }} />
      <FormDialog open={deleteWebhookRegId !== null} onClose={() => setDeleteWebhookRegId(null)} title={t('extint.jira_webhook_delete')} testid="extint-jira-webhook-delete" onSubmit={async (reason) => {
        if (deleteWebhookRegId !== null) await deleteWebhookReg.mutateAsync({ id: deleteWebhookRegId, reason });
        toast(t('settings.audited'));
        setDeleteWebhookRegId(null);
      }} />
      {syncNow.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(syncNow.error, t)}</p>}
      <FormDialog open={syncOpen} onClose={() => setSyncOpen(false)} title={t('extint.sync_now')} testid="extint-jira-sync" onSubmit={async (reason) => {
        await syncNow.mutateAsync({ reason });
        toast(t('settings.audited'));
        setSyncOpen(false);
      }} />
      <h4 className="mt-4 font-semibold">{t('extint.sync_runs')}</h4>
      {runs.data.runs.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_runs')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {runs.data.runs.map((r) => (
            <li key={r.id} className="py-2 text-sm">
              <span className="font-medium">{r.trigger} · {r.direction}</span>
              <span className="text-mute"> · {r.status} · {fmtDateTime(r.started_at, ar ? 'ar' : 'en')}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type NotifyFormState = {
  event: string; setEvent: (v: string) => void;
  entity: string; setEntity: (v: string) => void;
  localId: string; setLocalId: (v: string) => void;
  title: string; setTitle: (v: string) => void;
  text: string; setText: (v: string) => void;
};

function EventEntityFields({ event, setEvent, entity, setEntity, localId, setLocalId }: Pick<NotifyFormState, 'event' | 'setEvent' | 'entity' | 'setEntity' | 'localId' | 'setLocalId'>) {
  const { t } = useTranslation();
  return (
    <>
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
    </>
  );
}

function TitleTextFields({ title, setTitle, text, setText, textLabel, pending }: Pick<NotifyFormState, 'title' | 'setTitle' | 'text' | 'setText'> & { textLabel: string; pending: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <label className="block text-sm">
        <span className="mb-1 block font-medium">{t('extint.event_title')}</span>
        <input className="input w-full" value={title} onChange={(e) => setTitle(e.target.value)} required />
      </label>
      <label className="block text-sm sm:col-span-2">
        <span className="mb-1 block font-medium">{t(textLabel)}</span>
        <input className="input w-full" value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="sm:col-span-2 flex justify-end">
        <button className="btn btn-primary" type="submit" disabled={!title || pending}>{t('extint.send')}</button>
      </div>
    </>
  );
}

type ActivityMessage = { id: string; title: string; direction: string; event_type: string; status: string; created_at: string };

function MessageList({ items, ar }: { items: ActivityMessage[]; ar: boolean }) {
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
  const subscriptions = useTeamsSubscriptions();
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
        <EventEntityFields event={event} setEvent={setEvent} entity={entity} setEntity={setEntity} localId={localId} setLocalId={setLocalId} />
        <TitleTextFields title={title} setTitle={setTitle} text={text} setText={setText} textLabel="extint.message_format" pending={notify.isPending} />
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.event')}</span>
          <Select className="input w-full" value={event} onChange={(e) => setEvent(e.target.value)}>
            {NOTIFY_EVENTS.map((e) => <option key={e} value={e}>{t(`extint.ev_${e}`)}</option>)}
          </Select>
        </label>
        <EntitySelect entity={entity} onChange={setEntity} />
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
        <button type="button" className="btn text-sm" data-testid="extint-teams-subscriptions" disabled={subscriptions.isPending}
          onClick={() => subscriptions.mutate({ reason: 'Register/renew Teams webhook subscriptions from settings.' }, {
            onSuccess: (r) => toast(r.subscriptions.map((x) => `${x.event}=${x.ok ? 'ok' : x.detail ?? 'failed'}`).join(' · ')),
            onError: (e) => toast(errText(e, t)),
          })}>{t('extint.teams_subscriptions')}</button>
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

function M365Activity({ kind, ar, item }: { kind: string; ar: boolean; item?: ExtIntegrationSetting }) {
  const { t } = useTranslation();
  const toast = useToast();
  const status = useM365Status(kind);
  const test = useM365Test(kind);
  const enabled = status.data?.enabled === true;
  const items = useM365Items(kind, enabled);
  const links = useM365Links(kind);
  const createFolder = useM365CreateFolder(kind);
  const upload = useM365Upload(kind);
  const shareLink = useM365ShareLink(kind);
  const linkDecision = useM365LinkDecision(kind);
  const processQueue = useM365ProcessQueue(kind);
  const download = useM365Download(kind);
  const copyItem = useM365Copy(kind);
  const deleteItem = useM365DeleteItem(kind);
  const permissions = useM365Permissions(kind);
  const invite = useM365Invite(kind);
  const oauthStart = useM365OAuthStart(kind);
  const oauthCallback = useM365OAuthCallback(kind);
  const libraries = useM365Libraries(kind, enabled);
  const defaultFolders = useM365DefaultFolders(kind);
  const synchronization = useM365Synchronization(kind);
  const roundtrip = useM365Roundtrip(kind);
  const saveIntegration = useSaveExternalIntegration();
  const [syncResult, setSyncResult] = useState('');
  const [roundtripResult, setRoundtripResult] = useState('');
  const [folderEntity, setFolderEntity] = useState('project');
  const [folderLocalId, setFolderLocalId] = useState('');
  const [folderName2, setFolderName2] = useState('');
  const [folderRegister, setFolderRegister] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [permCount, setPermCount] = useState<number | null>(null);
  const [folderName, setFolderName] = useState('');
  const [decisionId, setDecisionId] = useState('');
  const [sharedUrl, setSharedUrl] = useState('');
  const [pending, setPending] = useState<{ run: (reason: string) => Promise<void> } | null>(null);
  const ask = (run: (reason: string) => Promise<void>) => setPending({ run });
  return (
    <div className="rounded border border-border p-3" data-testid={`extint-activity-${kind}`}>
      <h3 className="font-semibold">{t(`extint.kind_${kind}`)}</h3>
      <p className="text-sm text-mute">
        {enabled ? t('extint.on') : t('extint.off')}
        {status.data?.last_test ? ` · ${t('extint.last_test')}: ${status.data.last_test.ok ? t('extint.test_ok') : t('extint.test_failed')} · ${fmtDateTime(status.data.last_test.tested_at, ar ? 'ar' : 'en')}` : ''}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className="btn" disabled={!enabled || test.isPending} onClick={() => ask(async (reason) => { await test.mutateAsync({ reason }); toast(t('extint.test_ok')); })}>{t('extint.test_connection')}</button>
        <button className="btn" disabled={!enabled || processQueue.isPending} onClick={() => ask(async (reason) => { const r = await processQueue.mutateAsync({ reason }); toast(`${r.done}/${r.queued}`); })}>{t('extint.process_queue')}</button>
        <button className="btn" disabled={oauthStart.isPending} onClick={() => ask(async (reason) => { const r = await oauthStart.mutateAsync({ reason }); window.open(r.authorize_url, '_blank', 'noopener'); })}>{t('extint.connect_oauth')}</button>
        <button className="btn" data-testid={`extint-${kind}-synchronization`} disabled={!enabled || synchronization.isPending} onClick={() => ask(async (reason) => { const r = await synchronization.mutateAsync({ dry_run: false, reason }); setSyncResult(`${t('extint.sync_result')}: ${r.applied}/${r.scanned} · ${t('extint.sync_conflicts')}: ${r.conflicts.length} · ${t('extint.sync_missing')}: ${r.missing.length}`); toast(t('settings.audited')); })}>{t('extint.synchronization')}</button>
        <button className="btn" data-testid={`extint-${kind}-synchronization-dry`} disabled={!enabled || synchronization.isPending} onClick={() => ask(async (reason) => { const r = await synchronization.mutateAsync({ dry_run: true, reason }); setSyncResult(`${t('extint.sync_dry_result')}: ${r.scanned} · ${JSON.stringify(r.counts)}`); })}>{t('extint.synchronization_dry')}</button>
        <button className="btn" data-testid={`extint-${kind}-roundtrip`} disabled={!enabled || roundtrip.isPending} onClick={() => ask(async (reason) => { const r = await roundtrip.mutateAsync({ keep_file: false, reason }); setRoundtripResult(`${t('extint.roundtrip_ok')}: ${r.downloaded_bytes}/${r.size} · ${r.sha256.slice(0, 12)}`); toast(t('extint.roundtrip_ok')); })}>{t('extint.roundtrip')}</button>
        <button className="btn" disabled={oauthCallback.isPending} onClick={() => {
          const params = new URLSearchParams(window.location.search);
          const code = params.get('code') ?? '';
          const state = params.get('state') ?? '';
          if (!code || !state) { toast(t('extint.oauth_no_code')); return; }
          ask(async (reason) => { await oauthCallback.mutateAsync({ code, state, reason }); toast(t('extint.connected')); });
        }}>{t('extint.finish_oauth')}</button>
      </div>
      {test.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(test.error, t)}</p>}
      {syncResult && <p className="mt-2 text-sm" role="status" data-testid={`extint-${kind}-sync-result`}>{syncResult}</p>}
      {synchronization.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(synchronization.error, t)}</p>}
      {roundtripResult && <p className="mt-2 text-sm" role="status" data-testid={`extint-${kind}-roundtrip-result`}>{roundtripResult}</p>}
      {roundtrip.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(roundtrip.error, t)}</p>}
      <h4 className="mt-4 font-semibold">{t('extint.libraries')}</h4>
      {!enabled || !libraries.data || libraries.data.items.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_libraries')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {libraries.data.items.map((library) => (
            <li key={library.id} className="flex items-center justify-between gap-2 py-2 text-sm">
              <span>
                <span className="font-medium">{library.name}</span>
                <span className="text-mute"> · {library.drive_type ?? ''}{library.selected ? ` · ${t('extint.library_selected')}` : ''}</span>
              </span>
              <span className="flex gap-2">
                {library.web_url && <a className="btn" href={library.web_url} target="_blank" rel="noreferrer">{t('extint.open')}</a>}
                <button className="btn" disabled={!item || library.selected || saveIntegration.isPending} onClick={() => ask(async (reason) => {
                  if (!item) return;
                  await saveIntegration.mutateAsync({ kind, enabled: item.enabled, config: pruneConfig({ ...item.config, drive_id: library.id, library_name: library.name }), reason });
                  toast(t('settings.audited'));
                })}>{t('extint.library_use')}</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); ask(async (reason) => { const r = await defaultFolders.mutateAsync({ entity_type: folderEntity, local_id: folderLocalId, name: folderName2 || undefined, register: folderRegister || undefined, reason }); setSyncResult(`${t('extint.default_folder_ready')}: ${r.path}`); toast(t('settings.audited')); }); }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.entity')}</span>
          <select className="input w-full" value={folderEntity} onChange={(e) => setFolderEntity(e.target.value)}>
            {['project', 'record', 'register', 'decision', 'document', 'task', 'site', 'contractor', 'invoice'].map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.local_id')}</span>
          <input className="input w-full" value={folderLocalId} onChange={(e) => setFolderLocalId(e.target.value)} required />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.folder_entity_name')}</span>
          <input className="input w-full" value={folderName2} onChange={(e) => setFolderName2(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.folder_register')}</span>
          <input className="input w-full" value={folderRegister} onChange={(e) => setFolderRegister(e.target.value)} />
        </label>
        <div className="flex items-end"><button className="btn" type="submit" disabled={!enabled || !folderLocalId || defaultFolders.isPending}>{t('extint.default_folder')}</button></div>
      </form>
      {defaultFolders.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(defaultFolders.error, t)}</p>}
      <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); ask(async (reason) => { await createFolder.mutateAsync({ name: folderName, reason }); setFolderName(''); toast(t('settings.audited')); }); }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.folder_name')}</span>
          <input className="input w-full" value={folderName} onChange={(e) => setFolderName(e.target.value)} required />
        </label>
        <div className="flex items-end"><button className="btn" type="submit" disabled={!enabled || !folderName || createFolder.isPending}>{t('extint.create_folder')}</button></div>
      </form>
      <label className="mt-3 block text-sm">
        <span className="mb-1 block font-medium">{t('extint.upload_file')}</span>
        <input className="input w-full" type="file" disabled={!enabled || upload.isPending} onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          ask(async (reason) => {
            const buf = new Uint8Array(await file.arrayBuffer());
            let binary = '';
            buf.forEach((byte) => { binary += String.fromCharCode(byte); });
            await upload.mutateAsync({ name: file.name, content_base64: btoa(binary), content_type: file.type || undefined, reason });
            toast(t('settings.audited'));
          });
        }} />
      </label>
      {upload.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(upload.error, t)}</p>}
      <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); ask(async (reason) => { await linkDecision.mutateAsync({ decision_id: decisionId, reason }); setDecisionId(''); toast(t('settings.audited')); }); }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.decision_id')}</span>
          <input className="input w-full" value={decisionId} onChange={(e) => setDecisionId(e.target.value)} required />
        </label>
        <div className="flex items-end"><button className="btn" type="submit" disabled={!enabled || !decisionId || linkDecision.isPending}>{t('extint.link_decision')}</button></div>
      </form>
      {linkDecision.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(linkDecision.error, t)}</p>}
      <h4 className="mt-4 font-semibold">{t('extint.files')}</h4>
      {!enabled || !items.data || items.data.items.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_files')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {items.data.items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-2 py-2 text-sm">
              <span>
                <span className="font-medium">{item.name}</span>
                <span className="text-mute"> · {item.is_folder ? t('extint.folder') : t('extint.file')}{item.modified_at ? ` · ${fmtDateTime(item.modified_at, ar ? 'ar' : 'en')}` : ''}</span>
              </span>
              <span className="flex gap-2">
                {item.web_url && <a className="btn" href={item.web_url} target="_blank" rel="noreferrer">{t('extint.open')}</a>}
                <button className="btn" disabled={shareLink.isPending} onClick={() => ask(async (reason) => { const r = await shareLink.mutateAsync({ item_id: item.id, reason }); setSharedUrl(r.link.webUrl ?? ''); })}>{t('extint.share')}</button>
                {!item.is_folder && <button className="btn" disabled={download.isPending} onClick={async () => { const r = await download.mutateAsync({ item_id: item.id }); window.open(r.download_url, '_blank', 'noopener'); }}>{t('extint.download')}</button>}
                <button className="btn" disabled={copyItem.isPending} onClick={() => ask(async (reason) => { await copyItem.mutateAsync({ item_id: item.id, reason }); toast(t('settings.audited')); })}>{t('extint.copy')}</button>
                <button className="btn" disabled={permissions.isPending} onClick={async () => { const r = await permissions.mutateAsync({ item_id: item.id }); setPermCount(r.items.length); }}>{t('extint.permissions')}</button>
                <button className="btn" disabled={!inviteEmail || invite.isPending} onClick={() => ask(async (reason) => { await invite.mutateAsync({ item_id: item.id, email: inviteEmail, reason }); toast(t('settings.audited')); })}>{t('extint.invite')}</button>
                <button className="btn" disabled={deleteItem.isPending} onClick={() => ask(async (reason) => { await deleteItem.mutateAsync({ item_id: item.id, reason }); toast(t('settings.audited')); })}>{t('extint.delete_item')}</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {sharedUrl && <p className="mt-2 break-all text-sm">{sharedUrl}</p>}
      <label className="mt-3 block text-sm">
        <span className="mb-1 block font-medium">{t('extint.invite_email')}</span>
        <input className="input w-full" type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
      </label>
      {permCount !== null && <p className="mt-2 text-sm">{t('extint.permissions')}: {permCount}</p>}
      <h4 className="mt-4 font-semibold">{t('extint.links')}</h4>
      {!links.data || links.data.items.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_links')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {links.data.items.map((link) => (
            <li key={link.id} className="py-2 text-sm">
              <span className="font-medium">{link.name}</span>
              <span className="text-mute"> · {link.entity_type} · {link.local_id} · {fmtDateTime(link.created_at, ar ? 'ar' : 'en')}</span>
            </li>
          ))}
        </ul>
      )}
      <FormDialog open={pending !== null} onClose={() => setPending(null)} title={t(`extint.kind_${kind}`)} testid={`extint-m365-${kind}`} onSubmit={async (reason) => {
        await pending?.run(reason);
        setPending(null);
      }} />
    </div>
  );
}

function SlackWorkspaces() {
  const { t } = useTranslation();
  const toast = useToast();
  const list = useSlackWorkspaces();
  const save = useSaveSlackWorkspace();
  const act = useSlackWorkspaceAction();
  const rotate = useSlackWorkspaceRotate();
  const link = useSlackWorkspaceLinkUser();
  const post = useSlackWorkspacePost();
  const emptyForm = { team_id: '', team_name: '', bot_token: '', signing_secret: '', default_register_key: 'issues', title_column: '', body_column: '', enabled: false };
  const [form, setForm] = useState(emptyForm);
  const [baseline, setBaseline] = useState(() => JSON.stringify(emptyForm));
  const [editing, setEditing] = useState<SlackWorkspace | null>(null);
  const [reasonOpen, setReasonOpen] = useState<null | { kind: 'save' | 'removal' | 'revocation' | 'rotation'; ws?: SlackWorkspace }>(null);
  const [linkForm, setLinkForm] = useState({ slack_user_id: '', user_id: '' });
  const [postForm, setPostForm] = useState({ channel: '', text: '' });
  const set = (k: string, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));
  if (!list.data) return <QueryFallback queries={[list]} testid="slack-workspaces-loading" />;
  const startEdit = (ws: SlackWorkspace) => {
    const next = { team_id: ws.team_id, team_name: ws.team_name, bot_token: '', signing_secret: '',
      default_register_key: ws.default_register_key, title_column: ws.title_column ?? '', body_column: ws.body_column ?? '', enabled: ws.enabled };
    setEditing(ws);
    setForm(next);
    setBaseline(JSON.stringify(next));
  };
  // Decision 11: the workspace form and the link/post drafts are inline (only the reason is a dialog),
  // so leaving with typed input asks first; each action still saves through its own button/dialog.
  // Dirty is measured against the loaded/saved baseline, so opening an existing workspace or saving
  // it does not leave the guard armed.
  const dirty = JSON.stringify(form) !== baseline
    || !!(linkForm.slack_user_id || linkForm.user_id || postForm.channel || postForm.text);
  return (
    <div className="mt-3 rounded border border-border p-3" data-testid="extint-slack-workspaces">
      <UnsavedGuard scope="settings" dirty={dirty} label={t('extint.slack_workspaces')} />
      <h4 className="font-semibold">{t('extint.slack_workspaces')}</h4>
      <p className="text-sm text-mute">{t('extint.slack_workspaces_note')}</p>
      <ul className="mt-2 grid gap-2">
        {list.data.items.map((ws) => (
          <li key={ws.id} className="rounded border border-border p-2 text-sm" data-testid={`slack-ws-${ws.team_id}`}>
            <span className="font-medium">{ws.team_name || ws.team_id}</span> ({ws.team_id}) · {ws.enabled ? t('extint.on') : t('extint.off')}
            {' '}· {t('extint.slack_register')}: {ws.default_register_key}
            {' '}· {ws.has_bot_token ? `${t('extint.slack_bot_token_set')} …${ws.token_hint}` : t('extint.slack_bot_token_missing')}
            {' '}· {ws.token_verified_at ? t('extint.slack_token_verified') : t('extint.slack_token_unverified')}
            <span className="mt-1 flex flex-wrap gap-1">
              <button className="btn text-sm" type="button" onClick={() => startEdit(ws)}>{t('extint.slack_edit_workspace')}</button>
              <button className="btn text-sm" type="button" disabled={act.isPending} onClick={async () => { await act.mutateAsync({ id: ws.id, action: 'verification' }); toast(t('settings.audited')); }}>{t('extint.slack_verify_token')}</button>
              <button className="btn text-sm" type="button" onClick={() => setReasonOpen({ kind: 'rotation', ws })}>{t('extint.slack_rotate_token')}</button>
              <button className="btn text-sm" type="button" onClick={() => setReasonOpen({ kind: 'revocation', ws })}>{t('extint.slack_revoke_token')}</button>
              <button className="btn text-sm" type="button" onClick={() => setReasonOpen({ kind: 'removal', ws })}>{t('extint.delete_config')}</button>
            </span>
            <span className="mt-2 grid gap-1 sm:grid-cols-3">
              <input className="input" placeholder={t('extint.slack_user_id')} value={linkForm.slack_user_id} onChange={(e) => setLinkForm({ ...linkForm, slack_user_id: e.target.value })} />
              <input className="input" placeholder={t('extint.slack_system_user_id')} value={linkForm.user_id} onChange={(e) => setLinkForm({ ...linkForm, user_id: e.target.value })} />
              <button className="btn text-sm" type="button" disabled={link.isPending || !linkForm.slack_user_id || !linkForm.user_id}
                onClick={async () => { await link.mutateAsync({ id: ws.id, ...linkForm }); setLinkForm({ slack_user_id: '', user_id: '' }); toast(t('settings.audited')); }}>{t('extint.slack_link_user')}</button>
              <input className="input" placeholder={t('extint.channel')} value={postForm.channel} onChange={(e) => setPostForm({ ...postForm, channel: e.target.value })} />
              <input className="input" placeholder={t('extint.message_text')} value={postForm.text} onChange={(e) => setPostForm({ ...postForm, text: e.target.value })} />
              <button className="btn text-sm" type="button" disabled={post.isPending || !postForm.channel || !postForm.text}
                onClick={async () => { await post.mutateAsync({ teamId: ws.team_id, ...postForm }); setPostForm({ channel: '', text: '' }); toast(t('settings.audited')); }}>{t('extint.slack_post_message')}</button>
            </span>
          </li>
        ))}
      </ul>
      <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setReasonOpen({ kind: 'save' }); }}>
        <label className="block text-sm"><span className="mb-1 block font-medium">{t('extint.slack_team_id')}</span>
          <input className="input w-full" required value={form.team_id} onChange={(e) => set('team_id', e.target.value)} /></label>
        <label className="block text-sm"><span className="mb-1 block font-medium">{t('extint.workspace_name')}</span>
          <input className="input w-full" value={form.team_name} onChange={(e) => set('team_name', e.target.value)} /></label>
        <label className="block text-sm"><span className="mb-1 block font-medium">{t('extint.slack_bot_token')}</span>
          <input className="input w-full" type="password" autoComplete="off" value={form.bot_token} onChange={(e) => set('bot_token', e.target.value)} /></label>
        <label className="block text-sm"><span className="mb-1 block font-medium">{t('extint.slack_signing_secret')}</span>
          <input className="input w-full" type="password" autoComplete="off" value={form.signing_secret} onChange={(e) => set('signing_secret', e.target.value)} /></label>
        <label className="block text-sm"><span className="mb-1 block font-medium">{t('extint.slack_register')}</span>
          <input className="input w-full" value={form.default_register_key} onChange={(e) => set('default_register_key', e.target.value)} /></label>
        <label className="block text-sm"><span className="mb-1 block font-medium">{t('extint.slack_title_column')}</span>
          <input className="input w-full" value={form.title_column} onChange={(e) => set('title_column', e.target.value)} /></label>
        <label className="block text-sm"><span className="mb-1 block font-medium">{t('extint.slack_body_column')}</span>
          <input className="input w-full" value={form.body_column} onChange={(e) => set('body_column', e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} /> {t('extint.enabled')}
        </label>
        <button className="btn" type="submit" data-testid="extint-slack-ws-save">{editing ? t('extint.slack_edit_workspace') : t('extint.slack_add_workspace')}</button>
        {editing && <button className="btn" type="button" onClick={() => { setEditing(null); setForm(emptyForm); setBaseline(JSON.stringify(emptyForm)); }}>{t('extint.slack_new_workspace')}</button>}
      </form>
      {(save.isError || act.isError || rotate.isError || link.isError || post.isError) && (
        <p className="mt-2 text-sm text-danger" role="alert">{errText(save.error ?? act.error ?? rotate.error ?? link.error ?? post.error, t)}</p>
      )}
      <FormDialog open={reasonOpen !== null} onClose={() => setReasonOpen(null)} title={t('extint.slack_workspaces')} testid="extint-slack-ws-action"
        onSubmit={async (reason) => {
          if (!reasonOpen) return;
          if (reasonOpen.kind === 'save') {
            await save.mutateAsync({ id: editing?.id, body: {
              team_id: form.team_id, team_name: form.team_name || undefined,
              bot_token: form.bot_token || undefined, signing_secret: form.signing_secret || undefined,
              default_register_key: form.default_register_key || undefined,
              title_column: form.title_column || null, body_column: form.body_column || null,
              enabled: form.enabled, reason } });
            const saved = { ...form, bot_token: '', signing_secret: '' };
            setForm(saved);
            setBaseline(JSON.stringify(saved));
          } else if (reasonOpen.kind === 'rotation' && reasonOpen.ws) {
            await rotate.mutateAsync({ id: reasonOpen.ws.id, bot_token: form.bot_token || undefined, signing_secret: form.signing_secret || undefined, reason });
            const saved = { ...form, bot_token: '', signing_secret: '' };
            setForm(saved);
            setBaseline(JSON.stringify(saved));
          } else if (reasonOpen.ws && (reasonOpen.kind === 'removal' || reasonOpen.kind === 'revocation')) {
            await act.mutateAsync({ id: reasonOpen.ws.id, action: reasonOpen.kind, reason });
          }
          toast(t('settings.audited'));
          setReasonOpen(null);
        }} />
    </div>
  );
}

function SlackActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const list = useSlackMessages();
  const notify = useSlackNotify();
  const test = useSlackTest();
  const testConnection = useSlackTestConnection();
  const channels = useSlackChannels();
  const oauth = useSlackOauthStart();
  const dispatch = useSlackDispatch();
  const [event, setEvent] = useState<string>('decision_recorded');
  const [entity, setEntity] = useState<string>('decision');
  const [localId, setLocalId] = useState('');
  const [channel, setChannel] = useState('');
  const [threadTs, setThreadTs] = useState('');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [reasonOpen, setReasonOpen] = useState(false);
  const [action, setAction] = useState<'notify' | 'test' | 'test-connection' | 'oauth' | 'dispatch'>('notify');
  if (!list.data) return <QueryFallback queries={[list]} testid="slack-messages-loading" />;
  const openReason = (a: 'notify' | 'test' | 'test-connection' | 'oauth' | 'dispatch') => { setAction(a); setReasonOpen(true); };
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-slack">
      <h3 className="font-semibold">{t('extint.kind_slack')}</h3>
      <p className="text-sm text-mute">{t('extint.slack_note')}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className="btn" type="button" disabled={test.isPending} onClick={() => openReason('test')}>{t('extint.test_connection')}</button>
        <button className="btn" type="button" data-testid="extint-slack-test-connection" disabled={testConnection.isPending} onClick={() => openReason('test-connection')}>{t('extint.test_connection_real')}</button>
        <button className="btn" type="button" disabled={oauth.isPending} onClick={() => openReason('oauth')}>{t('extint.oauth_connect')}</button>
        <button className="btn" type="button" disabled={channels.isPending} onClick={() => channels.mutate()}>{t('extint.channels')}</button>
        <button className="btn" type="button" disabled={dispatch.isPending} onClick={() => openReason('dispatch')}>{t('extint.dispatch')}</button>
      </div>
      {test.data && <p className="mt-2 text-sm" role="status">{test.data.ok ? t('extint.test_ok') : t('extint.test_failed')} · {test.data.detail}</p>}
      {test.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(test.error, t)}</p>}
      {testConnection.data && <p className="mt-2 text-sm" role="status">{testConnection.data.ok ? t('extint.test_ok') : t('extint.test_failed')} · {testConnection.data.checks.map((c) => `${c.name}=${c.ok ? 'ok' : c.detail}`).join(' · ')}</p>}
      {testConnection.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(testConnection.error, t)}</p>}
      {oauth.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(oauth.error, t)}</p>}
      {channels.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(channels.error, t)}</p>}
      {channels.data && (
        <ul className="mt-2 text-sm" data-testid="extint-slack-channels">
          {channels.data.items.map((c) => (
            <li key={c.id}># {c.name} <span className="text-mute">({c.id})</span></li>
          ))}
        </ul>
      )}
      <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); openReason('notify'); }}>
        <EventEntityFields event={event} setEvent={setEvent} entity={entity} setEntity={setEntity} localId={localId} setLocalId={setLocalId} />
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.channel')}</span>
          <input className="input w-full" value={channel} onChange={(e) => setChannel(e.target.value)} placeholder={t('extint.channel_default')} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.thread_ts')}</span>
          <input className="input w-full" value={threadTs} onChange={(e) => setThreadTs(e.target.value)} />
        </label>
        <TitleTextFields title={title} setTitle={setTitle} text={text} setText={setText} textLabel="extint.message_text" pending={notify.isPending} />
      </form>
      {notify.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(notify.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.kind_slack')} testid="extint-slack-action" onSubmit={async (reason) => {
        if (action === 'notify') {
          await notify.mutateAsync({ event_type: event, entity_type: entity, local_id: localId || undefined, channel: channel || undefined, thread_ts: threadTs || undefined, title, text: text || undefined, reason });
        } else if (action === 'test') {
          await test.mutateAsync({ reason });
        } else if (action === 'test-connection') {
          await testConnection.mutateAsync({ reason });
        } else if (action === 'dispatch') {
          await dispatch.mutateAsync({ reason });
        } else {
          const r = await oauth.mutateAsync({ reason });
          window.open(r.authorize_url, '_blank', 'noopener');
        }
        toast(t('settings.audited'));
        setReasonOpen(false);
      }} />
      <MessageList items={list.data.items} ar={ar} />
      <SlackWorkspaces />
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
      {test.data && <p className="mt-2 text-sm">{t('extint.zoom_test_ok')}: {test.data.email ?? test.data.account_id ?? ''}
        {test.data.expiry && test.data.expiry !== 'unknown' ? ` · ${t('extint.secret_expires_at')}: ${test.data.expiry}` : ''}
        {test.data.checks ? ` · ${test.data.checks.map((c) => `${c.name}=${c.ok ? 'ok' : c.detail}`).join(' · ')}` : ''}</p>}
      <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{t('extint.zoom_webhook_url')}:</span>
        <code data-testid="extint-zoom-webhook-url">{`${window.location.origin}/api/integrations/zoom/webhook`}</code>
        <button type="button" className="btn text-sm" data-testid="extint-zoom-webhook-copy"
          onClick={() => void navigator.clipboard?.writeText(`${window.location.origin}/api/integrations/zoom/webhook`)}>{t('extint.copy')}</button>
      </p>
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
  const oauth = useGoogleMeetOauthStart();
  const sync = useGoogleMeetSync();
  const imported = useGoogleMeetImported();
  const [reasonOpen, setReasonOpen] = useState(false);
  const [result, setResult] = useState<string>('');
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-google_meet">
      <h3 className="font-semibold">{t('extint.kind_google_meet')}</h3>
      <p className="text-sm text-mute">{t('extint.desc_google_meet')}</p>
      <div className="mt-3 flex items-center gap-3">
        <button className="btn" disabled={test.isPending} onClick={() => setReasonOpen(true)}>{t('extint.test_connection')}</button>
        <button className="btn" data-testid="extint-google-meet-connect" disabled={oauth.isPending}
          onClick={() => oauth.mutate({ redirect_uri: `${window.location.origin}/api/integrations/google-meet/oauth/callback`, reason: 'Connect Google Meet account from settings.' },
            { onSuccess: (r) => window.location.assign(r.authorize_url), onError: (e) => setResult(errText(e, t)) })}>{t('extint.meet_connect')}</button>
        <button className="btn" data-testid="extint-google-meet-sync" disabled={sync.isPending}
          onClick={() => sync.mutate({ reason: 'Import/sync Google Meet links and attendance from settings.' },
            { onSuccess: (r) => setResult(`${t('extint.meet_imported')}: ${r.imported}/${r.scanned}`), onError: (e) => setResult(errText(e, t)) })}>{t('extint.meet_sync')}</button>
        {result && <span className="text-sm" role="status">{result}</span>}
      </div>
      {(imported.data?.items.length ?? 0) > 0 && (
        <div className="mt-3 text-sm" data-testid="extint-google-meet-imported">
          <h4 className="font-semibold">{t('extint.meet_imported')}</h4>
          <ul className="mt-1 space-y-1">
            {imported.data!.items.slice(0, 20).map((m) => (
              <li key={m.id}>{m.summary ?? m.google_event_id}
                {m.join_url && <> · <a className="underline" href={m.join_url} target="_blank" rel="noreferrer">{m.join_url}</a></>}
                {m.attendance.length > 0 && <span className="text-mute"> · {m.attendance.map((a) => `${a.email ?? ''} (${a.response_status})`).join(', ')}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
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

function TextField({ label, value, onChange, required, type, wide }: { label: string; value: string; onChange: (v: string) => void; required?: boolean; type?: string; wide?: boolean }) {
  const { t } = useTranslation();
  return (
    <label className={wide ? 'block text-sm sm:col-span-2' : 'block text-sm'}>
      <span className="mb-1 block font-medium">{t(label)}</span>
      <input className="input w-full" type={type} value={value} onChange={(e) => onChange(e.target.value)} required={required} />
    </label>
  );
}

function SelectField({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  const { t } = useTranslation();
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">{t(label)}</span>
      <select className="input w-full" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
      </select>
    </label>
  );
}

const DIRECTION_OPTIONS = [
  { value: 'two_way', label: 'extint.dir_two_way' },
  { value: 'inbound', label: 'extint.dir_inbound' },
  { value: 'outbound', label: 'extint.dir_outbound' },
];

function LinksSection({ empty, children }: { empty: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <>
      <h4 className="mt-4 font-semibold">{t('extint.links')}</h4>
      {empty ? <p className="text-sm text-mute">{t('extint.empty_links')}</p> : <ul className="mt-2 divide-y divide-border">{children}</ul>}
    </>
  );
}

function ScheduleActivity({ ar, item }: { ar: boolean; item?: ExtIntegrationSetting }) {
  const { t } = useTranslation();
  const toast = useToast();
  const links = useScheduleLinks();
  const saveLink = useSaveScheduleLink();
  const imp = useImportSchedule();
  const impFile = useImportScheduleFile();
  const syncNow = useSyncSchedule();
  const delLink = useDeleteScheduleLink();
  const delAll = useDeleteSchedule();
  const saveSetting = useSaveExternalIntegration();
  const [fieldMapOpen, setFieldMapOpen] = useState(false);
  const [fieldMapJson, setFieldMapJson] = useState(() => JSON.stringify(item?.config.field_map ?? [], null, 2));
  const exp = useExportSchedule();
  const testConn = useScheduleTestConnection();
  const [testOpen, setTestOpen] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [entity, setEntity] = useState('task');
  const [localId, setLocalId] = useState('');
  const [extId, setExtId] = useState('');
  const [wbs, setWbs] = useState('');
  const [direction, setDirection] = useState('two_way');
  const [reasonOpen, setReasonOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [tasksJson, setTasksJson] = useState('');
  const [fileRef, setFileRef] = useState('');
  const [importProvider, setImportProvider] = useState('ms_project');
  const [importProject, setImportProject] = useState('');
  const [importMode, setImportMode] = useState<'preview' | 'apply'>('preview');
  const [importResult, setImportResult] = useState<Awaited<ReturnType<typeof imp.mutateAsync>> | null>(null);
  const [exportPayload, setExportPayload] = useState<string | null>(null);
  const [fileOpen, setFileOpen] = useState(false);
  const [fileFormat, setFileFormat] = useState('xer');
  const [fileContent, setFileContent] = useState('');
  const [syncOpen, setSyncOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteLinkId, setDeleteLinkId] = useState<string | null>(null);
  if (!links.data) return <QueryFallback queries={[links]} testid="schedule-links-loading" />;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-schedule">
      <h3 className="font-semibold">{t('extint.kind_schedule')}</h3>
      <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setReasonOpen(true); }}>
        <SelectField label="extint.entity" value={entity} onChange={setEntity} options={[{ value: 'task', label: 'extint.ent_task' }, { value: 'site', label: 'extint.ent_site' }]} />
        <TextField label="extint.local_id" value={localId} onChange={setLocalId} required />
        <TextField label="extint.external_id" value={extId} onChange={setExtId} required />
        <TextField label="extint.wbs" value={wbs} onChange={setWbs} />
        <SelectField label="extint.direction" value={direction} onChange={setDirection} options={DIRECTION_OPTIONS} />
        <div className="flex items-end justify-end">
          <button className="btn btn-primary" type="submit" disabled={!localId || !extId || saveLink.isPending}>{t('extint.new_link')}</button>
        </div>
      </form>
      {saveLink.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(saveLink.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.new_link')} testid="extint-schedule-link" onSubmit={async (reason) => {
        await saveLink.mutateAsync({ entity_type: entity, local_id: localId, external_id: extId, wbs: wbs || undefined, direction, reason });
        toast(t('settings.audited'));
        setReasonOpen(false);
      }} />
      <LinksSection empty={links.data.items.length === 0}>
        {links.data.items.map((l) => (
          <li key={l.id} className="py-2 text-sm">
            <span className="font-medium">{l.external_id}</span>
            <span className="text-mute"> · {l.entity_type} · {l.wbs ?? ''} · {l.direction} · {l.status}</span>
            <button className="btn btn-secondary ms-2" onClick={() => setDeleteLinkId(l.id)}>{t('extint.delete_item')}</button>
          </li>
        ))}
      </LinksSection>
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn btn-secondary" onClick={() => { setImportMode('preview'); setImportOpen(true); }}>{t('ui.preview')}</button>
        <button className="btn btn-secondary" onClick={() => { setImportMode('apply'); setImportOpen(true); }}>{t('extint.import')}</button>
        <button className="btn btn-secondary" onClick={() => setExportOpen(true)}>{t('extint.export')}</button>
        <button className="btn btn-secondary" disabled={testConn.isPending} onClick={() => setTestOpen(true)}>{t('extint.test_connection')}</button>
        <button className="btn btn-secondary" onClick={() => setFileOpen(true)}>{t('extint.import_file')}</button>
        <button className="btn btn-secondary" disabled={syncNow.isPending} onClick={() => setSyncOpen(true)}>{t('extint.sync_now')}</button>
        <button className="btn btn-secondary" onClick={() => setFieldMapOpen(true)}>{t('extint.field_map')}</button>
        <button className="btn btn-secondary" onClick={() => setDeleteOpen(true)}>{t('extint.delete_config')}</button>
      </div>
      {(impFile.isError || syncNow.isError || delLink.isError || delAll.isError) && (
        <p className="mt-2 text-sm text-danger" role="alert">{errText(impFile.error ?? syncNow.error ?? delLink.error ?? delAll.error, t)}</p>
      )}
      <FormDialog open={fileOpen} onClose={() => setFileOpen(false)} title={t('extint.import_file')} testid="extint-schedule-import-file" onSubmit={async (reason) => {
        const r = await impFile.mutateAsync({ format: fileFormat, content: fileContent, mode: 'apply', confirm: true, reason });
        setImportResult(r as never);
        toast(t('settings.audited'));
        setFileOpen(false);
      }}>
        <SelectField label="extint.file_format" value={fileFormat} onChange={setFileFormat} options={[{ value: 'xer', label: 'XER' }, { value: 'xml', label: 'XML' }, { value: 'mpp', label: 'MPP' }]} />
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.file_content')}</span>
          <textarea className="input w-full" rows={6} value={fileContent} onChange={(e) => setFileContent(e.target.value)} />
        </label>
      </FormDialog>
      <FormDialog open={fieldMapOpen} onClose={() => setFieldMapOpen(false)} title={t('extint.field_map')} testid="extint-schedule-field-map" onSubmit={async (reason) => {
        if (!item) throw new Error('Settings not loaded');
        const fieldMap = JSON.parse(fieldMapJson || '[]') as unknown;
        await saveSetting.mutateAsync({ kind: 'schedule', enabled: item.enabled,
          config: { ...item.config, field_map: fieldMap }, reason });
        toast(t('settings.audited'));
        setFieldMapOpen(false);
      }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.field_map_hint')}</span>
          <textarea className="input w-full" rows={6} value={fieldMapJson} onChange={(e) => setFieldMapJson(e.target.value)} />
        </label>
      </FormDialog>
      <FormDialog open={syncOpen} onClose={() => setSyncOpen(false)} title={t('extint.sync_now')} testid="extint-schedule-sync" onSubmit={async (reason) => {
        await syncNow.mutateAsync({ reason });
        toast(t('settings.audited'));
        setSyncOpen(false);
      }} />
      <FormDialog open={deleteLinkId !== null} onClose={() => setDeleteLinkId(null)} title={t('extint.delete_item')} testid="extint-schedule-delete-link" onSubmit={async (reason) => {
        if (deleteLinkId) await delLink.mutateAsync({ id: deleteLinkId, reason });
        toast(t('settings.audited'));
        setDeleteLinkId(null);
      }} />
      <FormDialog open={deleteOpen} onClose={() => setDeleteOpen(false)} title={t('extint.delete_config')} testid="extint-schedule-delete" onSubmit={async (reason) => {
        await delAll.mutateAsync({ reason });
        toast(t('settings.audited'));
        setDeleteOpen(false);
      }} />
      {testResult && <p className="mt-2 text-sm" role="status" data-testid="extint-schedule-test-result">{testResult}</p>}
      {testConn.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(testConn.error, t)}</p>}
      <FormDialog open={testOpen} onClose={() => setTestOpen(false)} title={t('extint.test_connection')} testid="extint-schedule-test" onSubmit={async (reason) => {
        const r = await testConn.mutateAsync({ reason });
        setTestResult(r.ok ? t('extint.test_ok') : `${t('extint.test_failed')} · ${r.error ?? ''}`);
        setTestOpen(false);
      }} />
      {imp.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(imp.error, t)}</p>}
      {exp.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(exp.error, t)}</p>}
      {importResult && (
        <div className="mt-2 text-sm" role="status" data-testid="extint-schedule-import-result">
          <p>{importResult.provider} · {importResult.project_key} · {importResult.mode} · {importResult.status ?? ''}</p>
          <p>{t('ui.preview')}: {importResult.previewed ?? 0} · {importResult.existing ?? 0} · {t('registers.duplicate')}: {importResult.duplicates ?? 0} · {t('tmap.review_status_conflict')}: {importResult.conflicts ?? 0}</p>
          {(importResult.items ?? []).length > 0 && (<ul className="mt-1 list-disc ps-5">{(importResult.items ?? []).map((x) => <li key={x.row}>{x.row}: {x.external_id} · {x.status}</li>)}</ul>)}
        </div>
      )}
      <FormDialog open={importOpen} onClose={() => setImportOpen(false)} title={importMode === 'preview' ? t('ui.preview') : t('extint.import')} testid="extint-schedule-import" onSubmit={async (reason) => {
        let tasks: unknown[];
        try { tasks = JSON.parse(tasksJson || '[]') as unknown[]; } catch { throw new Error('Invalid JSON'); }
        setImportResult(await imp.mutateAsync({ template: 'schedule-import', version: 1, provider: importProvider, project_key: importProject, mode: importMode, confirm: importMode === 'apply', tasks, file_ref: fileRef || undefined, reason }));
        toast(t('settings.audited'));
        setImportOpen(false);
      }}>
        <SelectField label="extint.schedule_provider" value={importProvider} onChange={setImportProvider} options={[{ value: 'ms_project', label: 'extint.provider_ms_project' }, { value: 'p6', label: 'extint.provider_p6' }]} />
        <TextField label="extint.project_key" value={importProject} onChange={setImportProject} required />
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.tasks_json')}</span>
          <textarea className="input w-full" rows={6} value={tasksJson} onChange={(e) => setTasksJson(e.target.value)} />
        </label>
        <TextField label="extint.file_ref" value={fileRef} onChange={setFileRef} />
      </FormDialog>
      <FormDialog open={exportOpen} onClose={() => setExportOpen(false)} title={t('extint.export')} testid="extint-schedule-export" onSubmit={async (reason) => {
        const res = await exp.mutateAsync({ reason });
        if (res.payload) setExportPayload(JSON.stringify(res.payload, null, 2));
        toast(t('settings.audited'));
        setExportOpen(false);
      }} />
      {exportPayload && (
        <pre className="mt-2 max-h-64 overflow-auto rounded bg-surface-muted p-2 text-xs">{exportPayload}</pre>
      )}
      <h4 className="mt-4 font-semibold">{t('extint.runs')}</h4>
      {links.data.runs.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_runs')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {links.data.runs.map((r) => (
            <li key={r.id} className="py-2 text-sm">
              <span className="font-medium">{r.direction}</span>
              <span className="text-mute"> · {r.status} · {fmtDateTime(r.received_at, ar ? 'ar' : 'en')}</span>
            </li>
          ))}
        </ul>
      )}
function ErpActivity() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const status = useErpSyncStatus();
  const test = useErpSyncTest();
  const run = useErpSyncRun();
  const deleteConnection = useDeleteErpConnection();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const s = status.data;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-erp">
      <h3 className="font-semibold">{t('extint.kind_erp')}</h3>
      {s && (
        <p className="mt-1 text-sm text-mute">
          {s.provider} · {s.provider_pack} · {s.company_field} · {t('extint.direction')}: {t(`extint.dir_${s.direction}`)} · {t('extint.conflict_policy')}: {t(`extint.cp_${s.conflict_policy}`)} · {t('extint.push_path')}: {s.push_path} · {t('extint.read_path')}: {s.read_method} {s.read_path} · {t('extint.auth_type')}: {t(`extint.auth_${s.auth_type}`)} · {s.mirror.count}
        </p>
      )}
      {s?.health && (
        <p className="mt-1 text-sm text-mute" data-testid="erp-health">
          {t('extint.erp_health')}: {t(`extint.health_${s.health.state}`)} · {s.protocol ?? ''} · {t('extint.sync_mode')}: {s.sync_mode ?? 'full'}
          {' · '}{t('extint.erp_last_sync')}: {s.health.last_sync_at ? fmtDateTime(s.health.last_sync_at, i18n.language) : '—'}
          {' · '}{t('extint.erp_last_success')}: {s.health.last_success_at ? fmtDateTime(s.health.last_success_at, i18n.language) : '—'}
          {s.health.last_error ? ` · ${t('extint.erp_last_error')}: ${s.health.last_error}` : ''}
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
      {test.data?.probe && (
        <p className="mt-2 text-sm" role="status" data-testid="erp-probe-result">
          {test.data.protocol} · {test.data.probe.status} · {test.data.probe.detail}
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

function KindActivity({ kind, ar, item }: { kind: string; ar: boolean; item?: ExtIntegrationSetting }) {
  if (kind === 'teams') return <TeamsActivity ar={ar} />;
  if (kind === 'sharepoint' || kind === 'onedrive') return <M365Activity kind={kind} ar={ar} item={item} />;
  if (kind === 'slack') return <SlackActivity ar={ar} />;
  if (kind === 'zoom') return <ZoomActivity ar={ar} />;
  if (kind === 'google_meet') return <GoogleMeetActivity />;
  if (kind === 'schedule') return <ScheduleActivity ar={ar} item={item} />;
  if (kind === 'jira') return <JiraActivity ar={ar} />;
  if (kind === 'erp') return <ErpActivity />;
  // __MORE_ACTIVITIES__
  return null;
}

/** External integrations (migrations 4296, 9619, 9625): all kinds, off by default, admin-activated. */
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
      {list.data.items.map((item) => <KindActivity key={`act-${item.kind}`} kind={item.kind} ar={ar} item={item} />)}
      <IntegrationFramework />
    </section>
  );
}
