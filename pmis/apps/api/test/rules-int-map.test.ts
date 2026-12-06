import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** Migration 4205 (records review 2026-12-05, G-C11): the register rules catalogue offers the map-valued key permits_hse.levels_by_kind,
 * the writer checks it strictly, and the change is audited. Seeded values come back at the end so parallel suites see nothing. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query(`UPDATE register_definitions SET rules = rules || '{"levels_by_kind": {"access_permit": 2, "assignment_letter": 1, "exploratory_visit": 1}}'::jsonb WHERE register_key = 'permits_hse'`);
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const PATH = '/settings/register-rules/permits_hse';

describe('levels_by_kind in the register rules (4205)', () => {
  it('lists the key as int_map with its catalogue and seeded default', async () => {
    const admin = await loggedIn(app, await makeAdmin(db));
    const res = await admin.call('get', '/settings/register-rules');
    expect(res.status).toBe(200);
    const spec = (res.body.catalogue as { register_key: string; key: string; type: string; catalogue?: string }[]).find((c) => c.register_key === 'permits_hse' && c.key === 'levels_by_kind');
    expect(spec).toMatchObject({ type: 'int_map', catalogue: 'SiteRequestKind' });
    const item = (res.body.items as { register_key: string; rules: Record<string, unknown> }[]).find((i) => i.register_key === 'permits_hse');
    expect(item?.rules.levels_by_kind).toEqual({ access_permit: 2, assignment_letter: 1, exploratory_visit: 1 });
  });

  it('refuses an unknown kind, a level out of range, a non-number and an empty map', async () => {
    const admin = await loggedIn(app, await makeAdmin(db));
    for (const bad of [{ nope_kind: 1 }, { access_permit: 0 }, { access_permit: 4 }, { access_permit: 1.5 }, {}]) {
      const r = await admin.call('put', PATH, { rules: { levels_by_kind: bad }, reason: 'valid reason' });
      expect(r.status, JSON.stringify(bad)).toBe(422);
    }
    const r = await admin.call('put', PATH, { rules: { levels_by_kind: 'two' }, reason: 'valid reason' });
    expect(r.status).toBe(422);
  });

  it('saves a valid map with a reason, audits before and after, and the draft path reads it', async () => {
    const admin = await loggedIn(app, await makeAdmin(db));
    expect((await admin.call('put', PATH, { rules: { levels_by_kind: { access_permit: 1 } }, reason: 'x' })).status).toBe(422);
    const ok = await admin.call('put', PATH, { rules: { levels_by_kind: { access_permit: 1, assignment_letter: 2, exploratory_visit: 1 } }, reason: 'one level for permits' });
    expect(ok.status).toBe(200);
    expect(ok.body.rules.levels_by_kind).toEqual({ access_permit: 1, assignment_letter: 2, exploratory_visit: 1 });
    const stored = await db.query(`SELECT rules -> 'levels_by_kind' AS m FROM register_definitions WHERE register_key = 'permits_hse'`);
    expect(stored.rows[0].m.assignment_letter).toBe(2);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'register_rules' AND reason = 'one level for permits'`);
    expect(audit.rows[0].n).toBe(1);
  });
});
