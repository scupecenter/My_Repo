/**
 * AUTO-02/03/04 automation suite settings shape (migration 12701): the one
 * declaration both sides read. The API rules merge a stored config over the
 * defaults; the web settings screen edits the same fields. Kept byte-identical
 * as a shared twin in pmis/packages/contracts/src/shared.
 */
export interface AutomationSuiteSettings {
  predictive_enabled: boolean;
  lead_hours: number[];
  sources: { ptw: boolean; hse: boolean; dlp: boolean; pmo_gate: boolean };
  channels: { in_app: boolean; teams: boolean; slack: boolean; mobile: boolean };
  gate_sla_days: number;
  approval_link_base: string;
  approval_token_hours: number;
  compliance_enabled: boolean;
  compliance_triggers: { committee: boolean; stage_gate: boolean; project_closure: boolean };
  signer_name: string;
  reconciliation_enabled: boolean;
  reconciliation_auto_fix_enabled: boolean;
  reconciliation_hour: number;
  reconciliation_timezone: string;
  jira: { enabled: boolean; base_url: string; email: string; jql: string; jira_key_field: string; erp_ref_field: string };
  erp: { enabled: boolean };
  report_channels: { teams: boolean; slack: boolean; in_app: boolean };
}
