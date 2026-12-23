/**
 * Unified Document & Template Engine (item 05, migration 99990): the pure rules
 * of the one engine that fronts every register template, import, master import
 * and export. No I/O here: the lifecycle state machine, the schedule arithmetic,
 * the column-mapping / cell-cleanup wizard rules (the FR-16 import wizard,
 * rebuilt against the current tree), the preview diff summary and the complete
 * settings shape with its bounds. The service wires these rules to the existing
 * engines; nothing here re-implements a workbook, a guard or a register write.
 *
 * Template rule (standing): the system generates every template with its signed
 * identity and structure; an upload returns values only. There is no Excel
 * seed, layout or default anywhere in this engine.
 */

// ------------------------------------------------------------------ lifecycle

/** The one lifecycle every unified job walks, whichever legacy door did the work. */
export const JOB_STAGES = [
  'generated',
  'uploaded',
  'security_checked',
  'preview',
  'awaiting_approval',
  'applying',
  'applied',
  'exported',
  'rolled_back',
  'rejected',
  'failed',
] as const;
export type JobStage = (typeof JOB_STAGES)[number];

export const JOB_KINDS = ['template', 'import', 'master_import', 'export', 'scheduled_export'] as const;
export type JobKind = (typeof JOB_KINDS)[number];

/** Allowed forward moves. A stage not listed for a kind is simply never entered. */
const TRANSITIONS: Record<JobStage, readonly JobStage[]> = {
  generated: ['uploaded', 'exported', 'failed'],
  uploaded: ['security_checked', 'rejected', 'failed'],
  security_checked: ['preview', 'rejected', 'failed'],
  preview: ['awaiting_approval', 'applying', 'rejected', 'failed'],
  awaiting_approval: ['applying', 'rejected', 'failed'],
  applying: ['applied', 'rolled_back', 'failed'],
  applied: ['rolled_back', 'exported'],
  exported: [],
  rolled_back: [],
  rejected: [],
  failed: ['uploaded', 'preview'],
};

export function canTransition(from: JobStage, to: JobStage): boolean {
  return from === to || TRANSITIONS[from].includes(to);
}

export function nextStages(from: JobStage): readonly JobStage[] {
  return TRANSITIONS[from];
}

/** Terminal stages: no further move except the documented retry out of `failed`. */
export function isTerminal(stage: JobStage): boolean {
  return TRANSITIONS[stage].length === 0;
}

// ------------------------------------------------------------------ settings

export interface DocumentEngineSettings {
  enabled: boolean;
  template_generation: boolean;
  import_enabled: boolean;
  master_import_enabled: boolean;
  export_enabled: boolean;
  scheduled_exports_enabled: boolean;
  unattended_schedules: boolean;
  require_preview_before_apply: boolean;
  require_approval: boolean;
  allow_rollback: boolean;
  rollback_window_hours: number;
  mapping_wizard_enabled: boolean;
  mapping_min_score_percent: number;
  cleanup_whitespace: boolean;
  cleanup_dates: boolean;
  cleanup_lists: boolean;
  max_preview_rows: number;
  max_schedules_per_user: number;
  schedule_min_interval_hours: number;
  audit_retention_days: number;
  job_retention_days: number;
  notify_on_done: boolean;
  notify_on_failure: boolean;
}

/** Defaults keep every existing door behaving exactly as today: all on. */
export const DOCUMENT_ENGINE_DEFAULTS: DocumentEngineSettings = {
  enabled: true,
  template_generation: true,
  import_enabled: true,
  master_import_enabled: true,
  export_enabled: true,
  scheduled_exports_enabled: true,
  unattended_schedules: true,
  require_preview_before_apply: true,
  require_approval: true,
  allow_rollback: true,
  rollback_window_hours: 720,
  mapping_wizard_enabled: true,
  mapping_min_score_percent: 72,
  cleanup_whitespace: true,
  cleanup_dates: true,
  cleanup_lists: true,
  max_preview_rows: 200,
  max_schedules_per_user: 50,
  schedule_min_interval_hours: 1,
  audit_retention_days: 365,
  job_retention_days: 180,
  notify_on_done: true,
  notify_on_failure: true,
};

