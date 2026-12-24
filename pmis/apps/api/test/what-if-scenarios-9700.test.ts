import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Item 80 acceptance guards (9700): register, doors, settings off, outbox, wiring. */
const root = join(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('what-if scenarios (9700)', () => {
  it('migration mirror is byte-identical', () => {
    expect(read('apps/api/prisma/migrations/9700_what_if_scenarios/migration.sql'))
      .toBe(read('db/sql/9700_what_if_scenarios.sql'));
  });

  it('creates the register PMO simulation already references, with compare/approve/apply', () => {
    const sql = read('db/sql/9700_what_if_scenarios.sql');
    for (const name of [
      'what_if_scenarios', 'what_if_adjustments', 'what_if_scenario_events',
      'what_if_scenarios_json', 'what_if_scenario_hide', 'what_if_scenario_save',
      'what_if_scenario_compare', 'what_if_scenario_decide', 'what_if_scenario_apply',
      'removed_at', 'region_id', 'params',
    ]) expect(sql).toContain(name);
    // planned dates only, stale plan refuses, second approver
    expect(sql).toContain('planned_date = COALESCE(a.to_planned_finish, planned_date)');
    expect(sql).toContain('require_second_approver');
    expect(sql).not.toContain('actual_date =');
  });

  it('settings off by default and Outbox through the one intake, no cron', () => {
    const sql = read('db/sql/9700_what_if_scenarios.sql');
    expect(sql).toContain("'what_if.completion'");
    expect(sql).toContain('"enabled": false');
    expect(sql).toContain('automation_emit_event');
    expect(sql).toContain("'can_execute', false");
    expect(sql).toContain('"ai_suggestions": false');
    expect(sql).toContain('/sections/whatif');
    expect(sql).not.toMatch(/CREATE.*cron|schedule.*cron/i);
  });

  it('API and web wiring exist', () => {
    const svc = read('apps/api/src/sites/what-if.service.ts');
    const ctl = read('apps/api/src/sites/what-if.controller.ts');
    const web = read('apps/web/src/api/whatIf.ts');
    const gantt = read('apps/web/src/components/SiteGantt.tsx');
    for (const name of ['what_if_scenario_save', 'what_if_scenario_compare',
      'what_if_scenario_decide', 'what_if_scenario_apply']) expect(svc).toContain(name);
    expect(ctl).toContain('what-if/scenarios');
    expect(web).toContain('useSaveWhatIfScenario');
    expect(gantt).toContain('gantt-whatif-scenarios');
  });
});
