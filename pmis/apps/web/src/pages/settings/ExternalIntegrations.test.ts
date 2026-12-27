import { describe, expect, it } from 'vitest';
import { KIND_FIELDS, jiraProjectRows, jiraProjectsConfig, pruneConfig } from './ExternalIntegrations';

/** Activation-only: every kind exposes its full config surface on the settings screen. */
describe('External integrations settings fields', () => {
  const keys = (kind: string) => KIND_FIELDS[kind].map((f) => f.key);

  it('covers every kind the server knows', () => {
    expect(Object.keys(KIND_FIELDS).sort()).toEqual(['erp', 'esign', 'google_meet', 'jira', 'onedrive', 'release', 'scim', 'sharepoint', 'slack', 'teams', 'zoom']);
  });

  it('exposes the fields the server requires to enable each kind', () => {
    expect(keys('esign')).toContain('base_url');
    expect(keys('erp')).toContain('base_url');
    expect(keys('jira')).toEqual(expect.arrayContaining(['base_url', 'field_mapping', 'pull_window_minutes', 'max_items_per_run', 'delete_propagation']));
    // Native REST: no generic push_path, project keys live in the multi-project editor.
    expect(keys('jira')).not.toContain('push_path');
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
  });

  it('exposes provider and sync options exactly as the server schema allows', () => {
    const field = (kind: string, key: string) => KIND_FIELDS[kind].find((f) => f.key === key);
    expect(field('esign', 'provider')?.options?.map((o) => o.value)).toEqual(['docusign', 'dropbox_sign', 'generic']);
    for (const kind of ['erp', 'jira']) {
      expect(field(kind, 'direction')?.options?.map((o) => o.value)).toEqual(['two_way', 'inbound', 'outbound']);
      expect(field(kind, 'conflict_policy')?.options?.map((o) => o.value)).toEqual(['manual', 'external_wins', 'local_wins']);
      expect(field(kind, 'sync_interval_minutes')?.type).toBe('number');
      if (kind === 'erp') expect(field(kind, 'push_path')).toBeDefined();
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

  it('round-trips the multi-project Jira editor rows through config', () => {
    expect(jiraProjectRows({ project_key: 'OPS' })).toEqual([{ project_key: 'OPS' }]);
    expect(jiraProjectRows({ project_keys: ['OPS', 'DEV'] })).toEqual([{ project_key: 'OPS' }, { project_key: 'DEV' }]);
    const rows = [
      { project_key: ' ops ', direction: 'two_way', status_map: { Done: 'closed' } },
      { project_key: 'dev', direction: 'inbound', field_mapping: { summary: 'title' } },
      { project_key: '  ' },
    ];
    expect(jiraProjectsConfig(rows)).toEqual({
      projects: [
        { project_key: 'OPS', direction: 'two_way', status_map: { Done: 'closed' } },
        { project_key: 'DEV', direction: 'inbound', field_mapping: { summary: 'title' } },
      ],
      project_key: 'OPS',
      project_keys: ['OPS', 'DEV'],
    });
    expect(jiraProjectsConfig([])).toEqual({ projects: undefined, project_keys: undefined, project_key: undefined });
  });

  it('omits empty fields so the server schema never sees an empty URL or enum', () => {
    expect(pruneConfig({ base_url: '', provider: '', project_key: 'OPS', sync_interval_minutes: 30, notify_on: [] }))
      .toEqual({ project_key: 'OPS', sync_interval_minutes: 30, notify_on: [] });
  });
});

