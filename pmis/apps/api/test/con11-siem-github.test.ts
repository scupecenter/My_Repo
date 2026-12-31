import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applySiemPreset, siemAuthHeaders, siemCaProblem, siemCursorAfter, siemLagSeconds,
} from '../src/settings/siem-presets';

describe('CON-11 SIEM + GitHub screens', () => {
  it('presets name transport, format and the token header', () => {
    expect(applySiemPreset({}, 'splunk_hec')).toMatchObject({ transport: 'https_json', format: 'ecs' });
    expect(siemAuthHeaders({ preset: 'splunk_hec' }, 'tok1')).toEqual({ Authorization: 'Splunk tok1' });
    expect(siemAuthHeaders({ preset: 'elastic' }, 'tok2')).toEqual({ Authorization: 'ApiKey tok2' });
    expect(siemAuthHeaders({ preset: 'custom', header_name: 'X-Siem-Token' }, 'tok3'))
      .toEqual({ 'X-Siem-Token': 'Bearer tok3' });
    expect(applySiemPreset({}, 'qradar_syslog')).toMatchObject({ transport: 'syslog_tls', format: 'cef' });
    expect(siemAuthHeaders({ preset: 'qradar_syslog' }, 'tok4')).toEqual({});
    expect(siemAuthHeaders({ preset: 'splunk_hec' }, null)).toEqual({});
  });

  it('a stopped receiver keeps the cursor; an accepting one advances it', () => {
    // Mock HEC: accepts with the token header, refuses when stopped.
    const hec = (headers: Record<string, string>, up: boolean) =>
      up && headers.Authorization === 'Splunk tok1';
    let cursor = 41;
    cursor = siemCursorAfter(cursor, 55, hec(siemAuthHeaders({ preset: 'splunk_hec' }, 'tok1'), false));
    expect(cursor).toBe(41);
    cursor = siemCursorAfter(cursor, 55, hec(siemAuthHeaders({ preset: 'splunk_hec' }, 'tok1'), true));
    expect(cursor).toBe(55);
    expect(siemLagSeconds(new Date(Date.now() - 90_000).toISOString(), Date.now())).toBeGreaterThanOrEqual(89);
  });

  it('CA is a certificate only, never a key', () => {
    expect(siemCaProblem('')).toBeNull();
    expect(siemCaProblem('-----BEGIN CERTIFICATE-----\nAA==\n-----END CERTIFICATE-----')).toBeNull();
    expect(siemCaProblem('-----BEGIN PRIVATE KEY-----\nAA==')).toContain('never a private key');
  });

  it('migration+mirror identical, sealed token store, last-delivery door', () => {
    const root = join(__dirname, '..', '..', '..');
    const mig = readFileSync(join(root, 'apps/api/prisma/migrations/202612311813_con11_siem_github_screens/migration.sql'), 'utf8');
    const mirror = readFileSync(join(root, 'db/sql/202612311813_con11_siem_github_screens.sql'), 'utf8');
    expect(mirror).toBe(mig);
    expect(mig).toContain('siem_token_store');
    expect(mig).toContain('FORCE ROW LEVEL SECURITY');
    expect(mig).toContain('github_repos_screen_json');
    expect(mig).toContain('last_delivery');
  });
});
