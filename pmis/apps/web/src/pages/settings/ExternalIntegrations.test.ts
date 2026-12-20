import { describe, expect, it } from 'vitest';
import { KIND_FIELDS, pruneConfig } from './ExternalIntegrations';

/** Activation-only: every kind exposes its full config surface on the settings screen. */
describe('External integrations settings fields', () => {
  const keys = (kind: string) => KIND_FIELDS[kind].map((f) => f.key);

  it('covers every kind the server knows', () => {
    expect(Object.keys(KIND_FIELDS).sort()).toEqual(['erp', 'esign', 'google_meet', 'jira', 'release', 'scim', 'slack', 'teams', 'zoom']);
  });

  it('exposes the fields the server requires to enable each kind', () => {
    expect(keys('esign')).toContain('base_url');
    expect(keys('erp')).toContain('base_url');
    expect(keys('jira')).toEqual(expect.arrayContaining(['base_url', 'project_key']));
    expect(keys('teams')).toContain('channel');
    expect(keys('google_meet')).toEqual(expect.arrayContaining(['client_id', 'calendar_id', 'organizer_email', 'timezone', 'send_updates']));
    expect(keys('slack')).toContain('channel');
    expect(keys('zoom')).toEqual(expect.arrayContaining(['auth_mode', 'account_id', 'client_id']));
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
  });

  it('omits empty fields so the server schema never sees an empty URL or enum', () => {
    expect(pruneConfig({ base_url: '', provider: '', project_key: 'OPS', sync_interval_minutes: 30, notify_on: [] }))
      .toEqual({ project_key: 'OPS', sync_interval_minutes: 30, notify_on: [] });
  });
});

