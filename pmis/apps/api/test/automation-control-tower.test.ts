import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  NON_RETRYABLE_REASONS, normalizeRule, normalizeTowerSettings, orderedEngines, pmoConnectorSeenKey,
  RETRY_RUNNER_CODES, retryableCodes, RULE_ENGINE_ADAPTERS, TOWER_DEFAULTS,
} from '../src/automation-tower/engine-adapters';
import { classifyConnector, classifyJob, healthWord, shouldNotify } from '../src/automation-tower/silent-failure';
import { JOB_REGISTRY_CODES } from '../src/jobs/job-gate';
import {
  engineConflictPolicy, engineDispatchPlan, parseEngineConflictSettings, resolveEngineConflicts,
} from '../src/jobs/event-coverage-registry';

const now = new Date('2026-12-23T12:00:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();

describe('unified rules engine (99962)', () => {
  it('names exactly the four existing engines with their unchanged doors', () => {
    expect(RULE_ENGINE_ADAPTERS.map((a) => a.key)).toEqual(
      ['automation_flows', 'alert_rules', 'derive_rules', 'link_triggers']);
    expect(RULE_ENGINE_ADAPTERS.map((a) => a.save_door)).toEqual(
      ['admin_automation_flow_save', 'admin_alert_rule_save', 'admin_save_derive_rules', 'link_trigger_save']);
  });

  it('defaults preserve behaviour: everything on, canonical priorities', () => {
    const s = normalizeTowerSettings(null);
    expect(s).toEqual(TOWER_DEFAULTS);
    expect(orderedEngines(s).map((a) => a.key)).toEqual(
      ['link_triggers', 'derive_rules', 'automation_flows', 'alert_rules']);
  });

  it('clamps thresholds and honours per-engine switch and priority', () => {
    const s = normalizeTowerSettings({
      heartbeat_stale_minutes: 1, success_stale_hours: 99999,
      engines: { alert_rules: { enabled: false, priority: 1 } },
    });
    expect(s.heartbeat_stale_minutes).toBe(5);
    expect(s.success_stale_hours).toBe(720);
    expect(orderedEngines(s)[0]!.key).toBe('alert_rules');
    const rule = normalizeRule('alert_rules', { id: 'x', code: 'r1', enabled: true }, s);
    expect(rule.enabled).toBe(true);
    expect(rule.effective_enabled).toBe(false); // unified switch off, own door untouched
    expect(normalizeRule('derive_rules', { key: 'd1' }, s).effective_enabled).toBe(true);
  });
});

describe('silent failure classification (99962)', () => {
  const s = TOWER_DEFAULTS;
  it('never alerts on a subject that never ran', () => {
    const c = classifyJob({ code: 'daily', is_active: true, cadence: 'daily', last_heartbeat: null, last_success: null, last_outcome: null }, s, now);
    expect(c).toEqual({ heartbeat: 'unknown', success: 'unknown', alerts: [] });
    expect(classifyConnector(null, s, now)).toBe('unknown');
  });

  it('alerts on stale success, automation codes as automation_success', () => {
    const job = classifyJob({ code: 'mail_send', is_active: true, cadence: 'minutes', last_heartbeat: hoursAgo(1), last_success: hoursAgo(72), last_outcome: 'failed' }, s, now);
    expect(job.alerts).toEqual(['job_success']);
    const auto = classifyJob({ code: 'automation_flows', is_active: true, cadence: 'daily', last_heartbeat: hoursAgo(72), last_success: hoursAgo(72), last_outcome: 'ok' }, s, now);
    expect(auto.alerts).toEqual(['automation_success']); // daily: no heartbeat alert
  });

  it('alerts on stale heartbeat for minutes loops and stale connectors', () => {
    const loop = classifyJob({ code: 'security_alerts', is_active: true, cadence: 'minutes', last_heartbeat: hoursAgo(10), last_success: hoursAgo(1), last_outcome: 'ok' }, s, now);
    expect(loop.alerts).toEqual(['job_heartbeat']);
    expect(classifyConnector(hoursAgo(100), s, now)).toBe('stale');
    expect(classifyConnector(hoursAgo(1), s, now)).toBe('fresh');
  });

  it('disabled loop or disabled monitoring never alerts; repeat window gates notify', () => {
    const off = classifyJob({ code: 'mail_send', is_active: false, cadence: 'minutes', last_heartbeat: hoursAgo(100), last_success: hoursAgo(100), last_outcome: null }, s, now);
    expect(off.alerts).toEqual([]);
    expect(shouldNotify(null, s, now)).toBe(true);
    expect(shouldNotify(hoursAgo(1), s, now)).toBe(false);
    expect(shouldNotify(hoursAgo(25), s, now)).toBe(true);
    expect(healthWord(s, 0)).toBe('ok');
    expect(healthWord(s, 2)).toBe('degraded');
    expect(healthWord({ ...s, enabled: false }, 2)).toBe('disabled');
  });

  it('every registry job has a retry path or a recorded reason, heartbeat-backed', () => {
    expect(JOB_REGISTRY_CODES).toContain('silent_failure_monitor');
    const runners = new Set<string>(RETRY_RUNNER_CODES);
    for (const code of JOB_REGISTRY_CODES) {
      const hasRunner = runners.has(code);
      const hasReason = typeof NON_RETRYABLE_REASONS[code] === 'string' && NON_RETRYABLE_REASONS[code]!.length > 0;
      expect(hasRunner !== hasReason, code).toBe(true);
    }
    // Dynamic derivation: registered + runner-backed only.
    expect(retryableCodes(['daily', 'mail_send', 'not_a_job'])).toEqual(['daily']);
    expect([...retryableCodes([...JOB_REGISTRY_CODES])].sort()).toEqual([...RETRY_RUNNER_CODES].sort());
    // Each runner records a job_runs heartbeat through its existing door.
    const root = join(__dirname, '..');
    const tower = readFileSync(join(root, 'src/automation-tower/automation-tower.service.ts'), 'utf8');
    for (const code of RETRY_RUNNER_CODES) expect(tower).toContain(`'${code}'`);
    expect(tower).toContain('job_runs');
    expect(tower).not.toContain('RETRYABLE_CODES = [');
  });

  it('connector seen keys map to the pmo_connectors catalogue', () => {
    expect(pmoConnectorSeenKey('teams')).toBe('connect');
    expect(pmoConnectorSeenKey('erp')).toBe('erp');
    expect(pmoConnectorSeenKey('mobile')).toBe('mobile');
    expect(pmoConnectorSeenKey('unknown_kind')).toBeNull();
  });

  it('migration and db/sql mirror are byte-identical and seed the monitor', () => {
    const root = join(__dirname, '..', '..', '..');
    const mig = readFileSync(join(root, 'apps/api/prisma/migrations/99962_automation_control_tower/migration.sql'), 'utf8');
    const mirror = readFileSync(join(root, 'db/sql/99962_automation_control_tower.sql'), 'utf8');
    expect(mirror).toBe(mig);
    expect(mig).toContain("'silent_failure_monitor'");
    expect(mig).toContain('automation.control_tower');
    expect(mig).toContain('silent_failure_scan()');
    // Decision 520: no per-feature write door; the key is declared in the
    // registry and written through the one settings-engine door.
    expect(mig).not.toContain('admin_set_automation_tower');
    expect(mig).toContain("'admin_save_setting'");
    expect(mig).toContain('automation.control_tower');
  });
});

describe('engine conflict runtime completeness (item 29 acceptance)', () => {
  it('tower master switch suppresses all four engines in plan, policy and parse', () => {
    const settings = parseEngineConflictSettings(normalizeTowerSettings({ enabled: false }));
    expect(settings.masterEnabled).toBe(false);
    const plan = engineDispatchPlan(settings);
    expect(plan.order).toEqual([]);
    expect(plan.suppressed).toEqual(['link_triggers', 'derive_rules', 'automation_flows', 'alert_rules']);
    expect(plan.audit.every((a) => a.decision === 'suppressed' && a.reason === 'disabled')).toBe(true);
    expect(engineConflictPolicy(settings).accepted).toEqual([]);
    expect(parseEngineConflictSettings({ enabled: false })).toEqual({ masterEnabled: false });
    expect(parseEngineConflictSettings({ enabled: 'off' })).toEqual({});
  });

  it('equal priorities keep canonical order; conflicting field claimed once, echo fires once', () => {
    const tied = engineDispatchPlan({ priority: {
      link_triggers: 10, derive_rules: 10, automation_flows: 10, alert_rules: 10 } });
    expect(tied.order).toEqual(['link_triggers', 'derive_rules', 'automation_flows', 'alert_rules']);
    // The served policy order is the same canonical tie-break, and the
    // master switch marks every engine disabled there too.
    const policy = engineConflictPolicy({ priority: { automation_flows: 10, alert_rules: 10 } });
    expect(policy.order.map((e) => e.engine)).toEqual(['link_triggers', 'automation_flows', 'alert_rules', 'derive_rules']);
    expect(engineConflictPolicy({ masterEnabled: false }).order.every((e) => !e.enabled)).toBe(true);
    const r = resolveEngineConflicts([
      { engine: 'automation_flows', target: 'rec1', field: 'due', value: '2027-02-01', refId: 'f1' },
      { engine: 'link_triggers', target: 'rec1', field: 'due', value: '2027-01-01', refId: 'l1' },
      { engine: 'derive_rules', target: 'rec1', field: 'due', value: '2027-03-01', refId: 'd1' },
      { engine: 'alert_rules', target: 'rec1', field: 'due', value: 'notice', refId: 'a1' },
      { engine: 'alert_rules', target: 'rec1', field: 'due', value: 'notice', refId: 'a2' },
      { engine: 'automation_flows', target: 'rec2', field: 'due', value: '2027-02-01', refId: 'f2' },
    ]);
    expect(r.accepted.map((x) => x.refId)).toEqual(['l1', 'f2', 'a1']);
    expect(r.audit.filter((a) => a.decision === 'suppressed').map((a) => [a.refId, a.reason, a.winnerRefId]))
      .toEqual([['d1', 'conflict', 'l1'], ['f1', 'conflict', 'l1'], ['a2', 'duplicate', null]]);
  });

  it('runtime doors really pass through the resolver: retry gate, pending fires, fail-closed settings', () => {
    const tower = readFileSync(join(__dirname, '../src/automation-tower/automation-tower.service.ts'), 'utf8');
    expect(tower).toContain('engineDispatchPlan(parseEngineConflictSettings(await this.cfg()))');
    expect(tower).toContain('suppressed: true');
    expect(tower).toContain('engine_dispatch_plan: engineDispatchPlan(parseEngineConflictSettings(settings))');
    const flows = readFileSync(join(__dirname, '../src/jobs/automation-flows.service.ts'), 'utf8');
    expect(flows).toContain('resolveEngineConflicts(pendingReactions)');
    const jobs = readFileSync(join(__dirname, '../src/jobs/jobs.service.ts'), 'utf8');
    expect(jobs).toContain('engineDispatchPlan({ masterEnabled: false })');
    // The hourly outbox drain fires automation_flows reactions, so it is
    // gated by the same plan: suppressed, audited, events left pending.
    expect(jobs).toContain('event bus drain suppressed by engine settings');
    expect(jobs).toContain("plan.order.includes('automation_flows')");
  });

  it('database defaults are canonical and derive is gated by the tower switch (999901)', () => {
    const root = join(__dirname, '..', '..', '..');
    const mig = readFileSync(join(root, 'apps/api/prisma/migrations/999901_engine_priority_defaults_derive_gate/migration.sql'), 'utf8');
    const mirror = readFileSync(join(root, 'db/sql/999901_engine_priority_defaults_derive_gate.sql'), 'utf8');
    expect(mirror).toBe(mig);
    // Canonical cfg defaults: link 10, derive 20, automation 30, alert 40.
    expect(mig).toContain("(e -> 'link_triggers' ->> 'priority')::int, 10");
    expect(mig).toContain("(e -> 'derive_rules' ->> 'priority')::int, 20");
    expect(mig).toContain("(e -> 'automation_flows' ->> 'priority')::int, 30");
    expect(mig).toContain("(e -> 'alert_rules' ->> 'priority')::int, 40");
    // Stored settings move only when exactly the old seeded set.
    expect(mig).toContain("value -> 'engines' = ");
    expect(mig).toContain("default_value -> 'engines' = ");
    // derive_values returns nothing while the tower or derive switch is off.
    expect(mig).toContain("automation_tower_cfg() -> 'engines' -> 'derive_rules' ->> 'enabled'");
    // The web tower renders the served policy and dispatch plan.
    const web = readFileSync(join(root, 'apps/web/src/components/AutomationControlTower.tsx'), 'utf8');
    expect(web).toContain('at-engine-conflict-policy');
    expect(web).toContain('at-engine-dispatch-plan');
  });

  it('database emit/dispatch/drain are gated by the tower switch, fail-closed, pending, audited (999995)', () => {
    const root = join(__dirname, '..', '..', '..');
    const mig = readFileSync(join(root, 'apps/api/prisma/migrations/999995_automation_tower_emit_gate/migration.sql'), 'utf8');
    const mirror = readFileSync(join(root, 'db/sql/999995_automation_tower_emit_gate.sql'), 'utf8');
    expect(mirror).toBe(mig);
    // Numbering: lexicographically after the final bodies it patches
    // (999901 tower cfg, 99994 drain), before 99999/9999 catalogue.
    expect('999995_automation_tower_emit_gate' > '99994_integration_circuit_deadletter').toBe(true);
    expect('999995_automation_tower_emit_gate' > '999901_engine_priority_defaults_derive_gate').toBe(true);
    expect('999995_automation_tower_emit_gate' < '99999_arch46_upload_ai_memory').toBe(true);
    const registry = readFileSync(join(root, 'docs/reference/migration-reservations.md'), 'utf8');
    expect(registry).toContain('| 999995 | automation_tower_emit_gate | #4425');
    expect(registry).toContain('| 999901 | engine_priority_defaults_derive_gate | #4425');
    // One gate helper: tower master, automation_flows engine, and
    // unreadable tower settings all suppress, fail-closed.
    expect(mig).toContain('automation_tower_flows_gate()');
    expect(mig).toContain("'tower_master_disabled'");
    expect(mig).toContain("'automation_flows_disabled'");
    expect(mig).toContain("'tower_settings_unreadable'");
    expect(mig).toContain('EXCEPTION WHEN OTHERS');
    expect(mig).toContain("cfg -> 'engines' -> 'automation_flows' ->> 'enabled'");
    // All three doors patched in place on their stored text, never
    // rebuilt from an old copy; a missing anchor fails loudly.
    for (const door of [
      'public.automation_emit_dispatch(text,text,jsonb,text)',
      'public.automation_emit_event(text,text,jsonb,text)',
      'public.automation_outbox_drain(integer)',
    ]) expect(mig).toContain(`pg_get_functiondef('${door}'::regprocedure)`);
    expect(mig).toContain('tower gate anchor was not found');
    expect(mig).not.toContain('CREATE OR REPLACE FUNCTION automation_emit_event');
    expect(mig).not.toContain('CREATE OR REPLACE FUNCTION automation_emit_dispatch');
    expect(mig).not.toContain('CREATE OR REPLACE FUNCTION automation_outbox_drain');
    // Dispatch: suppressed before any flow fires, audited once per
    // occurrence, same suppressed/decision/reason shape as the resolver.
    expect(mig).toContain("'automation_event_suppressed'");
    expect(mig).toContain("'status', 'suppressed', 'suppressed', true");
    expect(mig).toContain("'decision', 'suppressed', 'reason', tower_gate ->> 'reason'");
    // Emit: synchronous dispatch only while the gate allows the engine;
    // suppressed with event_intake on queues the occurrence pending in
    // the one Outbox instead of firing or losing it.
    expect(mig).toContain("AND coalesce((tower_gate ->> 'allowed')::boolean, false) THEN");
    expect(mig).toContain('queue the');
    expect(mig).toContain('event queued pending');
    expect(mig).toContain("'tower_gate', tower_gate");
    // Drain: gate before the orchestration switches and the dead-letter
    // auto-replay, queued rows stay pending, suppression audited
    // (throttled), and a mid-drain flip leaves the row pending untouched
    // instead of marking it done on an empty errors list.
    expect(mig).toContain('no dead letter auto-replays');
    expect(mig).toContain("'pending', (SELECT count(*) FROM public.automation_event_outbox WHERE status = 'pending')");
    expect(mig).toContain("res ->> 'status' IN ('suppressed', 'off')");
    expect(mig).toContain('never done, never dead');
    expect(mig.indexOf("res ->> 'status' IN ('suppressed', 'off')"))
      .toBeLessThan(mig.lastIndexOf("jsonb_array_length(res -> 'errors')"));
    // Helper grants restated, PUBLIC has nothing.
    expect(mig).toContain('REVOKE ALL ON FUNCTION public.automation_tower_flows_gate() FROM PUBLIC');
  });
});
