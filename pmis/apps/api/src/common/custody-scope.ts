import { Prisma } from '../generated/prisma/client';

/**
 * Custody scope (O&M 4/8, migration 999723): the ONE owning-unit visibility rule for the whole platform.
 *
 * The rule itself lives in the database (om_custody_visible and friends), where it is also applied as a
 * restrictive row-level-security policy to register_records and to every platform surface table
 * (notifications, reports / Report Center, export, rules, dashboard, QR, Warehouse, projects, automation,
 * search, audit, documents, integrations, Connect, AI/Ask). This module is the only API-side door to that rule: it builds the SQL call, it never
 * re-implements the decision, so no service can drift into a parallel copy of the scope.
 *
 * While Settings > om.custody_scope is off (the default) or in shadow mode (enforce: false) every fragment
 * below is true in the database and nothing narrows. While enforced, a row whose owning_unit is set is
 * visible only to an actor of that unit (department code plus om.custody_scope.user_units grants), to a
 * System Admin, to a background job context and to the seed path. A row with no owning unit is shared.
 */

/** Every platform surface the custody rule covers, with the table that carries its custody link. */
export const CUSTODY_SURFACES = [
  { surface: 'registers', table: 'register_records', link: 'unit' },
  { surface: 'notifications', table: 'notifications', link: 'unit' },
  { surface: 'notifications', table: 'steering_notifications', link: 'unit' },
  { surface: 'notifications', table: 'notification_decisions', link: 'unit' },
  { surface: 'reports', table: 'pmo_report_runs', link: 'unit' },
  { surface: 'reports', table: 'pmo_status_reports', link: 'unit' },
  { surface: 'report_center', table: 'report_custom_definitions', link: 'unit' },
  { surface: 'report_center', table: 'report_custom_snapshots', link: 'unit' },
  { surface: 'report_center', table: 'report_run_cache', link: 'unit' },
  { surface: 'report_center', table: 'report_catalogue_entries', link: 'unit' },
  { surface: 'export', table: 'document_export_jobs', link: 'unit' },
  { surface: 'export', table: 'connect_ediscovery_exports', link: 'unit' },
  { surface: 'export', table: 'installation_audit_exports', link: 'unit' },
  { surface: 'rules', table: 'alert_rules', link: 'unit' },
  { surface: 'rules', table: 'alert_rule_fires', link: 'alert_rule' },
  { surface: 'rules', table: 'sla_rule_sets', link: 'unit' },
  { surface: 'rules', table: 'alert_rule_runs', link: 'unit_read' },
  { surface: 'rules', table: 'contractor_rules', link: 'unit' },
  { surface: 'rules', table: 'template_task_rules', link: 'unit' },
  { surface: 'rules', table: 'sla_rules', link: 'unit' },
  { surface: 'rules', table: 'sla_rule_set_items', link: 'unit' },
  { surface: 'rules', table: 'phase_gate_rules', link: 'unit' },
  { surface: 'rules', table: 'scenario_task_rules', link: 'unit' },
  { surface: 'rules', table: 'register_definitions', link: 'unit' },
  { surface: 'rules', table: 'register_task_sources', link: 'unit' },
  { surface: 'dashboard', table: 'dashboard_share_links', link: 'unit' },
  { surface: 'qr', table: 'qr_labels', link: 'unit' },
  { surface: 'qr', table: 'qr_scan_log', link: 'unit_read' },
  { surface: 'warehouse', table: 'warehouse_items', link: 'unit' },
  { surface: 'warehouse', table: 'warehouse_serials', link: 'unit' },
  { surface: 'warehouse', table: 'warehouse_site_qty', link: 'unit' },
  { surface: 'projects', table: 'projects', link: 'unit' },
  { surface: 'projects', table: 'sites', link: 'unit' },
  { surface: 'projects', table: 'task_instances', link: 'unit' },
  { surface: 'projects', table: 'work_calendars', link: 'unit' },
  { surface: 'connect', table: 'announcements', link: 'unit' },
  { surface: 'connect', table: 'comments', link: 'unit' },
  { surface: 'connect', table: 'attachments', link: 'unit' },
  { surface: 'documents', table: 'document_files', link: 'unit' },
  { surface: 'documents', table: 'import_batches', link: 'unit' },
  { surface: 'reports', table: 'status_updates', link: 'unit' },
  { surface: 'automation', table: 'automation_flows', link: 'unit' },
  { surface: 'automation', table: 'automation_event_outbox', link: 'subject' },
  { surface: 'automation', table: 'automation_event_journal', link: 'subject' },
  { surface: 'automation', table: 'automation_flow_fires', link: 'unit' },
  { surface: 'search', table: 'search_index_entries', link: 'entity_text' },
  { surface: 'search', table: 'search_corpora', link: 'unit' },
  { surface: 'search', table: 'ai_semantic_chunks', link: 'source_text' },
  { surface: 'audit', table: 'audit_log', link: 'entity_text' },
  { surface: 'audit', table: 'audit_field_changes', link: 'entity_text' },
  { surface: 'documents', table: 'company_documents', link: 'unit' },
  { surface: 'documents', table: 'document_record_snapshots', link: 'entity' },
  { surface: 'documents', table: 'document_texts', link: 'unit' },
  { surface: 'integrations', table: 'integration_links', link: 'unit' },
  { surface: 'integrations', table: 'integration_record_refs', link: 'record' },
  { surface: 'integrations', table: 'integration_deliveries', link: 'unit' },
  { surface: 'integrations', table: 'integration_outbox', link: 'subject' },
  { surface: 'integrations', table: 'intfw_connections', link: 'unit' },
  { surface: 'connect', table: 'connect_thread_contexts', link: 'unit' },
  { surface: 'connect', table: 'connect_meetings', link: 'unit' },
  { surface: 'connect', table: 'messages', link: 'connect_thread' },
  { surface: 'ai_ask', table: 'ai_ask_sessions', link: 'unit' },
  { surface: 'ai_ask', table: 'ask_threads', link: 'unit' },
  { surface: 'ai_ask', table: 'ask_messages', link: 'ask_thread' },
  { surface: 'ai_ask', table: 'ai_cited_records', link: 'record' },
  { surface: 'ai_ask', table: 'ai_saved_answers', link: 'unit' },
  { surface: 'om', table: 'om_governance_decisions', link: 'unit' },
  { surface: 'om', table: 'custody_transfers', link: 'unit' },
  { surface: 'om', table: 'om_custody_transfers', link: 'unit' },
  { surface: 'om', table: 'handover_batches', link: 'unit' },
  { surface: 'om', table: 'handover_batch_items', link: 'unit' },
  { surface: 'om', table: 'handover_items', link: 'unit' },
  { surface: 'om', table: 'handover_dossiers', link: 'unit' },
  { surface: 'om', table: 'handover_dlp_alerts', link: 'unit_read' },
  { surface: 'om', table: 'handover_readiness', link: 'unit' },
  { surface: 'om', table: 'om_dispatches', link: 'unit' },
  { surface: 'om', table: 'om_hypercare_windows', link: 'unit' },
  { surface: 'om', table: 'om_noc_events', link: 'unit_read' },
  { surface: 'om', table: 'om_oncall_shifts', link: 'unit' },
  { surface: 'om', table: 'om_pm_plans', link: 'unit' },
  { surface: 'om', table: 'om_pm_dues', link: 'unit' },
  { surface: 'om', table: 'om_readiness_assessments', link: 'unit' },
  { surface: 'om', table: 'om_readiness_gates', link: 'unit' },
  { surface: 'om', table: 'om_runbooks', link: 'unit' },
  { surface: 'om', table: 'om_sla_measurements', link: 'unit_read' },
  { surface: 'om', table: 'om_sla_pauses', link: 'unit' },
  { surface: 'om', table: 'om_technician_skills', link: 'unit' },
  { surface: 'om', table: 'om_tickets', link: 'unit' },
  { surface: 'om', table: 'om_faults', link: 'unit' },
  { surface: 'om', table: 'om_fault_events', link: 'unit_read' },
  { surface: 'om', table: 'om_cost_lines', link: 'unit' },
  { surface: 'om', table: 'om_fac_certificates', link: 'unit' },
  { surface: 'om', table: 'om_retention_releases', link: 'unit' },
  { surface: 'om', table: 'om_metric_snapshots', link: 'unit_read' },
  { surface: 'om', table: 'om_mobile_acks', link: 'unit_read' },
  { surface: 'om', table: 'om_platform_scope', link: 'unit' },
  { surface: 'om', table: 'om_shares', link: 'unit' },
  { surface: 'om', table: 'om_site_lifecycle', link: 'unit' },
  { surface: 'om', table: 'om_site_lifecycle_events', link: 'unit_read' },
  { surface: 'om', table: 'om_field_checkins', link: 'unit_read' },
  { surface: 'om', table: 'om_workspace_events', link: 'unit_read' },
  { surface: 'om', table: 'om_workspace_lifecycle', link: 'unit' },
  { surface: 'warehouse', table: 'wh_boms', link: 'unit' },
  { surface: 'warehouse', table: 'wh_bom_lines', link: 'unit' },
  { surface: 'warehouse', table: 'warehouse_material_reconciliations', link: 'unit' },
  { surface: 'warehouse', table: 'warehouse_material_reconciliation_lines', link: 'unit' },
  { surface: 'warehouse', table: 'warehouse_spare_allocations', link: 'unit' },
  { surface: 'warehouse', table: 'warehouse_spare_transfers', link: 'unit' },
] as const;