export const DOCUMENT_ENGINE_BOUNDS: Record<string, [number, number]> = {
  rollback_window_hours: [1, 8760],
  mapping_min_score_percent: [50, 100],
  max_preview_rows: [1, 1000],
  max_schedules_per_user: [1, 500],
  schedule_min_interval_hours: [1, 720],
  audit_retention_days: [30, 3650],
  job_retention_days: [7, 3650],
};

const BOOL_KEYS = [
  'enabled', 'template_generation', 'import_enabled', 'master_import_enabled', 'export_enabled',
  'scheduled_exports_enabled', 'unattended_schedules', 'require_preview_before_apply', 'require_approval',
  'allow_rollback', 'mapping_wizard_enabled', 'cleanup_whitespace', 'cleanup_dates', 'cleanup_lists',
  'notify_on_done', 'notify_on_failure',
] as const;

/** Effective settings: stored values over defaults, numbers clamped to bounds. */
export function normalizeDocumentEngineSettings(raw: unknown): DocumentEngineSettings {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: DocumentEngineSettings = { ...DOCUMENT_ENGINE_DEFAULTS };
  for (const k of BOOL_KEYS) if (typeof src[k] === 'boolean') out[k] = src[k];
  for (const [k, [lo, hi]] of Object.entries(DOCUMENT_ENGINE_BOUNDS)) {
    const n = src[k];
    if (typeof n === 'number' && Number.isFinite(n)) {
      (out as unknown as Record<string, number>)[k] = Math.min(hi, Math.max(lo, Math.trunc(n)));
    }
  }
  return out;
}

// ------------------------------------------------------------------ schedules

export const SCHEDULE_CADENCES = ['daily', 'weekly', 'monthly'] as const;
export type ScheduleCadence = (typeof SCHEDULE_CADENCES)[number];

export interface ScheduleRule {
  cadence: ScheduleCadence;
  /** 0-23, in the schedule timezone. */
  hour: number;
  minute: number;
  /** 0=Sunday..6=Saturday, weekly only. */
  weekday?: number;
  /** 1-28, monthly only (28 keeps every month valid). */
  month_day?: number;
  /** Minutes east of UTC (Libya = 120). */
  tz_offset_minutes: number;
}

/**
 * The next run strictly after `from`. Computed in the schedule timezone by
 * shifting to a wall-clock frame, stepping whole days, and shifting back, so
 * the answer is exact for fixed-offset zones (the installation timezone).
 */
export function nextRun(rule: ScheduleRule, from: Date): Date {
  const offsetMs = rule.tz_offset_minutes * 60_000;
  const wall = new Date(from.getTime() + offsetMs);
  const candidate = new Date(Date.UTC(
    wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(), rule.hour, rule.minute, 0, 0,
  ));
  const matches = (d: Date): boolean => {
    if (rule.cadence === 'weekly') return d.getUTCDay() === (rule.weekday ?? 1);
    if (rule.cadence === 'monthly') return d.getUTCDate() === (rule.month_day ?? 1);
    return true;
  };
  // At most 62 day-steps cover a monthly rule from any start.
  for (let i = 0; i < 62; i += 1) {
    const real = new Date(candidate.getTime() - offsetMs);
    if (matches(candidate) && real.getTime() > from.getTime()) return real;
    candidate.setUTCDate(candidate.getUTCDate() + 1);
  }
  throw new Error('schedule rule has no next run');
}

/** Whole hours between two runs of the rule, for the minimum-interval setting. */
export function scheduleIntervalHours(rule: ScheduleRule, from: Date): number {
  const first = nextRun(rule, from);
  const second = nextRun(rule, first);
  return (second.getTime() - first.getTime()) / 3_600_000;
}

// ------------------------------------------------------- mapping wizard (FR-16)

export interface WizardColumn {
  code: string;
  header: string;
  type: string;
  options?: string[];
}

export type MapHow = 'exact' | 'alias' | 'similar';
export interface ColumnMatch {
  code: string;
  header: string;
  source: number | null;
  source_header: string | null;
  how: MapHow | null;
  score: number;
}

