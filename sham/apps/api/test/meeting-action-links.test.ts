import { randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';
import { makeSite } from './wf-helpers';

/** F3 (migration 0883): the action items of a meeting can name an issue or a risk, like a task; the follow-up report lists open actions whose link is closed. */
let db: PgClient;
let issueId = '';
let riskId = '';

const cell = async (type: string, v: unknown) =>
  (await db.query(`SELECT public.reg_clean_cell($1::jsonb, $2::jsonb) AS r`, [JSON.stringify({ type }), JSON.stringify(v)])).rows[0].r as { v?: string; e?: string[] };

beforeAll(async () => {
  db = await superDb();
  await db.query(`SELECT set_config('app.region_ids', '*', false)`);
  const site = await makeSite(db, 5);
  issueId = randomUUID();
  await db.query(`INSERT INTO register_records (entity_id, version_no, is_current, register_key, site_id, region_id, state, data) VALUES ($1, 1, true, 'issues', $2, 5, 'approved', '{"pending_issue":"F3 issue","raised_date":"2026-12-03"}')`, [issueId, site.id]);
  riskId = randomUUID();
  await db.query(`INSERT INTO register_records (entity_id, version_no, is_current, register_key, is_global, state, data) VALUES ($1, 1, true, 'risks', true, 'approved', $2)`, [riskId, JSON.stringify({ risk_id: `F3-${randomUUID().slice(0, 6)}`, risk_statement: 'F3 risk', probability: '2', impact: '2' })]);
});
afterAll(async () => { await db.end(); });

describe('meeting action links (0883)', () => {
  it('accepts an existing issue and risk and refuses an unknown id', async () => {
    expect((await cell('issue', issueId)).v).toBe(issueId);
    expect((await cell('risk', riskId)).v).toBe(riskId);
    expect((await cell('issue', randomUUID())).e?.[0]).toBe('unknown_issue');
    expect((await cell('risk', 'not-an-id')).e?.[0]).toBe('unknown_risk');
    expect((await cell('task', randomUUID())).e?.[0]).toBe('unknown_task');
  });
  it('has the two columns on the action items, once', async () => {
    const r = await db.query(`SELECT options -> 'columns' AS c FROM register_fields WHERE register_key = 'meetings' AND code = 'action_items_list'`);
    const codes = (r.rows[0].c as { code: string }[]).map((x) => x.code);
    expect(codes.filter((c) => c === 'issue_id')).toHaveLength(1);
    expect(codes.filter((c) => c === 'risk_id')).toHaveLength(1);
  });
  it('the follow-up report runs and is not open to the application', async () => {
    expect((await db.query(`SELECT count(*)::int AS n FROM public.meeting_action_followup()`)).rows[0].n).toBeGreaterThanOrEqual(0);
    const g = await db.query(`SELECT has_function_privilege('sham_app', 'public.meeting_action_followup()', 'EXECUTE') AS ok`);
    expect(g.rows[0].ok).toBe(false);
  });
});