export type CustodySurface = (typeof CUSTODY_SURFACES)[number]['surface'];

/** The shared dimensions every register record carries (migration 999723). */
export interface RegisterDimensions {
  owning_unit: string | null;
  work_type: string | null;
  cost_class: string | null;
  parent_work_order_id: string | null;
}

/** A dimension code as stored: lower-case, well-formed, or null. Mirrors om_dimension_code; display/filter only. */
export function dimensionCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(code) ? code : null;
}

const alias = (a: string): Prisma.Sql => {
  if (!/^[a-z][a-z0-9_]*$/i.test(a)) throw new Error(`custody-scope: bad table alias ${a}`);
  return Prisma.raw(a);
};

/** Custody clause for a row that carries its own owning_unit column (registers, notifications, rules, …). */
export function custodyUnitSql(a: string): Prisma.Sql {
  return Prisma.sql`om_custody_visible(${alias(a)}.owning_unit)`;
}

/** Custody clause for a register-record row (the shared registers themselves). */
export function custodyRecordSql(a: string): Prisma.Sql {
  return custodyUnitSql(a);
}

/** Custody clause for a row that links to a register entity (search index, snapshots, semantic chunks). */
export function custodyEntitySql(a: string, column = 'entity_id'): Prisma.Sql {
  if (!/^[a-z][a-z0-9_]*$/i.test(column)) throw new Error(`custody-scope: bad column ${column}`);
  return Prisma.sql`om_custody_visible_entity(${alias(a)}.${Prisma.raw(column)})`;
}

/** Custody clause for a row that links to a record version or entity id (integration refs, AI citations). */
export function custodyRecordLinkSql(a: string, column = 'record_id'): Prisma.Sql {
  if (!/^[a-z][a-z0-9_]*$/i.test(column)) throw new Error(`custody-scope: bad column ${column}`);
  return Prisma.sql`om_custody_visible_record(${alias(a)}.${Prisma.raw(column)})`;
}

/** Custody clause for an Outbox / journal subject naming register ids (automation, integrations). */
export function custodySubjectSql(a: string, column = 'subject'): Prisma.Sql {
  if (!/^[a-z][a-z0-9_]*$/i.test(column)) throw new Error(`custody-scope: bad column ${column}`);
  return Prisma.sql`om_custody_visible_subject(${alias(a)}.${Prisma.raw(column)})`;
}
