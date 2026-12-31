/**
 * The ready reports of the Report Center (spec docs/plans/2026-11-28-report-center.md). The catalogue is code, not a table: a ready report names the register it
 * reads (through RegistersService.listRecords, the same read path and grants as the register screen), the way it groups and its default look. Settings can hide
 * a report (step 5); a report whose register the caller may not view is not offered.
 */
export type ReportGroup = 'projects' | 'procurement' | 'quality' | 'risk' | 'warehouse' | 'finance' | 'equipment';

export type ReportBy = 'state' | 'region' | 'record_type' | 'site_code';

export interface ReportDef {
  key: string;
  register: string;
  /** A report that is not a register read: the company ranking reads the scoring engine (K5),
   *  the board pack assembles existing ready reports (board-pack.rules). */
  source?: 'company_score' | 'sites' | 'pmo_metrics' | 'board_pack' | 'trust_keys' | 'ncr_report' | 'work_order_summary';
  /** The real definition version a run may pin to (built-ins are version 1;
   *  an admin catalogue entry carries its own stored version). */
  definition_version?: number;
  group: ReportGroup;
  title_en: string;
  title_ar: string;
  /** Rows are grouped by this column unless the caller picks another. */
  group_by: ReportBy;
  /** Display the first look as one of these (the caller can switch). */
  default_view: 'table' | 'grouped' | 'chart' | 'cards';
}

export const REPORT_GROUPS: Record<ReportGroup, [string, string]> = {
  projects: ['Projects', 'المشاريع'],
  procurement: ['Procurement', 'المشتريات'],
  quality: ['Quality and issues', 'الجودة والمشاكل'],
  risk: ['Risks and permits', 'المخاطر والتصاريح'],
  warehouse: ['Warehouse', 'المخزن'],
  finance: ['Finance', 'المالية'],
  equipment: ['Tools and equipment', 'الأدوات والمعدات'],
};

export const REPORTS: readonly ReportDef[] = [
  { key: 'contractor_ranking', register: 'contractors', source: 'company_score', group: 'projects', title_en: 'Contractor and company ranking', title_ar: 'ترتيب المقاولين والشركات', group_by: 'state', default_view: 'table' },
  { key: 'site_portfolio', register: 'sites', source: 'sites', group: 'projects', title_en: 'Site portfolio (projects and sites)', title_ar: 'محفظة المواقع (المشاريع والمواقع)', group_by: 'state', default_view: 'grouped' },
  { key: 'pmo_metrics', register: 'pmo_metrics', source: 'pmo_metrics', group: 'projects', title_en: 'PMO metrics (metrics dictionary)', title_ar: 'مقاييس PMO (قاموس المقاييس)', group_by: 'state', default_view: 'table' },
  { key: 'board_pack', register: 'board_pack', source: 'board_pack', group: 'projects', title_en: 'Board pack', title_ar: 'حزمة مجلس الإدارة', group_by: 'state', default_view: 'cards' },
  { key: 'procurement_status', register: 'procurement', group: 'procurement', title_en: 'Procurement status', title_ar: 'حالة المشتريات', group_by: 'state', default_view: 'grouped' },
  { key: 'issues_overview', register: 'issues', group: 'quality', title_en: 'Issues overview', title_ar: 'نظرة عامة على المشاكل', group_by: 'state', default_view: 'chart' },
  { key: 'quality_inspections', register: 'quality', group: 'quality', title_en: 'Quality inspections', title_ar: 'فحوصات الجودة', group_by: 'state', default_view: 'grouped' },
  { key: 'risk_register', register: 'risks', group: 'risk', title_en: 'Risk register', title_ar: 'سجل المخاطر', group_by: 'state', default_view: 'grouped' },
  { key: 'permits_hse', register: 'permits_hse', group: 'risk', title_en: 'Permits and HSE', title_ar: 'التصاريح والسلامة', group_by: 'region', default_view: 'grouped' },
  { key: 'warehouse_stock', register: 'warehouse', group: 'warehouse', title_en: 'Warehouse by region', title_ar: 'المخزن حسب المنطقة', group_by: 'region', default_view: 'grouped' },
  { key: 'equipment_status', register: 'tools_equipment', group: 'equipment', title_en: 'Tools and equipment', title_ar: 'الأدوات والمعدات', group_by: 'state', default_view: 'grouped' },
  { key: 'invoices_overview', register: 'invoices', group: 'finance', title_en: 'Invoices', title_ar: 'الفواتير', group_by: 'state', default_view: 'grouped' },
  { key: 'trust_keys', register: 'trust_keys', source: 'trust_keys', group: 'quality', title_en: 'KMS/HSM key registry and rotation', title_ar: 'سجل مفاتيح KMS/HSM وتدويرها', group_by: 'state', default_view: 'table' },
  { key: 'advances_overview', register: 'financial_advances', group: 'finance', title_en: 'Financial advances', title_ar: 'السلف المالية', group_by: 'state', default_view: 'grouped' },
  // DOM-29: the computed summaries are Report Center sources, read through
  // the same RegistersService doors as the register strips and dashboard cards.
  { key: 'ncr_report', register: 'quality', source: 'ncr_report', group: 'quality', title_en: 'NCR report (open, overdue, repeat)', title_ar: 'تقرير عدم المطابقة (مفتوح، متأخر، متكرر)', group_by: 'state', default_view: 'table' },
  { key: 'work_order_summary', register: 'corrective_work_orders', source: 'work_order_summary', group: 'quality', title_en: 'Corrective work order summary', title_ar: 'ملخص أوامر العمل التصحيحية', group_by: 'state', default_view: 'cards' },
];

export const reportByKey = (key: string): ReportDef | undefined => REPORTS.find((r) => r.key === key);

/**
 * The one source index of the Report Center: every ready report is a
 * definition in this catalogue, keyed by `report_key` — the same key the
 * delivery register, schedules, subscriptions and alerts carry. User-built
 * reports are definitions in saved_views, keyed by id; folders, tags,
 * templates, calculated fields and drill state attach to that id, and
 * per-user layouts/designs are presentation over a definition, never a
 * second definition store. `source_kind` names the engine a definition
 * reads through (a register read, the scoring engine, the sites rollup or
 * the metrics dictionary), never a private query.
 */
export type ReportSourceKind = 'register' | 'company_score' | 'sites' | 'pmo_metrics' | 'board_pack' | 'trust_keys' | 'ncr_report' | 'work_order_summary';
export const sourceKindOf = (r: ReportDef): ReportSourceKind => r.source ?? 'register';
