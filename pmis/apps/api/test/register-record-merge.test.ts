import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { startApp, superDb } from './helpers';
import type { PgClient } from './db';
import { team, createRec, approveAll, recPath, PROC, G, type Team } from './reg-helpers';
import { actor } from './wf-helpers';

/**
 * 9557 (E6): merge a duplicate register record into the record that stays, with the links moved. Who may is the triage rule (the L2 holders of the
 * register's matrix row, or a System Admin when the row has no holder); a reason and step-up are required; the inbound declared links, the comments
 * and the triage pointers move; the duplicate is voided, never deleted, and the merge can be undone while it stands.
 */
describe('register record merge (9557, E6)', () => {
  let app: NestExpressApplication;
  let db: PgClient;
  let t: Team; // procurement: the two records that merge
  let ti: Team; // issues: the record whose link field points at the duplicate
  let keep: Record<string, any>;
  let dup: Record<string, any>;
  let link: Record<string, any>;

  beforeAll(async () => {
    app = await startApp();
    db = superDb(app);
    await db.query('SELECT pg_advisory_lock(770157)');
    t = await team(app, db, 'procurement', 'procurement', 157);
    ti = await team(app, db, 'issues', 'issues', 157);
    keep = await createRec(t, PROC);
    dup = await createRec(t, { ...PROC, pr_no: 'PR-1001-DUP' });
    keep = await approveAll(t, keep.id, keep.version);
    dup = await approveAll(t, dup.id, dup.version);
    link = await createRec(ti, { pending_issue: 'Link to the duplicate', raised_date: '2026-01-06', issue_status: 'Open', procurement_order_id: dup.entity_id }, { site_id: t.site.id });
  }, 120_000);

  afterAll(async () => {
    await db.query('SELECT pg_advisory_unlock(770157)');
    await app.close();
  });

  it('the preview counts what moves and lists no conflict for two live records of one register', async () => {
    const res = await t.approve.api.call('get', recPath('procurement', keep.id, `/merge-preview?duplicate=${dup.id}`));
    expect(res.status).toBe(200);
    expect(res.body.conflicts).toEqual([]);
    expect(res.body.links.some((l: { register_key: string; rows: number }) => l.register_key === 'issues' && l.rows >= 1)).toBe(true);
    const bad = await t.approve.api.call('get', recPath('procurement', keep.id, `/merge-preview?duplicate=${keep.id}`));
    expect(bad.body.conflicts).toContain('same_record');
  });

  it('the merge needs the L2 holder and step-up', async () => {
    const noHolder = await t.entry.api.call('post', recPath('procurement', keep.id, '/merge'), { duplicate: dup.id, reason: 'one record twice' }, { 'If-Match': String(keep.version) });
    expect(noHolder.status).toBe(403);
    const noStep = await t.approve.api.call('post', recPath('procurement', keep.id, '/merge'), { duplicate: dup.id, reason: 'one record twice' }, { 'If-Match': String(keep.version) });
    expect(noStep.status).toBe(401);
    expect(noStep.body.code).toBe('step_up_required');
  });

  it('the merge voids the duplicate, points it at the record that stays, and moves the inbound link', async () => {
    await t.approve.api.stepUp(t.approve.user.password);
    const res = await t.approve.api.call('post', recPath('procurement', keep.id, '/merge'), { duplicate: dup.id, reason: 'entered twice at intake' }, { 'If-Match': String(keep.version) });
    expect(res.status).toBe(200);
    expect(res.body.merge_id).toBeTruthy();
    const d = await t.approve.api.call('get', recPath('procurement', dup.id));
    expect(d.body.state).toBe('voided');
    expect(d.body.merge.merged_into).toBe(keep.entity_id);
    const l = await ti.entry.api.call('get', recPath('issues', link.id));
    expect(l.body.data.procurement_order_id).toBe(keep.entity_id);
    const audits = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'register_record_merge' AND entity_id = $1`, [dup.id]);
    expect(audits.rows[0].n).toBeGreaterThanOrEqual(1);
    const k = await t.approve.api.call('get', recPath('procurement', keep.id));
    expect(k.body.merge.merge_id).toBe(res.body.merge_id);
    expect(k.body.allowed_actions).toContain('merge_undo');
  });

  it('the merge log lists the merge of the register', async () => {
    const res = await t.approve.api.call('get', '/registers/procurement/merges');
    expect(res.status).toBe(200);
    expect(res.body.some((m: { keep: string; duplicate: string }) => m.keep === keep.entity_id && m.duplicate === dup.entity_id)).toBe(true);
  });

  it('the undo moves the link back and returns the duplicate to its state', async () => {
    const log = await t.approve.api.call('get', '/registers/procurement/merges');
    const m = log.body.find((x: { keep: string; duplicate: string; undone_at: string | null }) => x.keep === keep.entity_id && x.duplicate === dup.entity_id && !x.undone_at);
    await t.approve.api.stepUp(t.approve.user.password);
    const res = await t.approve.api.call('post', `/registers/procurement/merges/${m.id}/undo`, { reason: 'they are two orders after all' });
    expect(res.status).toBe(200);
    const d = await t.approve.api.call('get', recPath('procurement', dup.id));
    expect(d.body.state).toBe('approved');
    expect(d.body.merge).toBeUndefined();
    const l = await ti.entry.api.call('get', recPath('issues', link.id));
    expect(l.body.data.procurement_order_id).toBe(dup.entity_id);
    const again = await t.approve.api.call('post', `/registers/procurement/merges/${m.id}/undo`, { reason: 'second undo is refused' });
    expect(again.status).toBe(409);
  });

  it('a record of another register, or a record the caller cannot read, is refused', async () => {
    const cross = await t.approve.api.call('post', recPath('procurement', keep.id, '/merge'), { duplicate: link.id, reason: 'wrong register' }, { 'If-Match': String(keep.version) });
    expect([404, 422]).toContain(cross.status);
    const outsider = await actor(app, db, { grants: G('procurement', 'view', 'approve'), regions: [158] });
    const res = await outsider.api.call('get', recPath('procurement', keep.id, `/merge-preview?duplicate=${dup.id}`));
    expect([403, 404]).toContain(res.status);
  });
});
