import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  siemLagExceeded, siemMeetsMinSeverity, siemSeverityRank,
} from '../src/settings/architecture-ops.rules';

describe('CORE-09 SIEM export sends', () => {
  it('min_severity ordering filters info below warning and critical', () => {
    expect(siemSeverityRank('info')).toBeLessThan(siemSeverityRank('warning'));
    expect(siemMeetsMinSeverity('info', 'warning')).toBe(false);
    expect(siemMeetsMinSeverity('warning', 'warning')).toBe(true);
    expect(siemMeetsMinSeverity('critical', 'warning')).toBe(true);
  });

  it('lag is the oldest unsent event age against lag_alert_seconds', () => {
    const now = Date.parse('2026-12-31T00:10:00Z');
    expect(siemLagExceeded('2026-12-31T00:00:00Z', now, 300)).toBe(true);
    expect(siemLagExceeded('2026-12-31T00:09:00Z', now, 300)).toBe(false);
    expect(siemLagExceeded(null, now, 300)).toBe(false);
  });

  it('migration+mirror identical; real columns, disjoint streams, replay, lag alert', () => {
    const root = join(__dirname, '..', '..', '..');
    const mig = readFileSync(join(root, 'apps/api/prisma/migrations/202612312401_core09_siem_streams/migration.sql'), 'utf8');
    const mirror = readFileSync(join(root, 'db/sql/202612312401_core09_siem_streams.sql'), 'utf8');
    expect(mirror).toBe(mig);
    // real audit_log / security_log columns joined to users for the actor
    expect(mig).toContain('a.at');
    expect(mig).toContain('a.entity_type');
    expect(mig).toContain('LEFT JOIN public.users u ON u.id=a.actor_id');
    expect(mig).toContain('FROM public.security_log s');
    expect(mig).toContain("'sign_in_failed'");
    expect(mig).not.toContain('actor_email');
    expect(mig).not.toContain('created_at::text AS at');
    // one disjoint filter per stream: a failed sign-in lands in one stream
    expect(mig).toContain("p_stream='sign_in'");
    expect(mig).toContain("NOT (s.event=ANY(v_sign_in))");
    expect(mig).toContain("p_stream='admin'");
    expect(mig).toContain('scanned_up_to');
    expect(mig).toContain('siem_cursor_replay');
    expect(mig).toContain('siem_lag_alert');
    expect(mig).toContain("sec_alert_raise('siem_lag'");
    expect(mig).toContain('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC');
  });

  it('drain records query/send errors and never swallows them', () => {
    const root = join(__dirname, '..', '..', '..');
    const svc = readFileSync(join(root, 'apps/api/src/settings/architecture-ops.service.ts'), 'utf8');
    expect(svc).toContain('siem_events_json');
    expect(svc).toContain('siem_cursor_advance(${cur.stream}::text, ${Number(cur.last_id)}::bigint, false, ${message}::text)');
    expect(svc).not.toContain('FROM audit_log WHERE id >');
    expect(svc).not.toContain('.catch(() => [])');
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
describe('CORE-09 execution proof as sham_app', () => {
  it('siem events/replay doors execute as sham_app admin; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const events = await asApp(async () => (await execDb.query(
        `SELECT public.siem_events_json('audit', 0, 'info', 5) AS j`)).rows[0].j);
      expect(Array.isArray(events.items)).toBe(true);
      expect(typeof events.scanned_up_to).toBe('number');
      const lag = await asApp(async () => (await execDb.query(
        `SELECT public.siem_lag_alert('audit', 10, 300) AS j`)).rows[0].j);
      expect(lag).toBe(false);
      await expectRefused(() => execDb.query(
        `SELECT public.siem_events_json('nope', 0, 'info', 5)`), /unknown siem stream/i);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.siem_events_json('audit', 0, 'info', 5)`), /permission denied|privilege/i);
      await expectRefused(() => execDb.query(
        `SELECT public.siem_cursor_replay('audit', 1)`), /admin|actor|privilege/i);
      await expectRefused(() => execDb.query(
        `SELECT public.siem_lag_alert('audit', 9999, 300)`), /permission denied|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
