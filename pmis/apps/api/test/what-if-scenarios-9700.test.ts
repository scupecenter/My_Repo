import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildWhatIfAbCard, buildWhatIfInsights } from '../src/sites/what-if-insights';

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
    // project_id/RLS: register carries its site's project, doors and the
    // restrictive policy enforce project isolation (9432), not region alone
    for (const name of ['project_id uuid REFERENCES public.projects (id)',
      'what_if_project_ok', 'project_isolation', 'app_project_visible(project_id)'])
      expect(sql).toContain(name);
    // Outbox lifecycle: simulated/approved/applied through the one intake
    for (const name of ["'simulated'", 'what_if_scenario_simulate',
      "'what_if.' || NEW.event"]) expect(sql).toContain(name);
    // second approver fails closed and approval/apply need change_control
    expect(sql).toContain('sc.created_by IS NULL OR sc.created_by = public.app_actor()');
    expect(sql).toContain('Approval needs an approved change_control request');
    expect(sql).toContain('Apply needs an approved change_control request');
    expect(sql).not.toContain('actual_date =');
  });

  it('settings off by default and Outbox through the one intake, no cron', () => {
    const sql = read('db/sql/9700_what_if_scenarios.sql');
    expect(sql).toContain("'what_if.completion'");
    expect(sql).toContain('"enabled": false');
    expect(sql).toContain('automation_emit_event');
    expect(sql).toContain("'can_execute', false");
    expect(sql).toContain('"ai_suggestions": false');
    // every what_if.completion part off by default (second-approver guard on)
    for (const part of ['"save": false', '"compare": false', '"approve": false',
      '"apply": false', '"outbox_events": false', '"change_control": false',
      '"steering_decisions": false', '"require_second_approver": true'])
      expect(sql).toContain(part);
    expect(sql).toContain('"whatif": {"enabled": false');
    expect(sql).toContain('/sections/whatif');
    expect(sql).not.toMatch(/CREATE.*cron|schedule.*cron/i);
  });

  it('API and web wiring exist', () => {
    const svc = read('apps/api/src/sites/what-if.service.ts');
    const ctl = read('apps/api/src/sites/what-if.controller.ts');
    const web = read('apps/web/src/api/whatIf.ts');
    const gantt = read('apps/web/src/components/SiteGantt.tsx');
    for (const name of ['what_if_scenario_save', 'what_if_scenario_compare',
      'what_if_scenario_simulate', 'what_if_scenario_decide',
      'what_if_scenario_apply']) expect(svc).toContain(name);
    expect(ctl).toContain('what-if/scenarios/:id/simulations');
    expect(web).toContain('useSimulateWhatIfScenario');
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

  it('acceptance 1: input fingerprint captured at save/simulate, stale apply is rejected_stale with no write', () => {
    const sql = read('db/sql/9700_what_if_scenarios.sql');
    for (const name of ['what_if_input_fingerprint', 'input_fingerprint', "'rejected_stale'",
      'current_fingerprint', "'stages_moved', 0"]) expect(sql).toContain(name);
  });

  it('acceptance 2: strategic approval needs steering_decisions and apply runs through change_control only, unconditionally', () => {
    const sql = read('db/sql/9700_what_if_scenarios.sql');
    expect(sql).toContain('needs an approved steering_decisions record');
    expect(sql).toContain('Apply runs through change_control only');
    expect(sql).not.toContain("what_if_on('change_control') AND sc.change_request_id IS NULL");
    expect(sql).not.toContain("what_if_on('steering_decisions') AND sc.steering_decision_id IS NULL");
  });

  it('acceptance 3: project_id and restrictive RLS on all three What-If tables', () => {
    const sql = read('db/sql/9700_what_if_scenarios.sql');
    expect(sql).toContain('what_if_child_project');
    expect(sql).toContain("ARRAY['what_if_scenarios', 'what_if_adjustments', 'what_if_scenario_events']");
    expect(sql).toContain('project_isolation ON public.%I AS RESTRICTIVE');
  });

  it('acceptance 4: six adapters and one server A/B card with exact deltas', () => {
    const row = (code: string, delta: number) => ({ stage_code: code,
      current_start: '2027-01-01', current_finish: '2027-01-10',
      scenario_start: '2027-01-01', scenario_finish: '2027-01-10',
      delta_days: delta, moved: delta !== 0, stale: false });
    const a = { scenario: { id: 'a', finish_shift_days: 5,
      base_finish: '2027-01-10', scenario_finish: '2027-01-15' }, rows: [row('A', 5)] };
    const b = { scenario: { id: 'b', finish_shift_days: 12,
      base_finish: '2027-01-10', scenario_finish: '2027-01-22' },
      rows: [row('A', 5), { ...row('B', 7), scenario_finish: '2027-01-05' }] };
    const card = buildWhatIfAbCard(a, b, { adapters: true });
    expect(card.can_execute).toBe(false);
    // Folded from #4422 compareScenarios: variance and order-conflict deltas
    // are server figures too (B finishes before A in b, so one conflict).
    expect(card.delta).toEqual({ finish_shift_days: 7, variance_days: 7,
      conflict_stages: 1, moved_stages: 1, stale_stages: 0 });
    expect(card.b.insights.summary).toEqual({ variance_days: 12,
      conflicts: ['B'], conflict_count: 1, moved_stages: 2, stale_stages: [] });
    expect(Object.keys(card.a.insights.adapters)).toEqual(
      ['pmo-wbs', 'pmo-allocation', 'pmo-baseline', 'pmo-predictive',
       'vehicle_reservations', 'portfolio-insight']);
    expect(card.a.insights.adapters['portfolio-insight'].available).toBe(false);
  });

  it('acceptance 5: no parallel client calculation; 13+ setting groups off by default', () => {
    const gantt = read('apps/web/src/lib/gantt.ts');
    for (const name of ['export function whatIf(', 'export function whatIfScenario',
      'export function compareScenarios', 'export function scenarioFloats'])
      expect(gantt).not.toContain(name);
    const sql = read('db/sql/9700_what_if_scenarios.sql');
    const seed = sql.match(/'what_if\.completion',\s*'(\{[^']+\})'/)?.[1] ?? '';
    const value = JSON.parse(seed) as Record<string, boolean>;
    expect(Object.values(value).filter((v) => v === false).length).toBeGreaterThanOrEqual(13);
    expect(value.require_second_approver).toBe(true);
  });

  it('acceptance 6: server CPM float per stage, folded from #4422, no client float', () => {
    // Current: A 2027-01-01..10, B 2027-01-10..20 (base finish 2027-01-20).
    // Scenario moves B +5d: B 2027-01-15..25. Against the base-finish
    // deadline B total float is -5 (critical), A total float is 0, and the
    // moved-stage float impact is -5, not the +5 finish shift.
    const card = buildWhatIfInsights({
      scenario: { id: 's1', site_id: 'site1', status: 'draft', finish_shift_days: 5,
        base_finish: '2027-01-20', scenario_finish: '2027-01-25' },
      rows: [
        { stage_code: 'A', current_start: '2027-01-01', current_finish: '2027-01-10',
          scenario_start: '2027-01-01', scenario_finish: '2027-01-10',
          delta_days: 0, moved: false, stale: false },
        { stage_code: 'B', current_start: '2027-01-10', current_finish: '2027-01-20',
          scenario_start: '2027-01-15', scenario_finish: '2027-01-25',
          delta_days: 5, moved: true, stale: false },
      ],
    }, { adapters: true });
    const wbs = card.adapters['pmo-wbs'];
    expect(wbs.available).toBe(true);
    if (!wbs.available) throw new Error('pmo-wbs adapter unavailable');
    expect(wbs.cpm_float.available).toBe(true);
    if (!wbs.cpm_float.available) throw new Error('cpm float unavailable');
    const byCode = Object.fromEntries(wbs.cpm_float.stages.map((s) => [s.stage_code, s]));
    expect(byCode.B!.total_float_days).toBe(-5);
    expect(byCode.B!.state).toBe('critical');
    expect(byCode.B!.current_total_float_days).toBe(0);
    expect(byCode.B!.float_delta_days).toBe(-5);
    expect(byCode.A!.total_float_days).toBe(0);
    expect(wbs.cpm_float.critical_stages).toEqual(['A', 'B']);
    expect(wbs.cpm_float.min_total_float_days).toBe(-5);
    expect(wbs.float_impact_days).toBe(-5);
    expect(card.summary.variance_days).toBe(5);
    expect(card.summary.conflicts).toEqual([]);
    // No dated scenario stage: float is unavailable, never invented.
    const empty = buildWhatIfInsights({ scenario: {}, rows: [] }, { adapters: true });
    const emptyWbs = empty.adapters['pmo-wbs'];
    expect(emptyWbs.available).toBe(true);
    if (!emptyWbs.available) throw new Error('pmo-wbs adapter unavailable');
    expect(emptyWbs.cpm_float.available).toBe(false);
    expect(emptyWbs.float_impact_days).toBeNull();
  });
});
