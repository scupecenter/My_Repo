import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mapWfError } from '../src/common/db-errors';

/** GR-7c part (b), migration 3825: the pure parts, with no database. */
const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db', 'sql', '3825_approval_limits_enforcement.sql'), 'utf8');
const mirror = readFileSync(join(root, 'apps', 'api', 'prisma', 'migrations', '3825_approval_limits_enforcement', 'migration.sql'), 'utf8');

describe('approval limit refusal', () => {
  it('maps the database error to a 409 that waits, with the scope and the amount', () => {
    const p = mapWfError('wf:approval_limit_exceeded:{"detail":"x","scope":"Invoice","amount":5000}');
    expect(p?.getStatus()).toBe(409);
    expect(p?.code).toBe('approval_limit_exceeded');
    expect(p?.opts.extra).toEqual({ scope: 'Invoice', amount: 5000 });
  });

  it('keeps the two migration copies identical', () => {
    expect(mirror).toBe(sql);
  });

  it('does nothing while the switch is off, and reads it from the setting', () => {
    expect(sql).toMatch(/s\.key = 'approval_limits'/);
    expect(sql).toMatch(/, false\) THEN RETURN NEW/);
  });

  it('checks approve levels only, per scope, with the delegator limit and no escalation', () => {
    expect(sql).toMatch(/<> 'approve' THEN RETURN NEW/);
    for (const s of ['PO', 'WO', 'Advance', 'Invoice']) expect(sql).toContain(`'${s}'`);
    expect(sql).toContain('d.from_user_id');
    expect(sql).not.toMatch(/reg_open_level|reg_notify/);
  });

  it('adds the optional PO / WO amount field without touching existing rows', () => {
    expect(sql).toMatch(/'procurement', 'po_wo_amount'.*'number', false/);
    expect(sql).toMatch(/ON CONFLICT \(register_key, code\) DO NOTHING/);
    expect(sql).not.toMatch(/UPDATE register_records/i);
  });

  it('widens no grant', () => {
    expect(sql).not.toMatch(/GRANT (SELECT|INSERT|UPDATE|DELETE)/i);
    expect(sql).not.toMatch(/TO pmis_app/);
  });
});
