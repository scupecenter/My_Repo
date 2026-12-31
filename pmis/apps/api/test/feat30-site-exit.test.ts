import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canCloseExit, costAfterExit, moneyStillRunning, requiredKinds,
} from '../src/sites/site-exit';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312323_feat30_site_exit.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312323_feat30_site_exit/migration.sql'),
  'utf8');

describe('FEAT-30 site exit', () => {
  it('required items per ownership, only for features that are on', () => {
    expect(requiredKinds('leased')).toContain('lease');
    expect(requiredKinds('owned')).not.toContain('lease');
    expect(requiredKinds('shared')).toContain('sharing');
    expect(requiredKinds('leased', [])).not.toContain('spectrum');
    expect(requiredKinds('leased', [])).not.toContain('waste');
    expect(sql).toContain('required_items');
    expect(sql).toContain('rfd_approved');
  });

  it('accept: active lease cannot reach closed; ending it closes the item', () => {
    const items = [
      { kind: 'lease', required: true, state: 'open', monthlyCost: 1000 },
      { kind: 'assets', required: true, state: 'done', monthlyCost: 0 },
    ];
    expect(canCloseExit(items)).toBe(false);
    expect(moneyStillRunning(items)).toBe(1000);
    items[0].state = 'done';
    expect(canCloseExit(items)).toBe(true);
    expect(sql).toContain('site_exit_linked_ended');
    expect(sql).toContain('site_exit_close');
  });

  it('cost after exit is measured and alerted; settings OFF; RLS definer', () => {
    expect(costAfterExit(
      [{ amount: 500, costDate: '2027-01-05' }, { amount: 300, costDate: '2026-12-01' }],
      '2026-12-31')).toBe(500);
    expect(mirror).toBe(sql);
    for (const needle of [
      'site_exits', 'site_exit_items', 'site_exit_cost_lines',
      'sites.exit', '"enabled":false', 'RFD_TL', 'FIN_OFFICER',
      'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
    ]) expect(sql).toContain(needle);
  });
});
