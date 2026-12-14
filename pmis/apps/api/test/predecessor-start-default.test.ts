import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, makeSite, makeTask, setCell, type Actor } from './wf-helpers';

/**
 * Migration 8007 (CP-05): a task started WITHOUT an explicit date takes the latest actual date of its approved (or na /
 * skipped) predecessors on the same site; today when no predecessor has an actual date yet. An explicit date is unchanged.
 * The predecessor resolution is the one the lock reasons already use (task_predecessors, same site).
 */
let app: NestExpressApplication;
let db: PgClient;
const REGION = 5;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => { await db.end(); });

const REGION5 = REGION;

async function setup(): Promise<{ e: Actor; site: { id: string; code: string; region: number } }> {
  const e = await actor(app, db, { level: 'entry' });
  const site = await makeSite(db, REGION5);
  for (const code of ['A1', 'A2']) await setCell(db, code, REGION5, 'entry', { user: [e.user.id] });
  return { e, site };
}

describe('predecessor start default (8007)', () => {
  it('start without a date takes the actual date of the approved predecessor', async () => {
    const { e, site } = await setup();
    await makeTask(db, site, 'A1', 'approved', { actualDate: '2026-01-20' });
    const a2 = await makeTask(db, site, 'A2', 'open', { actualDate: null });
    const t = (await e.api.call('get', `/tasks/${a2}`)).body as { version: number; suggested_start: string | null };
    expect(t.suggested_start).toBe('2026-01-20');
    const res = await e.api.call('post', `/tasks/${a2}/start`, {}, { 'If-Match': `"${t.version}"` });
    expect(res.status).toBe(200);
    expect((res.body.task as { actual_start: string }).actual_start).toBe('2026-01-20');
  });

  it('an explicit date wins over the predecessor default', async () => {
    const { e, site } = await setup();
    await makeTask(db, site, 'A1', 'approved', { actualDate: '2026-01-20' });
    const a2 = await makeTask(db, site, 'A2', 'open', { actualDate: null });
    const t = (await e.api.call('get', `/tasks/${a2}`)).body as { version: number };
    const res = await e.api.call('post', `/tasks/${a2}/start`, { actual_start: '2026-02-02' }, { 'If-Match': `"${t.version}"` });
    expect(res.status).toBe(200);
    expect((res.body.task as { actual_start: string }).actual_start).toBe('2026-02-02');
  });

  it('no approved predecessor = the default stays today, and suggested_start is null', async () => {
    const { e, site } = await setup();
    await makeTask(db, site, 'A1', 'open', { actualDate: null });
    const a2 = await makeTask(db, site, 'A2', 'open', { actualDate: null });
    const t = (await e.api.call('get', `/tasks/${a2}`)).body as { version: number; suggested_start: string | null };
    expect(t.suggested_start).toBeNull();
    const res = await e.api.call('post', `/tasks/${a2}/start`, {}, { 'If-Match': `"${t.version}"` });
    expect(res.status).toBe(200);
    const today = new Date().toISOString().slice(0, 10);
    expect((res.body.task as { actual_start: string }).actual_start).toBe(today);
  });
});
