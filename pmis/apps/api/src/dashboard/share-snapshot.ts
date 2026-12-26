/**
 * Public share-link snapshot scrub (999686, Master item 179; hardened 999688):
 * a TRUE allowlist filter applied before a snapshot is stored AND again before
 * it is served. Only the keys enumerated below survive — an unknown key is
 * dropped even when its name looks harmless, so a new upstream field (a
 * medical number, a GPS coordinate, an internal note) can never ride a public
 * snapshot by accident. This replaces the old denylist scrub, which kept every
 * key it did not recognise.
 *
 * Two shapes are allowlisted:
 *   - the dashboard/report envelope: the enumerated structural keys below
 *     (dashboard overview sections, report key/title/params/columns/groups/
 *     totals/chart, board-pack sections);
 *   - report rows: a row cell survives only when its code is declared in the
 *     snapshot's own `columns` list (the report's list columns, chosen by an
 *     admin) and that code passes the category gates. Undeclared row keys —
 *     including the row `id` the report runner stamps — are dropped, and a
 *     price/contact column is dropped from `columns`, `rows` and `sums`
 *     together unless the admin setting and the link both allow that category
 *     (allow_prices / allow_contacts, both off by default).
 *
 * The category patterns stay as a second layer over the allowlist: they gate
 * declared column codes and the enumerated price/contact keys. Internal
 * identifiers, credentials and navigation/AI affordances are never on the
 * allowlist: a public link is a read-only restricted view, with no edit,
 * search, internal navigation or Ask.
 */
export interface ShareScrubOptions {
  allowContacts: boolean;
  allowPrices: boolean;
}

/** Enumerated structural keys of a dashboard / report / board-pack snapshot. */
const ALLOWED_KEYS = new Set([
  // envelope + report run (reports.service finish())
  'key', 'title_en', 'title_ar', 'as_of', 'freshness', 'params', 'columns', 'rows',
  'truncated', 'groups', 'totals', 'chart', 'type', 'series', 'label', 'value',
  'count', 'sums', 'code', 'label_en', 'label_ar', 'kind', 'group_by', 'from', 'to',
  'board_pack', 'sections', 'section', 'report_key', 'present', 'required', 'run',
  'missing_required', 'complete', 'error', 'items', 'rank', 'adjustment',
  'schedule', 'quality', 'snags', 'delays', 'completed_work', 'compliance', 'responsiveness',
  // dashboard overview (dash_overview / Dashboard contract)
  'headline', 'meta', 'basis', 'filters', 'ref_date', 'region_id', 'cluster_code',
  'scenario', 'stream', 'view', 'project_phase', 'source', 'taken_at', 'snapshot_date',
  'snapshot_dates', 'snapshot_kinds', 'regions', 'clusters', 'streams', 'views',
  'scenarios', 'screens', 'opts', 'id', 'name', 'name_en', 'name_ar', 'en', 'ar',
  'sites', 'sites_total', 'sites_closed', 'sites_cancelled', 'active_sites',
  'sites_with_open_issue', 'progress', 'progress_pct', 'completed_pct', 'planned_pct',
  'actual_pct', 'done_pct', 'closed_pct', 'closed_pct_of_active', 'coverage_pct',
  'plan_coverage_pct', 'attributed_pct', 'unattributed_pct', 'share_pct', 'value_pct',
  'progress_vs_plan_index', 'partial_index', 'spi', 'score', 'health', 'health_score',
  'health_draft', 'health_draft_factors', 'draft', 'draft_factors', 'approved_factors',
  'components', 'contribution', 'formula_version', 'band', 'bands', 'green', 'amber',
  'milestones', 'by_milestone', 'by_milestone_detail', 'by_stage', 'by_region',
  'by_overall_status', 'by_category', 'by_gate', 'by_reason', 'by_owner',
  'stage_code', 'stream_code', 'activity_code', 'act', 'act_en', 'act_ar', 'order',
  'sort_order', 'counts', 'counts_in_project_status', 'counts_in_weight', 'total',
  'done', 'completed', 'in_progress', 'not_started', 'not_due', 'not_applicable',
  'na', 'on_hold', 'on_air', 'blocked', 'blocked_available', 'blocked_total',
  'blocked_gates_available', 'blocking_total', 'late', 'late_tasks', 'open_total',
  'open_on_time', 'open_at_risk', 'open_late', 'overdue_open', 'achieved_late',
  'completed_on_time', 'completed_late', 'on_time', 'cancelled', 'excluded',
  'baseline_missing', 'data_gap', 'plan', 'vs_plan', 'gate', 'gates', 'gate_code',
  'to_code', 'ref_code', 'site_code', 'task_code', 'task_name', 'region_name',
  'region_name_ar', 'cluster_name', 'cluster_name_ar', 'project_status',
  'central_line', 'central_items_hidden', 'manual', 'manual_items_measured',
  'manual_items_planned', 'measured', 'weight', 'weight_value', 'weight_group',
  'weight_set', 'task_weight_sum', 'task_weight_tasks', 'effective_date',
  'effective_from', 'version', 'is_active', 'status', 'state', 'kinds', 'reasons',
  'reason', 'delay', 'age_buckets', 'age_days', 'avg_age_days', 'avg_age_wd',
  'oldest_age_days', 'oldest_age_wd', 'days_late_wd', 'avg_delay_wd',
  'avg_variance_wd', 'avg_working_days', 'late_working_days', 'attributed_working_days',
  'unattributed_working_days', 'data_gap_working_days', 'period_working_days',
  'suspended_working_days', 'proposed_working_days', 'total_late_working_days',
  'overlapping_periods', 'periods_count', 'periods_supported', 'proposals_count',
  'pending_party_count', 'pending_cw_fac', 'pending_te_fac', 'final_closure',
  'pipeline', 'pipeline_variant', 'phases', 'activities', 'top_late', 'sla',
  'scorecard', 'applicable', 'available', 'rebuilt', 'on', 'since', 'date', 'due_date',
  'scope', 'scope_regions', 'overrides_excluded', 'override_flagged_count',
  'party_type', 'owner_kind', 'workflow_versions', 'region', 'site_type',
  'delivery_batch', 'created_at', 'metric',
]);

