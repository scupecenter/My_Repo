import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { createRec, patch, team } from './reg-helpers';
import type { Team } from './reg-helpers';
import { putUiFeatures } from './ui-features-write';

/**
 * Migration 4215 (trigger register_records_computed) with 4222 (defaults on), ported from T-3 (4125): the derived dates of item 14 (1531) are filled by the register_records trigger on every write path, not only in
 * the open form. Same gates (ui.features.derived_dates; ON by default for the two rules since 4222) and the same rule as the client helper: fill only an empty
 * target or one that still holds the previously derived value; a typed date always wins.
 */
let app: NestExpressApplication;
let db: PgClient;
let adminApi: Awaited<ReturnType<typeof loggedIn>>;
let tw: Team;
let tt: Team;

const DD_OFF = { warranty_end: false, equipment_next_due: false, equipment_interval_months: 12, template_tokens: false };
const setDerived = async (sections: Record<string, unknown>) => {
  const res = await putUiFeatures({ api: adminApi } as never, { sections: { derived_dates: { ...DD_OFF, ...sections } }, reason: 'T-3 trigger test' });
  expect(res.status).toBe(200);
};

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  adminApi = await loggedIn(app, await makeAdmin(db));
  tw = await team(app, db, 'warranty_dlp', 'warranty_dlp', 5);
  tt = await team(app, db, 'tools_equipment', 'tools_equipment', 5);
  await setDerived({});
});
afterAll(async () => {
  await setDerived({ warranty_end: true, equipment_next_due: true });   // leave the shared database with the defaults (the two rules ON)
  await db.end();
});

const W = { warranty_kind: 'SiteDlp', start_basis: 'PAC' };
const E = { category: 'TestInstrument' };

describe('derived dates through the register_records trigger (4215, 4222)', () => {
  it('fills the two dates with the default settings (no admin action)', async () => {
    await setDerived({ warranty_end: true, equipment_next_due: true });
    const rec = await createRec(tw, { ...W, start_date: '2026-01-10', months: 12 });
    expect(rec.data.end_date).toBe('2027-01-10');
    const eq = await createRec(tt, { ...E, last_checked_date: '2026-02-15' });
    expect(eq.data.next_due_date).toBe('2027-02-15');
    await setDerived({});
  });

  it('fills nothing while the flags are off', async () => {
    const rec = await createRec(tw, { ...W, start_date: '2026-01-10', months: 12 });
    expect(rec.data.end_date ?? null).toBeNull();
    const eq = await createRec(tt, { ...E, last_checked_date: '2026-02-15' });
    expect(eq.data.next_due_date ?? null).toBeNull();
  });

  it('fills End Date = Start + Months on create when warranty_end is on, clamped to the month end', async () => {
    await setDerived({ warranty_end: true });
    const rec = await createRec(tw, { ...W, start_date: '2026-01-10', months: 12 });
    expect(rec.data.end_date).toBe('2027-01-10');
    const clamp = await createRec(tw, { ...W, start_date: '2026-01-31', months: 1 });
    expect(clamp.data.end_date).toBe('2026-02-28');
    await setDerived({});
  });

  it('never replaces a typed End Date, and re-derives a previously derived one', async () => {
    await setDerived({ warranty_end: true });
    // typed on create: kept
    const typed = await createRec(tw, { ...W, start_date: '2026-01-10', months: 12, end_date: '2030-05-05' });
    expect(typed.data.end_date).toBe('2030-05-05');
    // derived on create: follows the inputs on edit
    const rec = await createRec(tw, { ...W, start_date: '2026-01-10', months: 12 });
    expect(rec.data.end_date).toBe('2027-01-10');
    const moved = await patch(tw.entry.api, 'warranty_dlp', rec.id, rec.version, { data: { ...W, start_date: '2026-03-10', months: 12, end_date: '2027-01-10' } });
    expect(moved.status).toBe(200);
    expect(moved.body.data.end_date).toBe('2027-03-10');
    // typed over the derived value: from now on the date is the person's, inputs no longer move it
    const taken = await patch(tw.entry.api, 'warranty_dlp', rec.id, moved.body.version, { data: { ...W, start_date: '2026-03-10', months: 12, end_date: '2030-01-01' } });
    expect(taken.status).toBe(200);
    expect(taken.body.data.end_date).toBe('2030-01-01');
    const again = await patch(tw.entry.api, 'warranty_dlp', rec.id, taken.body.version, { data: { ...W, start_date: '2026-06-10', months: 12, end_date: '2030-01-01' } });
    expect(again.status).toBe(200);
    expect(again.body.data.end_date).toBe('2030-01-01');
    await setDerived({});
  });

  it('fills Next Due Date = Last Checked + the interval on tools_equipment, default and configured', async () => {
    await setDerived({ equipment_next_due: true });
    const rec = await createRec(tt, { ...E, last_checked_date: '2026-02-15' });
    expect(rec.data.next_due_date).toBe('2027-02-15');
    await setDerived({ equipment_next_due: true, equipment_interval_months: 6 });
    const rec6 = await createRec(tt, { ...E, last_checked_date: '2026-02-15' });
    expect(rec6.data.next_due_date).toBe('2026-08-15');
    const typed = await createRec(tt, { ...E, last_checked_date: '2026-02-15', next_due_date: '2026-12-01' });
    expect(typed.data.next_due_date).toBe('2026-12-01');
    await setDerived({});
  });

  it('a write with out-of-range or missing inputs derives nothing', async () => {
    await setDerived({ warranty_end: true, equipment_next_due: true });
    const noMonths = await createRec(tw, { ...W, start_date: '2026-01-10', months: 1300 });
    expect(noMonths.data.end_date ?? null).toBeNull();
    const noLast = await createRec(tt, { ...E });
    expect(noLast.data.next_due_date ?? null).toBeNull();
    await setDerived({});
  });
});
