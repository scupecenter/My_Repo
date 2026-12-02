import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { Team, approveFlex, createRec, recPath, team } from './reg-helpers';

/** Contract 0.15.910 (migration 0910): assumptions inside the Risks register and external dependencies inside the Issues register. */

/** Risks and Issues are global rows (0025: no site); migration 0020 seeds the global Matrix cells. Add this team's holders to them. */
async function globalHolder(db: PgClient, key: string, level: number, userId: string): Promise<void> {
  const existed = await db.query('SELECT id FROM matrix_cells WHERE register_key = $1 AND level = $2 AND region_id IS NULL', [key, level]);
  if (existed.rows.length === 0) await db.query(`INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ($1, $2, 'any_one', NULL, true, now())`, [key, level]);
  const cell = await db.query('SELECT id FROM matrix_cells WHERE register_key = $1 AND level = $2 AND region_id IS NULL', [key, level]);
  await db.query('INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, $2::"AssigneeKind", $3)', [cell.rows[0].id, 'user', userId]);
}

/** Creates a record in a global register (no site_id) as the team's entry holder and returns its body. */
async function createGlobal(t: Team, data: Record<string, unknown>, extra: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const res = await t.entry.api.call('post', recPath(t.key), { data, ...extra });
  if (res.status !== 201) throw new Error(`create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as Record<string, any>;
}

let app: NestExpressApplication;
let db: PgClient;
let risks: Team;
let issues: Team;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  risks = await team(app, db, 'risks', 'risks', 5);
  issues = await team(app, db, 'issues', 'issues', 5);
  for (const t of [risks, issues]) {
    await globalHolder(db, t.key, 1, t.entry.user.id);
    await globalHolder(db, t.key, 2, t.review.user.id);
    await globalHolder(db, t.key, 3, t.approve.user.id);
  }
});
afterAll(async () => {
  await db.end();
});

describe('RAID: assumption and dependency record types', () => {
  it('lists the new types, fields, lists and links, and the radar entries', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    const defs = res.body.items as { register_key: string; record_types: string[]; fields: { code: string }[] }[];
    const r = defs.find((d) => d.register_key === 'risks');
    const i = defs.find((d) => d.register_key === 'issues');
    expect(r?.record_types).toContain('assumption');
    expect(i?.record_types).toContain('dependency');
    expect(r?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['assumption_basis', 'assumption_validate_by', 'assumption_status', 'linked_issue_entity_id']));
    expect(i?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['dependency_kind', 'dependency_party', 'dependency_needed_by', 'blocking_issue_entity_id']));
    const links = await db.query(`SELECT register_key, field_code, target_register, enforce FROM register_links WHERE field_code IN ('linked_issue_entity_id', 'blocking_issue_entity_id') ORDER BY 1`);
    expect(links.rows).toEqual([
      { register_key: 'issues', field_code: 'blocking_issue_entity_id', target_register: 'issues', enforce: false },
      { register_key: 'risks', field_code: 'linked_issue_entity_id', target_register: 'issues', enforce: false },
    ]);
    const radar = await db.query(`SELECT value->'registers'->'risks'->>'field' AS r, value->'registers'->'issues'->>'field' AS i FROM settings WHERE key = 'expiry.radar'`);
    expect(radar.rows[0]).toEqual({ r: 'assumption_validate_by', i: 'dependency_needed_by' });
  });

  it('keeps a record without a type: an ordinary risk and an ordinary issue still save', async () => {
    const risk = await createGlobal(risks, { risk_id: 'R-RAID-1', risk_statement: 'Delay', probability: 3, impact: 3 });
    expect(risk.record_type ?? null).toBeNull();
    const issue = await createGlobal(issues, { pending_issue: 'Access road', raised_date: '2026-11-01', issue_status: 'Open' });
    expect(issue.record_type ?? null).toBeNull();
  });

  it('saves an assumption and approves it', async () => {
    const rec = await createGlobal(risks, { risk_id: 'A-1', risk_statement: 'Grid power is on site by March', assumption_status: 'Open', assumption_validate_by: '2027-02-01' }, { record_type: 'assumption' });
    expect(rec.record_type).toBe('assumption');
    expect((await approveFlex(risks, rec.id, rec.version)).state).toBe('approved');
  });

  it('saves a dependency with no site and links the issue it blocks', async () => {
    const blocked = await createGlobal(issues, { pending_issue: 'Equipment held', raised_date: '2026-11-01', issue_status: 'Open' });
    const res = await issues.entry.api.call('post', recPath('issues'), {
      record_type: 'dependency',
      data: { pending_issue: 'Customs clearance of the radios', raised_date: '2026-11-02', issue_status: 'Open', dependency_kind: 'Customs', dependency_needed_by: '2027-01-15', blocking_issue_entity_id: blocked.entity_id },
    });
    expect(res.status).toBe(201);
    expect(res.body.record_type).toBe('dependency');
    expect(res.body.site_id ?? null).toBeNull();
  });

  it('refuses a type the register does not have', async () => {
    const res = await risks.entry.api.call('post', recPath('risks'), { record_type: 'dependency', data: { risk_id: 'X', risk_statement: 'x' } });
    expect(res.status).toBe(422);
  });
});
