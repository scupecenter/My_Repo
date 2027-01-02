import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/config';
import type { DbService } from '../src/db/db.service';
import { gated, JOB_REGISTRY_CODES, jobEnabled, singleOperationKey } from '../src/jobs/job-gate';

/** Report2 A1/A2 (migration 8040): process role defaults, the complete registry list and the shared gate. Pure checks, no database. */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '8040_worker_registry_complete', 'migration.sql'), 'utf8');
const migration9649 = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9649_pmo_reports', 'migration.sql'), 'utf8');
const mirror9649 = readFileSync(join(root, 'db', 'sql', '9649_pmo_reports.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '8040_worker_registry_complete.sql'), 'utf8');
const seed1097 = readFileSync(join(root, 'db', 'sql', '1097_notify_pipeline.sql'), 'utf8');
const seed99963 = readFileSync(join(root, 'db', 'sql', '999501_erp_item_mirror.sql'), 'utf8');
const seed9901 = readFileSync(join(root, 'db', 'sql', '9901_inbound_retry_policy.sql'), 'utf8');
const seed9920 = readFileSync(join(root, 'db', 'sql', '9920_engine_f_state_time_locks.sql'), 'utf8');
const seed1662 = readFileSync(join(root, 'db', 'sql', '1662_ai_retention.sql'), 'utf8');
const seed4297 = readFileSync(join(root, 'db', 'sql', '4297_automation_flows.sql'), 'utf8');
const seed9673 = readFileSync(join(root, 'db', 'sql', '9673_pmo_scheduled_ticks.sql'), 'utf8');
const seed9734 = readFileSync(join(root, 'db', 'sql', '9734_ai_ask_memory.sql'), 'utf8');
const seed9968 = readFileSync(join(root, 'db', 'sql', '9968_signed_license_protection.sql'), 'utf8');
const seed9976 = readFileSync(join(root, 'db', 'sql', '9976_client_setup_excel_registry_guard.sql'), 'utf8');
const seed99988 = readFileSync(join(root, 'db', 'sql', '99988_external_integrations_zoom.sql'), 'utf8');
const seed12234 = readFileSync(join(root, 'db', 'sql', '12234_ai_visual_inspection.sql'), 'utf8');
const seed9735 = readFileSync(join(root, 'db', 'sql', '9735_ai_semantic_index.sql'), 'utf8');
const seed99901 = readFileSync(join(root, 'db', 'sql', '99901_test2_transport_activation_pmo14.sql'), 'utf8');
const seed99991 = readFileSync(join(root, 'db', 'sql', '99991_steering_connect_bridge_guard.sql'), 'utf8');
const seed4298 = readFileSync(join(root, 'db', 'sql', '4298_automation_event_bus_order.sql'), 'utf8');
const migration9625 = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9625_external_integrations_jira_sync', 'migration.sql'), 'utf8');
const mirror9625 = readFileSync(join(root, 'db', 'sql', '9625_external_integrations_jira_sync.sql'), 'utf8');
const seed99958 = readFileSync(join(root, 'db', 'sql', '99958_automation_reliability_ops01_05.sql'), 'utf8');
const seed99966 = readFileSync(join(root, 'db', 'sql', '99966_m365_files_sharepoint_onedrive.sql'), 'utf8');
const seed12644 = readFileSync(join(root, 'db', 'sql', '12644_notifications_mobile_retention.sql'), 'utf8');
const seed99995 = readFileSync(join(root, 'db', 'sql', '99981_durable_job_queue.sql'), 'utf8');
const seed9919 = readFileSync(join(root, 'db', 'sql', '9919_manual_links_steering_proposals_absence_delegation.sql'), 'utf8');
const seed99962 = readFileSync(join(root, 'db', 'sql', '99962_automation_control_tower.sql'), 'utf8');
const seed12702 = readFileSync(join(root, 'db', 'sql', '12702_outbound_suppression_self_healing.sql'), 'utf8');
const seed99979 = readFileSync(join(root, 'db', 'sql', '99979_connector_activation_framework.sql'), 'utf8');
const seed999641 = readFileSync(join(root, 'db', 'sql', '999641_field_assignments_centralization.sql'), 'utf8');
const seed202612311101 = readFileSync(join(root, 'db', 'sql', '202612311101_int17_int16_job_registry.sql'), 'utf8');
const seed202612310605 = readFileSync(join(root, 'db', 'sql', '202612310605_pmo_gate_executions_plc_tick.sql'), 'utf8');
const seed999611 = readFileSync(join(root, 'db', 'sql', '999611_asset_register.sql'), 'utf8');
const seed12844 = readFileSync(join(root, 'db', 'sql', '12844_wh_shortage_pr.sql'), 'utf8');

const seed999698 = readFileSync(join(root, 'db', 'sql', '202701021547_otel_slo.sql'), 'utf8');
const seeded = (sql: string): string[] => {
  const block = /INSERT INTO (?:public\.)?job_registry \(code, label_en, label_ar, cadence(?:, is_active)?\) VALUES([\s\S]*?)ON CONFLICT/.exec(sql)?.[1] ?? '';
  return [...block.matchAll(/\('([a-z][a-z0-9_]*)', ?'/g)].map((m) => m[1] as string);
};

const env = (over: Record<string, string> = {}): NodeJS.ProcessEnv => ({
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://pmis_app@127.0.0.1:5432/pmis',
  LOG_HMAC_KEY: 'test-only-hmac-key-0123456789abcdef',
  TOTP_ENC_KEY: 'aa'.repeat(32),
  SHAM_CONTEXT_KEY: 'bb'.repeat(32),
  FILE_ENC_KEY: 'cc'.repeat(32),
  INTEGRATION_ENC_KEY: 'dd'.repeat(32),
  TRUST_BUNDLE_PATH: join(__dirname, 'fixtures-trust-bundle.json'),
  ...over,
});

describe('PROCESS_ROLE (Report2 A1)', () => {
  it('defaults to all (HTTP + loops), so an existing deployment is unchanged', () => {
    const c = loadConfig(env());
    expect(c.processRole).toBe('all');
    expect(c.jobsEnabled).toBe(true);
  });
  it('api serves HTTP only: no loop timers even with JOBS_ENABLED=true', () => {
    const c = loadConfig(env({ PROCESS_ROLE: 'api', JOBS_ENABLED: 'true' }));
    expect(c.processRole).toBe('api');
    expect(c.jobsEnabled).toBe(false);
  });
  it('worker runs the loops, still honouring JOBS_ENABLED=false and the test default', () => {
    expect(loadConfig(env({ PROCESS_ROLE: 'worker' })).jobsEnabled).toBe(true);
    expect(loadConfig(env({ PROCESS_ROLE: 'worker', JOBS_ENABLED: 'false' })).jobsEnabled).toBe(false);
    expect(loadConfig(env({ PROCESS_ROLE: 'worker', NODE_ENV: 'test' })).jobsEnabled).toBe(false);
  });
  it('an unknown role refuses to start', () => {
    expect(() => loadConfig(env({ PROCESS_ROLE: 'both' }))).toThrow(/PROCESS_ROLE/);
  });
  it('external channels stay off by default in every role', () => {
    for (const role of ['api', 'worker', 'all']) {
      const c = loadConfig(env({ PROCESS_ROLE: role }));
      expect(c.mail?.enabled).toBe(false);
      expect(c.webPush.enabled).toBe(false);
      expect(c.scan.mode).toBe('off');
    }
  });
});

describe('job registry completeness (Report2 A2, 8040)', () => {
  it('the migration and its db/sql mirror are byte-identical', () => {
    expect(mirror).toBe(migration);
  });
  it('999501 erp_sync seed plus 9901 inbound_retry seed plus 1097 seeds plus 8040 seeds plus the 9920 engine-F seeds plus the 1662 ai_retention seed plus the 4297 automation_flows seed plus the 9673 pmo_ticks seed plus the 9649 pmo_report_schedules seed plus the 9734 ai_ask_memory seed plus the 9735 ai_semantic seeds plus the 12234 ai_visual_retention seed plus the 9968 sales_readiness seed plus the 9976 client_setup_overdue seed plus the 99966 m365_files seed plus the 99901 ai48_triggers seed plus the 99988 zoom_sync seed plus the 99991 steering_committee seed plus the 4298 automation_event_bus seed (seeded OFF) plus the 12644 notifications_retention seed plus the 99995 durable_jobs seed plus the 9919 absence_delegation seed plus the 12702 connector_self_healing seed plus the 99958 automation_reliability seed (seeded OFF) plus the 99979 connector_maintenance seed plus the 99962 silent_failure_monitor seed plus the 9625 jira_sync seed plus the 999641 field_assignment_lifecycle seed plus the 202612310605 plc_governance/pmo_control_tower seeds plus the 999611 asset_decommission seed plus the 12844 material_replenishment seed plus the 202612311101 connector-loop seeds are exactly the canonical code list (9968 and the 9920 PMO/approval loops seeded OFF by design: wiring complete, activation is the admin decision)', () => {
    const all = [...seeded(seed99963), ...seeded(seed9901), ...seeded(seed1097), ...seeded(migration), ...seeded(seed9920), ...seeded(seed1662), ...seeded(seed4297), ...seeded(seed9673), ...seeded(migration9649), ...seeded(seed9734), ...seeded(seed9735), ...seeded(seed12234), ...seeded(seed9968), ...seeded(seed9976), ...seeded(seed99966), ...seeded(seed99988), ...seeded(seed99901), ...seeded(seed99991), ...seeded(seed4298), ...seeded(seed12644), ...seeded(seed99995), ...seeded(seed9919), ...seeded(seed12702), ...seeded(seed99958), ...seeded(seed99979), ...seeded(seed99962), ...seeded(seed999641), ...seeded(migration9625), ...seeded(seed202612310605), ...seeded(seed999611), ...seeded(seed12844), ...seeded(seed202612311101)];
  it('999501 erp_sync seed plus 9901 inbound_retry seed plus 1097 seeds plus 8040 seeds plus the 9920 engine-F seeds plus the 1662 ai_retention seed plus the 4297 automation_flows seed plus the 9673 pmo_ticks seed plus the 9649 pmo_report_schedules seed plus the 9734 ai_ask_memory seed plus the 9735 ai_semantic seeds plus the 12234 ai_visual_retention seed plus the 9968 sales_readiness seed plus the 9976 client_setup_overdue seed plus the 99966 m365_files seed plus the 99901 ai48_triggers seed plus the 99988 zoom_sync seed plus the 99991 steering_committee seed plus the 4298 automation_event_bus seed (seeded OFF) plus the 12644 notifications_retention seed plus the 99995 durable_jobs seed plus the 9919 absence_delegation seed plus the 12702 connector_self_healing seed plus the 99958 automation_reliability seed (seeded OFF) plus the 99979 connector_maintenance seed plus the 99962 silent_failure_monitor seed plus the 9625 jira_sync seed plus the 999641 field_assignment_lifecycle seed plus the 999698 slo_evaluator seed plus the 12844 material_replenishment seed are exactly the canonical code list (9968 and the 9920 PMO/approval loops seeded OFF by design: wiring complete, activation is the admin decision)', () => {
    const all = [...seeded(seed99963), ...seeded(seed9901), ...seeded(seed1097), ...seeded(migration), ...seeded(seed9920), ...seeded(seed1662), ...seeded(seed4297), ...seeded(seed9673), ...seeded(migration9649), ...seeded(seed9734), ...seeded(seed9735), ...seeded(seed12234), ...seeded(seed9968), ...seeded(seed9976), ...seeded(seed99966), ...seeded(seed99988), ...seeded(seed99901), ...seeded(seed99991), ...seeded(seed4298), ...seeded(seed12644), ...seeded(seed99995), ...seeded(seed9919), ...seeded(seed12702), ...seeded(seed99958), ...seeded(seed99979), ...seeded(seed99962), ...seeded(seed999641), ...seeded(migration9625), ...seeded(seed999698), ...seeded(seed12844)];
    // pmo_ticks is seeded by both 9673 and 9920, client_setup_overdue by both 9920 and 9976 (ON CONFLICT DO NOTHING keeps the first row),
    // and jira_sync by both 9920 (hourly/OFF placeholder) and 9625 (minutes/ON, DO UPDATE correcting it): the three expected duplicates.
    expect(all.filter((c, i) => all.indexOf(c) !== i)).toEqual(['pmo_ticks', 'client_setup_overdue', 'jira_sync']);
    expect(new Set(JOB_REGISTRY_CODES).size).toBe(JOB_REGISTRY_CODES.length);
    expect([...new Set(all)].sort()).toEqual([...JOB_REGISTRY_CODES].sort());
    expect(seeded(seed9968)).toEqual(['sales_readiness']);
    expect(seeded(seed99988)).toEqual(['zoom_sync']);
    expect(seeded(seed999698)).toEqual(['slo_evaluator']);
    expect(seed999698).toMatch(/'minutes', false\)/);
    expect(seeded(seed99958)).toEqual(['automation_reliability']);
    expect(seeded(seed99966)).toEqual(['m365_files']);
    expect(seeded(seed999641)).toEqual(['field_assignment_lifecycle']);
    expect(seeded(seed999611)).toEqual(['asset_decommission']); // 999611 REL-24, seeded OFF
    expect(seeded(seed12844)).toEqual(['material_replenishment']);
    expect(seed99958).toMatch(/'hourly', false\)/);
    expect(seed9968).toMatch(/'hourly', false\)/);
    expect(migration).toContain("'minutes'");
  });
  it('9649 seeds pmo_report_schedules and its db/sql mirror is byte-identical', () => {
    expect(mirror9649).toBe(migration9649);
    expect(seeded(migration9649)).toEqual(['pmo_report_schedules']);
  });
  it('the five passes that had no run row are registered', () => {
    for (const code of ['dashboard_snapshot', 'contractor_alerts', 'sla_escalation', 'export_schedules', 'data_reset_cooloff']) {
      expect(JOB_REGISTRY_CODES).toContain(code);
    }
  });
});

describe('job gate', () => {
  const dbWith = (on: boolean | Error, lockOk = true): DbService => ({
    client: {
      $queryRaw: async () => {
        if (on instanceof Error) throw on;
        return [{ on }];
      },
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({ $queryRaw: async () => [{ ok: lockOk }] }),
    },
  }) as unknown as DbService;

  it('asks job_enabled and honours an admin switch-off', async () => {
    expect(await jobEnabled(dbWith(true), 'mail_send')).toBe(true);
    expect(await jobEnabled(dbWith(false), 'mail_send')).toBe(false);
    let ran = 0;
    await gated(dbWith(false), 'mail_send', async () => { ran += 1; });
    await gated(dbWith(true), 'mail_send', async () => { ran += 1; });
    expect(ran).toBe(1);
  });
  it('single operation (item 18): the worker that loses the advisory lock skips the pass', async () => {
    let ran = 0;
    expect(await gated(dbWith(true, false), 'mail_send', async () => { ran += 1; })).toBe(false);
    expect(ran).toBe(0);
    expect(await gated(dbWith(true, true), 'mail_send', async () => { ran += 1; })).toBe(true);
    expect(ran).toBe(1);
    expect(singleOperationKey('mail_send')).toBe(singleOperationKey('mail_send'));
    expect(singleOperationKey('mail_send')).not.toBe(singleOperationKey('backup_check'));
  });
  it('fails open: a registry read error never stops a loop', async () => {
    expect(await jobEnabled(dbWith(new Error('db down')), 'security_alerts')).toBe(true);
  });
  it('the 9625 migration and its db/sql mirror are byte-identical', () => {
    expect(mirror9625).toBe(migration9625);
    expect(migration9625).toContain("('jira_sync', 'Jira sync tick', 'مزامنة Jira', 'minutes', true)");
    expect(migration9625).toContain("'minutes', true)");
    expect(migration9625).toContain('ON CONFLICT (code) DO UPDATE');
  });

});


