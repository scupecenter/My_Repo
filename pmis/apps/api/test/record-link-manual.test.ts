import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { GECOL, createRec, team } from './reg-helpers';

/** Migration 1091 (FR-3): the semantic types are seeded and a manual link is written and removed through the door, with the module edit right checked. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await db.end(); await app.close(); });

describe('manual record links (migration 1091)', () => {
  it('seeds the four semantic types', async () => {
    const r = await db.query(`SELECT code, from_kind, to_kind, source FROM link_types WHERE source = 'manual' ORDER BY sort_order`);
    expect(r.rows).toEqual([
      { code: 'blocks', from_kind: 'task', to_kind: 'task', source: 'manual' },
      { code: 'is_blocked_by', from_kind: 'task', to_kind: 'task', source: 'manual' },
      { code: 'duplicates', from_kind: 'register_record', to_kind: 'register_record', source: 'manual' },
      { code: 'relates', from_kind: 'register_record', to_kind: 'register_record', source: 'manual' },
    ]);
  });

  it('adds, shows and removes a relates link between two records; the viewer cannot write', async () => {
    const t = await team(app, db, 'gecol', 'gecol', 7);
    const a = await createRec(t, GECOL);
    const b = await createRec(t, { pr_no: 'GP-2', request_date: '2026-01-06' });
    const ea = (await db.query(`SELECT entity_id FROM register_records WHERE id = $1`, [a.id])).rows[0].entity_id;
    const eb = (await db.query(`SELECT entity_id FROM register_records WHERE id = $1`, [b.id])).rows[0].entity_id;

    const denied = await t.review.api.call('post', '/record-links', { reason: 'test link', link_type: 'relates', from_kind: 'register_record', from_id: ea, to_kind: 'register_record', to_id: eb });
    expect(denied.status).toBe(403);

    const add = await t.entry.api.call('post', '/record-links', { reason: 'test link', link_type: 'relates', from_kind: 'register_record', from_id: ea, to_kind: 'register_record', to_id: eb });
    expect(add.status).toBe(200);
    const id = add.body.id as string;

    const of = await t.review.api.call('get', `/record-links?kind=register_record&id=${ea}`);
    expect(of.status).toBe(200);
    const hit = (of.body.items as Record<string, unknown>[]).find((x) => x.link_type === 'relates' && x.id === eb);
    expect(hit).toMatchObject({ direction: 'out', source_ref: 'manual' });

    const declared = await t.entry.api.call('delete', `/record-links/${id}`);
    expect(declared.status).toBe(422);
    const rm = await t.entry.api.call('delete', `/record-links/${id}`, { reason: 'unlink' });
    expect(rm.status).toBe(200);
  });
});