/** Fold a header for comparison: case, spacing, punctuation and Arabic marks. */
export function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯؐ-ًؚ-ٰٟۖ-ۭ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9؀-ۿ]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Similarity 0..1: token overlap blended with a longest-common-subsequence ratio. */
export function likeness(a: string, b: string): number {
  const x = fold(a);
  const y = fold(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const xt = new Set(x.split(' '));
  const yt = new Set(y.split(' '));
  const shared = [...xt].filter((t) => yt.has(t)).length;
  const tokenScore = shared / Math.max(xt.size, yt.size);
  // LCS over characters, bounded: headers are short.
  const m = x.length;
  const n = y.length;
  let prev = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= m; i += 1) {
    const cur = new Array<number>(n + 1).fill(0);
    for (let j = 1; j <= n; j += 1) {
      cur[j] = x[i - 1] === y[j - 1] ? prev[j - 1]! + 1 : Math.max(prev[j]!, cur[j - 1]!);
    }
    prev = cur;
  }
  const lcsScore = prev[n]! / Math.max(m, n);
  return Math.round((0.5 * tokenScore + 0.5 * lcsScore) * 1000) / 1000;
}

/**
 * Match source headers to template columns: exact folded header first, then a
 * known alias, then the best similar header at or above `minScore`. Each source
 * column is used at most once; unmatched template columns answer source null.
 */
export function mapColumns(
  cols: readonly WizardColumn[],
  sourceHeaders: readonly string[],
  aliasesByCode: ReadonlyMap<string, readonly string[]>,
  minScore = 0.72,
): ColumnMatch[] {
  const used = new Set<number>();
  const foldedSources = sourceHeaders.map((h) => fold(h));
  const take = (idx: number): boolean => {
    if (used.has(idx)) return false;
    used.add(idx);
    return true;
  };
  const out: ColumnMatch[] = cols.map((c) => ({
    code: c.code, header: c.header, source: null, source_header: null, how: null, score: 0,
  }));
  // Pass 1: exact. Pass 2: alias. Pass 3: similar, best score first.
  cols.forEach((c, i) => {
    const idx = foldedSources.findIndex((h, j) => h === fold(c.header) && !used.has(j));
    if (idx >= 0 && take(idx)) Object.assign(out[i]!, { source: idx, source_header: sourceHeaders[idx], how: 'exact', score: 1 });
  });
  cols.forEach((c, i) => {
    if (out[i]!.source !== null) return;
    for (const alias of aliasesByCode.get(c.code) ?? []) {
      const idx = foldedSources.findIndex((h, j) => h === fold(alias) && !used.has(j));
      if (idx >= 0 && take(idx)) {
        Object.assign(out[i]!, { source: idx, source_header: sourceHeaders[idx], how: 'alias', score: 1 });
        break;
      }
    }
  });
  const similar: { i: number; j: number; score: number }[] = [];
  cols.forEach((c, i) => {
    if (out[i]!.source !== null) return;
    sourceHeaders.forEach((h, j) => {
      if (used.has(j)) return;
      const score = likeness(c.header, h);
      if (score >= minScore) similar.push({ i, j, score });
    });
  });
  similar.sort((a, b) => b.score - a.score);
  for (const s of similar) {
    if (out[s.i]!.source !== null || used.has(s.j)) continue;
    take(s.j);
    Object.assign(out[s.i]!, { source: s.j, source_header: sourceHeaders[s.j], how: 'similar', score: s.score });
  }
  return out;
}

export type FixKind = 'whitespace' | 'date' | 'number' | 'yes_no' | 'list';
export interface CellFix { kind: FixKind; before: string; after: string }
export interface CleanedCell { value: unknown; fixes: CellFix[]; unmatched: boolean }
export interface CleanOptions { whitespace: boolean; dates: boolean; lists: boolean }

