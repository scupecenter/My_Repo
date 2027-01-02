import { describe, expect, it } from 'vitest';
import { KIND_FIELDS, pruneConfig } from './ExternalIntegrations';

/** Activation-only: every kind exposes its full config surface on the settings screen. */
describe('External integrations settings fields', () => {
  const keys = (kind: string) => KIND_FIELDS[kind].map((f) => f.key);

  it('covers every kind the server knows', () => {
    expect(Object.keys(KIND_FIELDS).sort()).toEqual(['erp', 'esign', 'google_calendar', 'google_meet', 'jira', 'onedrive', 'outlook_calendar', 'release', 'scim', 'sharepoint', 'slack', 'teams', 'zoom']);
  });

  it('exposes the fields the server requires to enable each kind', () => {
    expect(keys('esign')).toContain('base_url');
    expect(keys('erp')).toContain('base_url');
    expect(keys('jira')).toEqual(expect.arrayContaining(['base_url', 'project_key']));
    expect(keys('teams')).toContain('channel');
    // Teams Graph (99986): every activation field is on the card, secrets are password fields.
    expect(keys('teams')).toEqual(expect.arrayContaining(['graph_enabled', 'tenant_id', 'client_id', 'organizer_upn',
      'team_id', 'channel_id', 'cloud', 'timezone', 'auto_create_meetings', 'sync_recording', 'sync_transcript',
      'apply_transcript_as_minutes', 'post_decisions', 'post_minutes', 'record_automatically',
      'allow_transcription', 'lobby_bypass', 'notify_on', 'message_format']));
    expect(keys('google_meet')).toEqual(expect.arrayContaining(['client_id', 'calendar_id', 'organizer_email', 'timezone', 'send_updates']));
    expect(keys('slack')).toContain('channel');
    expect(keys('zoom')).toEqual(expect.arrayContaining(['auth_mode', 'account_id', 'client_id']));
    // SharePoint / OneDrive (99966): tenant/client/auth/cloud plus the site or drive target.
    expect(keys('sharepoint')).toEqual(expect.arrayContaining(['tenant_id', 'client_id', 'auth_mode', 'cloud', 'site_hostname', 'site_path']));
    expect(keys('onedrive')).toEqual(expect.arrayContaining(['tenant_id', 'client_id', 'auth_mode', 'cloud', 'user_principal_name']));
    // Point 22: library choice, default folder templates and the full two-way sync rules.
    for (const kind of ['sharepoint', 'onedrive']) {
      expect(keys(kind)).toEqual(expect.arrayContaining(['drive_id', 'library_name', 'sync_enabled',
        'direction', 'conflict_policy', 'sync_interval_minutes', 'sync_delete_propagation',
        'sync_folder', 'sync_max_items', 'project_folder_template', 'record_folder_template',
        'register_folder_template', 'default_subfolders']));
    }
    // Calendar sync (99990): account linking, calendar choice, direction and schedule on the card.
    for (const kind of ['google_calendar', 'outlook_calendar']) {
      expect(keys(kind)).toEqual(expect.arrayContaining(['client_id', 'account_email', 'oauth_redirect_uri',
        'calendar_ids', 'direction', 'sync_enabled', 'sync_interval_minutes', 'sync_window_past_days',
        'sync_window_future_days', 'sync_max_events', 'timezone']));
    }
    expect(keys('outlook_calendar')).toContain('tenant_id');
    expect(keys('google_calendar')).toContain('send_updates');
  });

  it('exposes provider and sync options exactly as the server schema allows', () => {
    const field = (kind: string, key: string) => KIND_FIELDS[kind].find((f) => f.key === key);
    expect(field('esign', 'provider')?.options?.map((o) => o.value)).toEqual(['docusign', 'dropbox_sign', 'generic']);
    for (const kind of ['erp', 'jira']) {
      expect(field(kind, 'direction')?.options?.map((o) => o.value)).toEqual(['two_way', 'inbound', 'outbound']);
      expect(field(kind, 'conflict_policy')?.options?.map((o) => o.value)).toEqual(['manual', 'external_wins', 'local_wins']);
      expect(field(kind, 'sync_interval_minutes')?.type).toBe('number');
      expect(field(kind, 'push_path')).toBeDefined();
    }
    expect(field('erp', 'company_code')).toBeDefined();
    expect(field('scim', 'issuer')).toBeDefined();
    expect(field('release', 'system_name')).toBeDefined();
    // Release activation: the admin sets the connection-test path and the
    // publish path on the card; nothing else is needed to go live.
    expect(keys('release')).toEqual(expect.arrayContaining(['base_url', 'test_path', 'push_path', 'notify_on']));
    expect(field('teams', 'cloud')?.options?.map((o) => o.value)).toEqual(['global', 'us_gov', 'china']);
    expect(field('teams', 'lobby_bypass')?.options?.map((o) => o.value))
      .toEqual(['organizer', 'organization', 'organizationAndFederated', 'everyone', 'invited']);
    expect(field('teams', 'notify_on')?.options?.map((o) => o.value))
      .toEqual(expect.arrayContaining(['meeting_created', 'meeting_cancelled', 'meeting_decision', 'minutes_ready', 'recording_ready', 'transcript_ready']));
  });

  it('omits empty fields so the server schema never sees an empty URL or enum', () => {
    expect(pruneConfig({ base_url: '', provider: '', project_key: 'OPS', sync_interval_minutes: 30, notify_on: [] }))
      .toEqual({ project_key: 'OPS', sync_interval_minutes: 30, notify_on: [] });
  });
});

