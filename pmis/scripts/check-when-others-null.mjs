#!/usr/bin/env node
// DOM-03 CI rule: no NEW `WHEN OTHERS THEN NULL` in db/sql. A handler that
// swallows an error must log it (pmo_automation_error_log) and report a
// partial status. Counts below are the pre-DOM-03 baseline per file;
// a file may only go down, never up. New files must be 0.
// Usage: node scripts/check-when-others-null.mjs [repo-root]
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] ?? '.';
const sqlDir = join(root, 'db/sql');
const BASELINE = new Map(Object.entries({
  "054_p9_logs_mail.sql": 1,
  "0896_report_scheduling.sql": 2,
  "11712_report_calendar_subscriptions.sql": 1,
  "11987_api_perf_measurement.sql": 2,
  "12234_ai_visual_inspection.sql": 1,
  "12701_auto02_04_automation_suite.sql": 1,
  "12711_governance_roles_seed.sql": 1,
  "1841_bi_dataset_changed_event.sql": 1,
  "1842_bi_tombstones.sql": 1,
  "202612310602_pmo_control_tower_scan.sql": 3,
  "202612310604_pmo_spi_value_control_registry.sql": 4,
  "202612310701_pmo_demand_force_copy.sql": 1,
  "202612310703_wbs_templates_content_vendor.sql": 1,
  "202612310704_milestone_ledger_launch_cards.sql": 1,
  "202612310705_settings_health_job_gate_presets.sql": 1,
  "202612310706_pmo_settings_tail_closure.sql": 1,
  "202612311103_int06_itsm.sql": 1,
  "202612311105_int08_ai_visual_run.sql": 1,
  "8108_outbound_catalog_complete.sql": 1,
  "8110_mail_record_context.sql": 1,
  "8111_outbound_record_event_literals.sql": 1,
  "860_record_event_webhooks.sql": 1,
  "9372_client_error_settings_complete.sql": 1,
  "9405_record_event_webhooks_array_append.sql": 1,
  "9416_attendance.sql": 3,
  "9418_attendance_approvals.sql": 1,
  "9632_sso_oidc_saml_scim.sql": 2,
  "9633_sso_identity_completion.sql": 1,
  "9634_sso_identity_gaps.sql": 3,
  "9670_pmo_demand_path.sql": 1,
  "9671_pmo_gate_delivery.sql": 1,
  "9693_pmo_monte_carlo.sql": 1,
  "9957_attendance_field_link.sql": 1,
  "9968_signed_license_protection.sql": 1,
  "999711_centralization_demix_field_acceptance.sql": 1
}));

const re = /WHEN\s+OTHERS\s+THEN\s+NULL/gi;
const failures = [];
for (const f of readdirSync(sqlDir).filter((x) => x.endsWith('.sql'))) {
  const n = (readFileSync(join(sqlDir, f), 'utf8').match(re) ?? []).length;
  const allowed = BASELINE.get(f) ?? 0;
  if (n > allowed) failures.push(`${f}: ${n} WHEN OTHERS THEN NULL (baseline ${allowed})`);
}
if (failures.length) {
  console.error('DOM-03 hidden-error handlers:\n' + failures.join('\n'));
  process.exit(1);
}
console.log('when-others-null check: no new hidden-error handlers');