/** Price/cost keys: on the snapshot only when allowPrices (setting AND link). */
const PRICE_KEYS = new Set([
  'price', 'unit_price', 'cost', 'cost_of_delay', 'custody', 'margin', 'amount',
  'budget', 'invoice', 'payment', 'salary', 'wage', 'rate_per', 'unit_rate',
  'total_value', 'contract_value', 'advance', 'retention', 'penalty', 'penalties',
  'currency', 'total_cost', 'actual_cost', 'planned_cost', 'earned_value',
]);
/** Staff/contact keys: on the snapshot only when allowContacts (setting AND link). */
const CONTACT_KEYS = new Set([
  'contact', 'contact_name', 'contact_email', 'contact_phone', 'email', 'phone',
  'mobile', 'address', 'iban', 'bank', 'bank_account', 'passport', 'national_id',
  'employee', 'staff', 'person_name', 'display_name', 'created_by', 'updated_by',
  'owner_name', 'assignee', 'manager_name', 'party', 'suggested_party', 'period_party',
]);

const PRICE_KEY = /(price|cost|custody|margin|amount|budget|invoice|payment|salary|wage|rate_per|unit_rate|total_value|contract_value|advance|retention|penalt|currency)/i;
const CONTACT_KEY = /(contact|email|phone|mobile|address|iban|bank|passport|national_id|employee|staff|person_name|display_name|created_by|updated_by|owner_name|assignee|manager_name)/i;
const NEVER_KEY = /(password|secret|token|api_?key|authorization|cookie|session|private|user_id|actor_id|owner_key|internal_url|edit_url|delete_url|target_path|scan_path|(^|_)ask(_|$)|ai_|search_url|gps|latitude|longitude|medical|diagnos|disciplinary|personal_|date_of_birth|birth_date)/i;
const COLUMN_CODE = /^[a-z][a-z0-9_]{0,63}$/;

const MAX_DEPTH = 12;
const MAX_ARRAY = 2000;
const MAX_STRING = 20000;
const MAX_COLUMNS = 64;

/** May this key ride the snapshot under these options? (Allowlist first.) */
function keyAllowed(key: string, opts: ShareScrubOptions): boolean {
  if (NEVER_KEY.test(key)) return false;
  if (PRICE_KEYS.has(key)) return opts.allowPrices;
  if (CONTACT_KEYS.has(key)) return opts.allowContacts;
  return ALLOWED_KEYS.has(key);
}