/** Parse a day written as YYYY-MM-DD, DD/MM/YYYY or DD-MM-YYYY; null otherwise. */
export function parseDay(text: string): string | null {
  const t = text.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return isoDay(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(t);
  if (m) return isoDay(Number(m[3]), Number(m[2]), Number(m[1]));
  return null;
}
function isoDay(y: number, mo: number, d: number): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/** The closest list options for an unmatched value, best first. */
export function closestOptions(value: string, options: readonly string[], n = 3): { option: string; score: number }[] {
  return options
    .map((option) => ({ option, score: likeness(value, option) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, n);
}

/**
 * Clean one cell for preview: whitespace, date and number shapes, yes/no and
 * list matching. The preview reports every fix; the stored import still runs
 * the existing guarded pipeline, so a fix here never writes by itself.
 */
export function cleanCell(col: WizardColumn, raw: unknown, opts: CleanOptions): CleanedCell {
  const fixes: CellFix[] = [];
  if (raw === null || raw === undefined || raw === '') return { value: null, fixes, unmatched: false };
  let text = String(raw);
  if (opts.whitespace) {
    const cleaned = text.replace(/\s+/g, ' ').trim();
    if (cleaned !== text) fixes.push({ kind: 'whitespace', before: text, after: cleaned });
    text = cleaned;
  }
  const type = col.type.toLowerCase();
  if (type.includes('date') && opts.dates) {
    const day = parseDay(text);
    if (day) {
      if (day !== text) fixes.push({ kind: 'date', before: text, after: day });
      return { value: day, fixes, unmatched: false };
    }
    return { value: text, fixes, unmatched: true };
  }
  if (type.includes('number') || type.includes('int') || type.includes('decimal')) {
    const num = Number(text.replace(/[,\s]/g, ''));
    if (Number.isFinite(num)) {
      if (String(num) !== text) fixes.push({ kind: 'number', before: text, after: String(num) });
      return { value: num, fixes, unmatched: false };
    }
    return { value: text, fixes, unmatched: true };
  }
  if (type.includes('bool') || type.includes('yes')) {
    const f = fold(text);
    if (['yes', 'y', 'true', '1', 'نعم'].includes(f)) return { value: true, fixes: f === text ? fixes : [...fixes, { kind: 'yes_no', before: text, after: 'yes' }], unmatched: false };
    if (['no', 'n', 'false', '0', 'لا'].includes(f)) return { value: false, fixes: f === text ? fixes : [...fixes, { kind: 'yes_no', before: text, after: 'no' }], unmatched: false };
    return { value: text, fixes, unmatched: true };
  }
  if (col.options?.length && opts.lists) {
    const exact = col.options.find((o) => fold(o) === fold(text));
    if (exact) {
      if (exact !== text) fixes.push({ kind: 'list', before: text, after: exact });
      return { value: exact, fixes, unmatched: false };
    }
    return { value: text, fixes, unmatched: true };
  }
  return { value: text, fixes, unmatched: false };
}

// ------------------------------------------------------------------ preview diff

export interface DiffSummary {
  rows: number;
  create: number;
  update: number;
  unchanged: number;
  skip: number;
  error: number;
  changed_cells: number;
}

/** Summarise staged preview rows (action + per-cell before/after) for the diff screen. */
export function summarizeDiff(rows: readonly Record<string, unknown>[]): DiffSummary {
  const out: DiffSummary = { rows: rows.length, create: 0, update: 0, unchanged: 0, skip: 0, error: 0, changed_cells: 0 };
  for (const r of rows) {
    const action = String(r.action ?? r.status ?? '');
    if (action === 'create' || action === 'new') out.create += 1;
    else if (action === 'update' || action === 'changed') out.update += 1;
    else if (action === 'unchanged' || action === 'same') out.unchanged += 1;
    else if (action === 'skip' || action === 'skipped' || action === 'rejected') out.skip += 1;
    else if (action === 'error' || action === 'invalid') out.error += 1;
    const cells = r.cells ?? r.changes ?? r.diff;
    if (Array.isArray(cells)) {
      out.changed_cells += cells.filter((c) => {
        if (!c || typeof c !== 'object') return false;
        const cell = c as Record<string, unknown>;
        return cell.changed === true || ('before' in cell && 'after' in cell && cell.before !== cell.after);
      }).length;
    }
  }
  return out;
}

// ------------------------------------------------------------------ catalogue

/** Every pre-existing door the unified engine fronts; none is removed or renamed. */
export const LEGACY_DOORS = [
  { key: 'templates', route: '/templates', role: 'register template catalogue and system-generated download' },
  { key: 'import_batches', route: '/import-batches', role: 'staged upload, preview diff, submit, decisions, undo' },
  { key: 'master_import', route: '/master-import', role: 'legacy Master comparison runs, diffs and apply' },
  { key: 'template_mapping', route: '/template-mapping', role: 'template mapping, import aliases and intake queue' },
  { key: 'engines', route: '/engines', role: 'import profiles, paste preview, column mapping, template kinds and render' },
  { key: 'exports', route: '/exports', role: 'the one export door: kinds, start, jobs, download' },
  { key: 'pmo_exports', route: '/pmo/exports', role: 'PMO site package and bulk export kinds' },
  { key: 'export_schedules', route: '/exports/schedules', role: 'scheduled Master/report exports with recipients' },
] as const;
