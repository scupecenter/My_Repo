import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  NON_RETRYABLE_REASONS, normalizeRule, normalizeTowerSettings, orderedEngines, pmoConnectorSeenKey,
  RETRY_RUNNER_CODES, retryableCodes, RULE_ENGINE_ADAPTERS, TOWER_DEFAULTS,
} from '../src/automation-tower/engine-adapters';
import { classifyConnector, classifyJob, healthWord, shouldNotify } from '../src/automation-tower/silent-failure';
import { JOB_REGISTRY_CODES } from '../src/jobs/job-gate';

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
      ['automation_flows', 'alert_rules', 'derive_rules', 'link_triggers']);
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