/** May a declared report column code ride the snapshot under these options? */
function columnAllowed(code: string, opts: ShareScrubOptions): boolean {
  if (!COLUMN_CODE.test(code) || NEVER_KEY.test(code)) return false;
  // Internal identifiers are never a public cell, declared or not.
  if (code === 'id' || code.endsWith('_id')) return false;
  if (!opts.allowPrices && (PRICE_KEYS.has(code) || PRICE_KEY.test(code))) return false;
  if (!opts.allowContacts && (CONTACT_KEYS.has(code) || CONTACT_KEY.test(code))) return false;
  return true;
}

function scrubValue(value: unknown, opts: ShareScrubOptions, depth: number): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.slice(0, MAX_STRING);
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  if (depth >= MAX_DEPTH) return null;
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY).map((v) => scrubValue(v, opts, depth + 1));
  }
  if (typeof value === 'object') return scrubObject(value as Record<string, unknown>, opts, depth);
  return null;
}

function scrubObject(obj: Record<string, unknown>, opts: ShareScrubOptions, depth: number): Record<string, unknown> {
  // Declared report columns decide which row cells / sums may ride.
  let declared: Set<string> | null = null;
  if (Array.isArray(obj.columns)) {
    declared = new Set<string>();
    for (const c of obj.columns.slice(0, MAX_COLUMNS)) {
      const code = (c as Record<string, unknown> | null)?.code;
      if (typeof code === 'string' && columnAllowed(code, opts)) declared.add(code);
    }
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'columns' && declared !== null && Array.isArray(v)) {
      out.columns = v
        .slice(0, MAX_COLUMNS)
        .filter((c) => {
          const code = (c as Record<string, unknown> | null)?.code;
          return typeof code === 'string' && declared!.has(code);
        })
        .map((c) => scrubObject(c as Record<string, unknown>, opts, depth + 1));
      continue;
    }
    if (k === 'rows' && declared !== null && Array.isArray(v)) {
      out.rows = v.slice(0, MAX_ARRAY).map((row) => {
        if (row === null || typeof row !== 'object' || Array.isArray(row)) return {};
        const cells: Record<string, unknown> = {};
        for (const [ck, cv] of Object.entries(row as Record<string, unknown>)) {
          if (declared!.has(ck)) cells[ck] = scrubValue(cv, opts, depth + 2);
        }
        return cells;
      });
      continue;
    }
    if ((k === 'groups' || k === 'totals') && declared !== null) {
      out[k] = scrubSums(v, declared, opts, depth + 1);
      continue;
    }
    if (!keyAllowed(k, opts)) continue;
    // A bare `id` rides only as a small numeric code (region/stream), never a UUID.
    if (k === 'id' && typeof v !== 'number') continue;
    out[k] = scrubValue(v, opts, depth + 1);
  }
  return out;
}

/** groups/totals with `sums` restricted to the declared, category-allowed columns. */
function scrubSums(value: unknown, declared: Set<string>, opts: ShareScrubOptions, depth: number): unknown {
  if (Array.isArray(value)) return value.slice(0, MAX_ARRAY).map((v) => scrubSums(v, declared, opts, depth + 1));
  if (value === null || typeof value !== 'object') return scrubValue(value, opts, depth);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === 'sums' && v !== null && typeof v === 'object' && !Array.isArray(v)) {
      const sums: Record<string, unknown> = {};
      for (const [sk, sv] of Object.entries(v as Record<string, unknown>)) {
        if (declared.has(sk)) sums[sk] = scrubValue(sv, opts, depth + 1);
      }
      out.sums = sums;
      continue;
    }
    if (!keyAllowed(k, opts)) continue;
    out[k] = scrubSums(v, declared, opts, depth + 1);
  }
  return out;
}

/** A snapshot object guaranteed to be a plain object for storage. */
export function scrubShareSnapshotObject(value: unknown, opts: ShareScrubOptions): Record<string, unknown> {
  const scrubbed = scrubValue(value, opts, 0);
  return scrubbed !== null && typeof scrubbed === 'object' && !Array.isArray(scrubbed)
    ? (scrubbed as Record<string, unknown>)
    : { value: scrubbed };
}
