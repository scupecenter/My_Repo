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

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('CON-11 execution proof as sham_app', () => {
  it('siem token save/clear write-only, github screen, anon refused as sham_app', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.siem_token_save('sealed-exec-siem', false) AS j`)).rows[0].j);
      expect(saved.has_token).toBe(true);
      expect(JSON.stringify(saved)).not.toContain('sealed-exec-siem');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.siem_token_store WHERE secret_enc = 'sealed-exec-siem'`)).rows[0].n);
      expect(direct).toBe(0);
      const screen = await asApp(async () => (await execDb.query(
        `SELECT public.github_repos_screen_json() AS j`)).rows[0].j);
      expect(Array.isArray(screen.items)).toBe(true);
      const cleared = await asApp(async () => (await execDb.query(
        `SELECT public.siem_token_save(NULL, true) AS j`)).rows[0].j);
      expect(cleared.has_token).toBe(false);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(`SELECT public.github_repos_screen_json()`), /admin|actor|privilege|forbidden/i);
      await expectRefused(() => execDb.query(`SELECT public.siem_token_save('x', false)`), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
