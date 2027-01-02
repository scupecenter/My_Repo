import { PlugZap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useErpSyncRun, useErpSyncStatus, useErpSyncTest, useDeleteErpConnection } from '@/api/settings';
import { useExternalIntegrations, useGoogleMeetTest, useM365Copy, useM365CreateFolder, useM365DefaultFolders, useM365DeleteItem, useM365Download, useM365Invite, useM365Items, useM365Libraries, useM365LinkDecision, useM365Links, useM365OAuthCallback, useM365OAuthStart, useM365Permissions, useM365ProcessQueue, useM365Roundtrip, useM365ShareLink, useM365Status, useM365Synchronization, useM365Test, useM365Upload, useSaveExternalIntegration, useSlackChannels, useSlackDispatch, useSlackOauthStart, useSlackTest, useSlackWorkspaces, useSaveSlackWorkspace, useSlackWorkspaceAction, useSlackWorkspaceRotate, useSlackWorkspaceLinkUser, useSlackWorkspacePost, type SlackWorkspace, useSlackMessages, useSlackNotify, useSlackTestConnection, useTeamsDispatch, useTeamsMessages, useTeamsNotify, useTeamsTestConnection, useZoomCreateMeeting, useZoomMeetingAction, useZoomMeetings, useZoomOauthStart, useZoomProcessQueue, useZoomTest, type ExtIntegrationSetting, useTeamsSubscriptions, useGoogleMeetImported, useGoogleMeetOauthStart, useGoogleMeetSync, useJiraLinks, useSaveJiraLink, usePushJiraLink, useJiraSyncNow, useJiraSyncRuns, useJiraTestConnection, useDeleteJiraConnection, useJiraImportTemplate, useImportJiraLinks, useJiraWebhookRegistrations, useCreateJiraWebhookRegistration, useDeleteJiraWebhookRegistration, type JiraImportResult } from '@/api/settings';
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
import { IntegrationFramework } from './IntegrationFramework';
import { Select } from '@/components/ui/Select'; // 9991 (own line)
import { UnsavedGuard } from '@/lib/unsavedGuard';

type FieldDef = { key: string; label: string; type: 'text' | 'number' | 'select' | 'multi' | 'bool' | 'boolean' | 'map'; options?: { value: string; label: string }[] };
const NOTIFY_EVENTS = ['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published', 'meeting_created', 'meeting_cancelled', 'meeting_decision', 'minutes_ready', 'recording_ready', 'transcript_ready', 'decision_recorded', 'decision_approved'] as const;
const ENTITY_TYPES = ['task', 'record', 'site', 'contractor', 'invoice', 'document', 'decision', 'meeting'] as const;
type FieldDef = { key: string; label: string; type: 'text' | 'select' | 'multi' | 'textarea' | 'bool' | 'number'; options?: { value: string; label: string }[]; defaultOn?: boolean };
const NOTIFY_EVENTS = ['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published'] as const;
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
  const remove = useDeleteExternalIntegration();
  const [deleteOpen, setDeleteOpen] = useState(false);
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
      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <button className="btn" disabled={remove.isPending} data-testid={`extint-delete-${item.kind}`}
            onClick={() => setDeleteOpen(true)}>{t('extint.delete')}</button>
          <span className="text-xs text-mute">{t('extint.delete_hint')}</span>
        </span>
        <button className="btn btn-primary" disabled={!dirty || save.isPending} onClick={() => setReasonOpen(true)}>{t('extint.save')}</button>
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
