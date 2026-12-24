import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildWhatIfInsights } from '../src/sites/what-if-insights';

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

  it('governance via change_control/steering_decisions, region isolation, no baseline write', () => {
    const sql = read('db/sql/9700_what_if_scenarios.sql');
    for (const name of ['pmo_change_requests', 'steering_decisions',
      'what_if_scenario_governance', 'what_if_region_ok', 'change_request_id',
      'steering_decision_id']) expect(sql).toContain(name);
    expect(sql).not.toMatch(/UPDATE public\.baseline|INSERT INTO public\.baseline/);
    expect(sql).toContain('"ai_draft_scenario": false');
    expect(sql).toContain('"adapters": false');
  });

  it('adapters over existing engines; missing input is unavailable, never invented', () => {
    const card = buildWhatIfInsights({
      scenario: { id: 's1', site_id: 'site1', status: 'draft', finish_shift_days: 5,
        base_finish: '2027-01-10', scenario_finish: '2027-01-15' },
      rows: [{ stage_code: 'A', current_start: '2027-01-01', current_finish: '2027-01-10',
        scenario_start: '2027-01-06', scenario_finish: '2027-01-15',
        delta_days: 5, moved: true, stale: false }],
    }, { adapters: true });
    expect(card.can_execute).toBe(false);
    expect(card.adapters['pmo-wbs'].available).toBe(true);
    expect(card.adapters['pmo-baseline'].available).toBe(false);
    expect(card.adapters.vehicle_reservations.available).toBe(false);
    expect(card.citations).toContainEqual({ source: 'what_if_scenarios', id: 's1' });
  });

  it('four AI points are proposal-only, off by default, can_execute false, cited', () => {
    const compare = { scenario: { id: 's1', site_id: 'site1', status: 'draft',
      finish_shift_days: 0 }, rows: [] };
    const off = buildWhatIfInsights(compare, {});
    expect(off.ai_suggestions).toHaveLength(4);
    for (const point of off.ai_suggestions) {
      expect(point.available).toBe(false);
      expect(point.can_execute).toBe(false);
      expect(point.citations.length).toBeGreaterThan(0);
    }
    const on = buildWhatIfInsights(compare, { ai_suggestions: true,
      ai_draft_scenario: true, ai_compare_explain: true,
      ai_conflict_risk: true, ai_verification_governance: true });
    for (const point of on.ai_suggestions) {
      expect(point.available).toBe(true);
      expect(point.can_execute).toBe(false);
      if ('saved' in point) expect(point.saved).toBe(false);
    }
  });
});
