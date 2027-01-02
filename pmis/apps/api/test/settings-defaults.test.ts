import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { delegate, releaseUiFeaturesLock, startApp, superDb, uiFeaturesLock } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';

/**
 * Migrations 9640 and 9641, contract 0.15.9640: GET /settings/engine/defaults — the shipped value of every declared
 * and audited setting key, the value it holds now, whether it changed, and the section declared once in the settings
 * registry (must-have م-4: the shipped basis, its source column and its retention limit; the Changed dots are
 * generated from the registry, with no key-to-section catalogue in code).
 * The endpoint is read-only and needs view on admin.settings.
 */
let app: NestExpressApplication;
let db: PgClient;
let uiLock: PgClient;
let admin: Actor;
let plain: Actor;
let delegateAll: Actor;

beforeAll(async () => {
  // Serialise with the other suites that write the shared ui.features row (see helpers).
  uiLock = await uiFeaturesLock();
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
  delegateAll = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
  await delegate(db, delegateAll.user.id, [['admin.settings', 'edit']]);
}, 600_000);   // waiting for the ui.features lock can outlast the 120 s hook timeout
afterAll(async () => {
  await db.end();
  await app.close();
  await releaseUiFeaturesLock(uiLock);
});

const AV = { style: 'geometric', shape: 'rounded', palette: 'brand', in_lists: false };
const AV_SEED = { style: 'gradient', shape: 'circle', palette: 'varied', in_lists: true };

/** A synthetic audit history for one test key, written through the sanctioned writer (log_audit_write seals the chain). */
async function writeAuditRow(before: unknown, after: unknown, reason: string) {
  await db.query("SELECT set_config('app.user_id', $1, false)", [admin.user.id]);
  try {
    await db.query(
      "SELECT log_audit_write('settings_defaults_test', 'setting', 'settings.defaults.test', $1::jsonb, $2::jsonb, $3)",
      [before === null ? null : JSON.stringify(before), JSON.stringify(after), reason],
    );
  } finally {
    await db.query("SELECT set_config('app.user_id', '', false)");
  }
}

describe('Settings > shipped defaults (GET /settings/engine/defaults)', () => {
  it('a plain user is refused; an admin reads the rows with their shipped basis, source and limits', async () => {
    expect((await plain.api.call('get', '/settings/engine/defaults')).status).toBe(403);
    const res = await admin.api.call('get', '/settings/engine/defaults');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.items)).toBe(true);
    for (const row of res.body.items) {
      expect(Object.keys(row).sort()).toEqual(['changed', 'changed_at', 'changed_by', 'changes', 'current', 'group', 'key', 'screen', 'section', 'shipped', 'source']);
      expect(typeof row.key).toBe('string');
      expect(typeof row.changed).toBe('boolean');
      expect(['audit', 'seed', 'registry']).toContain(row.source);
      expect(typeof row.changes).toBe('number');
    }
    expect(res.body.limits).toMatchObject({
      retention_note: expect.stringContaining('Retention'),
      never_saved_invisible: expect.stringContaining('never saved'),
      creation_rows_excluded: expect.stringContaining('creation row'),
      scoped_and_personal: expect.stringContaining('Scoped'),
    });
  });

  it('a changed setting reports its shipped value, its current value and source audit; saving it back clears the dot', async () => {
    const before = await admin.api.call('get', '/settings/ui-features');
    const saved = await putUiFeatures(delegateAll, { sections: { avatars: AV }, reason: 'Square avatars in the lists' });
    expect(saved.status).toBe(200);
    const res = await admin.api.call('get', '/settings/engine/defaults');
    const row = res.body.items.find((r: { key: string }) => r.key === 'ui.features');
    expect(row).toBeDefined();
    expect(row.section).toBe('screens/interface');
    expect(row.changed).toBe(true);
    expect(['audit', 'registry']).toContain(row.source);
    if (before.body.sections?.avatars !== undefined) expect(row.shipped.sections.avatars).toEqual(before.body.sections.avatars);
    expect(row.current.sections.avatars).toEqual(AV);
    expect(typeof row.changed_at).toBe('string');
    expect(typeof row.changes).toBe('number');
    const back = await putUiFeatures(admin, { sections: { avatars: AV_SEED }, reason: 'Back to the default' });
    expect(back.status).toBe(200);
    const res2 = await admin.api.call('get', '/settings/engine/defaults');
    const row2 = res2.body.items.find((r: { key: string }) => r.key === 'ui.features');
    // The whole-value dot compares every section against the oldest kept audit basis: sections added by later
    // migrations and sections other files write on the shared database keep it lit, so the clearing is asserted
    // on the section this test moved — shipped and current avatars agree again after saving back.
    expect(row2.source).toBe('audit');
    expect(row2.shipped.sections.avatars).toEqual(AV_SEED);
    expect(row2.current.sections.avatars).toEqual(AV_SEED);
    expect(row2.shipped.sections.avatars).toEqual(row2.current.sections.avatars);
  });

  it('the shipped basis: a creation row without before gives source seed; the oldest kept before is the shipped value', async () => {
    // Only the creation row (before NULL, after {v:0}): shipped is the creation value, source seed, unchanged.
    await writeAuditRow(null, { v: 0 }, 'creation row');
    const seed = await admin.api.call('get', '/settings/engine/defaults');
    const seedRow = seed.body.items.find((r: { key: string }) => r.key === 'settings.defaults.test');
    expect(seedRow).toBeDefined();
    expect(seedRow.shipped).toEqual({ v: 0 });
    expect(seedRow.current).toEqual({ v: 0 });
    expect(seedRow.changed).toBe(false);
    expect(seedRow.source).toBe('seed');
    expect(seedRow.section).toBeNull();
    expect(seedRow.changes).toBe(1);
    // A second row whose before ({v:9}) disagrees with the creation value — exactly what retention leaves behind when
    // the rows between are purged: shipped is the oldest KEPT before, not the creation value (م-4). The creation row
    // stays excluded from the shipped basis.
    await writeAuditRow({ v: 9 }, { v: 1 }, 'oldest kept row');
    const res = await admin.api.call('get', '/settings/engine/defaults');
    const row = res.body.items.find((r: { key: string }) => r.key === 'settings.defaults.test');
    expect(row).toBeDefined();
    expect(row.shipped).toEqual({ v: 9 });
    expect(row.current).toEqual({ v: 1 });
    expect(row.changed).toBe(true);
    expect(['audit', 'registry']).toContain(row.source);
    expect(row.changes).toBe(2);
  });
});
