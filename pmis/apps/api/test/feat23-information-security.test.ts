import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canVerify, dedupeItems, dueDate, exceptionExpired, parseScanReport,
} from '../src/security/information-security';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(
  join(root, 'db/sql/202612312317_feat23_information_security.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312317_feat23_information_security/migration.sql'),
  'utf8');

describe('FEAT-23 information security', () => {
  it('accept: importing the same report twice creates no duplicates', () => {
    const report = JSON.stringify([
      { asset_code: 'IA-1', title: 'Weak TLS', external_id: 'TLS-1', severity: 'high' },
      { asset_code: 'IA-1', title: 'Weak TLS', external_id: 'TLS-1', severity: 'high' },
    ]);
    const once = parseScanReport('json', report, 'scan');
    const twice = dedupeItems([...once, ...parseScanReport('json', report, 'scan')]);
    expect(once).toHaveLength(1);
    expect(twice).toHaveLength(1);
    expect(sql).toContain('fingerprint text NOT NULL UNIQUE');
    expect(sql).toContain('duplicates_avoided');
  });

  it('accept: a fixed item closes and needs verification', () => {
    expect(canVerify('fixed')).toBe(true);
    expect(canVerify('open')).toBe(false);
    expect(sql).toContain('vulnerability_verify');
  });

  it('CSV and SARIF reports normalize; due by severity; exception returns', () => {
    const csv = parseScanReport('csv',
      'asset_code,title,external_id,severity,state\nIA-2,Open port,P-1,critical,open', 'scan');
    expect(csv).toHaveLength(1);
    expect(csv[0]?.severity).toBe('critical');
    const sarif = parseScanReport('sarif', JSON.stringify({ runs: [{ results: [{
      ruleId: 'R1', level: 'error', message: { text: 'Injection' },
      locations: [{ physicalLocation: { artifactLocation: { uri: 'IA-3' } } }],
    }] }] }), 'scan');
    expect(sarif[0]?.title).toBe('Injection');
    expect(dueDate('critical', '2026-12-31')).toBe('2027-01-07');
    expect(exceptionExpired(
      { state: 'exception', exceptionUntil: '2026-12-01' }, '2026-12-31')).toBe(true);
  });

  it('migration+mirror identical; assets, vulnerabilities, controls, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'information_assets', 'vulnerabilities', 'security_controls',
      'vulnerability_imports', 'Information Security', 'security.isms',
      '"enabled":false', 'SECURITY_OFFICER', 'RISK_MANAGER',
      'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
    ]) expect(sql).toContain(needle);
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
describe('FEAT-23 execution proof as sham_app', () => {
  it('information asset save when enabled, dashboard, direct empty, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      await execDb.query(`UPDATE settings SET value = value || '{"enabled":true}'::jsonb WHERE key = 'security.isms'`);
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.information_asset_save($1::jsonb, 'feat23 exec test') AS j`,
        [JSON.stringify({"code": "EXEC-IA-1", "name": "exec asset", "classification": "internal", "state": "active"})])).rows[0].j);
      expect(JSON.stringify(saved)).toContain('EXEC-IA-1');
      const dash = await asApp(async () => (await execDb.query(`SELECT public.isms_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('EXEC-IA-1');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.information_assets WHERE id = $1`, [saved.id])).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(`SELECT public.isms_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('EXEC-IA-1');
      await expectRefused(() => execDb.query(
        `SELECT public.information_asset_save($1::jsonb, 'feat23 anon')`,
        [JSON.stringify({"code": "EXEC-IA-1", "name": "exec asset", "classification": "internal", "state": "active"})]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
