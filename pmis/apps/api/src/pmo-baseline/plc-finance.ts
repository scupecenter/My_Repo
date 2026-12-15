/**
 * Project Life Cycle (PLC) finance tolerance rules — carrier #3914.
 *
 * #3914 owns baseline, cost matching and earned value (migrations
 * 9680-9686, 9923). PLC (#3916) owns the life-cycle template/version and
 * the per-project copy; this module is the finance contract PLC consumes
 * from #3914, never a second finance engine: variance numbers come from
 * evmAnalysis/varianceBreach in pmo-evm.rules.ts, and earned value stays
 * behind its validity gate (approved baseline + cost match) exactly as
 * docs/specs/pmo-bundle-j3-baseline-measurement.md states.
 *
 * Binding rules (Instinct notes, 2026-12-14):
 * - tolerance caps are narrowest-wins across levels, absolute and
 *   relative, whichever bites first; a locked higher cap is never
 *   loosened by a lower level (PLC-069);
 * - inside tolerance the project manager manages and reports; a forecast
 *   breach escalates BEFORE commitment; an actual breach stops anything
 *   that would increase it until a decision (PLC-070, PLC-T39); silence
 *   and timeout are never approval;
 * - splitting requests to slip under a cap is detected cumulatively;
 *   a baseline variance opens a decision and never rewrites the
 *   baseline (PLC-071, PLC-T40);
 * - a financial entry is corrected by a reversing entry, never deleted
 *   or rewritten (PLC-T47, PLC-090);
 * - AI/Ask is proposal + diff + draft only, and no write outside the
 *   system in the first release.
 *
 * This module is pure: it decides and builds records, it writes nothing.
 * The SQL doors in this carrier enforce the same rules again server-side
 * in the following waves; no migration is added here, so the 11720
 * numbering collision between #3916 and #4015 is untouched by this slice.
 */
import { evmAnalysis, varianceBreach, type EacMethod, type EvmInput } from './pmo-evm.rules';

function fail(message: string): never {
  throw new Error(`plc finance: ${message}`);
}

function finite(value: number, label: string): number {
  if (!Number.isFinite(value)) fail(`${label} must be a finite number`);
  return value;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/* ------------------------------------------------------------------ */
/* PLC-069: tolerance limits, narrowest cap wins                       */
/* ------------------------------------------------------------------ */

export const PLC_TOLERANCE_DIMENSIONS = [
  'time',
  'cost',
  'scope',
  'quality',
  'benefit',
  'risk',
] as const;
export type PlcToleranceDimension = (typeof PLC_TOLERANCE_DIMENSIONS)[number];

/** Hierarchy, highest first; project/stage/package sit within higher caps. */
export const PLC_TOLERANCE_LEVELS = [
  'system',
  'organisation',
  'portfolio',
  'project_type',
  'project',
  'stage',
  'wbs_package',
] as const;
export type PlcToleranceLevel = (typeof PLC_TOLERANCE_LEVELS)[number];

export interface PlcToleranceCap {
  level: PlcToleranceLevel;
  dimension: PlcToleranceDimension;
  /** Source label shown when a locked cap refuses a looser lower value. */
  source: string;
  /** Absolute cap in the dimension's unit (currency for cost/benefit). */
  absolute?: number | null;
  /** Relative cap, percent of the baseline value; whichever bites first. */
  relativePct?: number | null;
  /** Unit/currency the cap is expressed in; mixed units never combine. */
  unit: string;
  /** A locked cap cannot be loosened by any lower level. */
  locked?: boolean;
}

export interface PlcResolvedTolerance {
  dimension: PlcToleranceDimension;
  unit: string;
  /** Effective cap: min of every level's absolute and relative cap. */
  cap: number;
  /** Which form bit first at the binding level. */
  bindingForm: 'absolute' | 'relative';
  bindingLevel: PlcToleranceLevel;
  bindingSource: string;
  locked: boolean;
}

/**
 * Resolve the effective tolerance for one dimension. Every defined cap
 * applies: the narrowest wins, and within a cap the absolute and the
 * relative form both apply, whichever is smaller. A relative cap with
 * no baseline value is refused, never read as zero or as unlimited.
 */
export function resolvePlcTolerance(
  dimension: PlcToleranceDimension,
  caps: PlcToleranceCap[],
  baselineValue: number | null,
): PlcResolvedTolerance {
  const mine = caps.filter((c) => c.dimension === dimension);
  if (mine.length === 0) fail(`no tolerance cap defined for ${dimension}; safe default is closed`);
  const unit = mine[0]?.unit;
  let best: PlcResolvedTolerance | null = null;
  for (const cap of mine) {
    if (cap.unit !== unit) {
      fail(`tolerance unit mismatch for ${dimension}: ${cap.source} uses ${cap.unit}, expected ${unit}`);
    }
    const forms: { form: 'absolute' | 'relative'; value: number }[] = [];
    if (cap.absolute != null) {
      forms.push({ form: 'absolute', value: Math.abs(finite(cap.absolute, 'absolute cap')) });
    }
    if (cap.relativePct != null) {
      if (baselineValue === null || !Number.isFinite(baselineValue) || baselineValue === 0) {
        fail(
          `relative tolerance cap from ${cap.source} needs a non-zero baseline value; ` +
            'it is never read as zero or unlimited',
        );
      }
      forms.push({
        form: 'relative',
        value: (Math.abs(finite(cap.relativePct, 'relative cap')) / 100) * Math.abs(baselineValue),
      });
    }
    if (forms.length === 0) fail(`tolerance cap from ${cap.source} defines neither absolute nor relative`);
    for (const f of forms) {
      if (best === null || f.value < best.cap) {
        best = {
          dimension,
          unit,
          cap: r2(f.value),
          bindingForm: f.form,
          bindingLevel: cap.level,
          bindingSource: cap.source,
          locked: cap.locked === true,
        };
      }
    }
  }
  return best as PlcResolvedTolerance;
}

/**
 * A lower level may tighten a tolerance, never loosen a locked higher
 * cap. Returns the refusal naming the locking source, or null if the
 * proposed cap is allowed.
 */
export function plcToleranceLooseningRefusal(
  caps: PlcToleranceCap[],
  proposed: PlcToleranceCap,
  baselineValue: number | null,
): string | null {
  const proposedLevel = PLC_TOLERANCE_LEVELS.indexOf(proposed.level);
  const lockedHigher = caps.filter(
    (c) =>
      c.dimension === proposed.dimension &&
      c.locked === true &&
      PLC_TOLERANCE_LEVELS.indexOf(c.level) < proposedLevel,
  );
  if (lockedHigher.length === 0) return null;
  const locked = resolvePlcTolerance(proposed.dimension, lockedHigher, baselineValue);
  const mine = resolvePlcTolerance(proposed.dimension, [proposed], baselineValue);
  if (mine.cap <= locked.cap) return null;
  return (
    `${proposed.dimension} tolerance ${mine.cap} ${mine.unit} from ${proposed.source} loosens ` +
    `the locked cap ${locked.cap} ${locked.unit} from ${locked.bindingSource} (${locked.bindingLevel}); refused`
  );
}

/* ------------------------------------------------------------------ */
/* PLC-070 / PLC-T39: forecast escalates, actual stops                 */
/* ------------------------------------------------------------------ */

export type PlcCommitmentVerdict =
  | 'within_tolerance_pm_manages_and_reports'
  | 'forecast_breach_escalate_before_commitment'
  | 'actual_breach_stop_increasing_until_decision';

export interface PlcCommitmentAssessment {
  verdict: PlcCommitmentVerdict;
  dimension: PlcToleranceDimension;
  cap: number;
  unit: string;
  forecastDeviation: number;
  actualDeviation: number;
  /** True only inside tolerance; a breach is never committable silently. */
  mayCommit: boolean;
  /** Escalation target named for the decision; null inside tolerance. */
  escalateTo: string | null;
}

/**
 * Judge a proposed commitment against the resolved tolerance. Forecast
 * and actual are judged separately: a forecast breach escalates before
 * any commitment is made, an actual breach stops anything that would
 * increase it until an explicit decision. Silence or an expired
 * deadline is never approval, so neither appears as an input here.
 */
export function assessPlcCommitment(input: {
  tolerance: PlcResolvedTolerance;
  /** Deviation the commitment is forecast to reach, in the cap's unit. */
  forecastDeviation: number;
  /** Deviation already actual before this commitment. */
  actualDeviation: number;
  escalateTo: string;
}): PlcCommitmentAssessment {
  const { tolerance } = input;
  const forecast = Math.abs(finite(input.forecastDeviation, 'forecast deviation'));
  const actual = Math.abs(finite(input.actualDeviation, 'actual deviation'));
  if (!input.escalateTo.trim()) fail('an escalation target must be named before judging a commitment');
  const base = {
    dimension: tolerance.dimension,
    cap: tolerance.cap,
    unit: tolerance.unit,
    forecastDeviation: r2(forecast),
    actualDeviation: r2(actual),
  };
  if (actual > tolerance.cap) {
    return {
      ...base,
      verdict: 'actual_breach_stop_increasing_until_decision',
      mayCommit: false,
      escalateTo: input.escalateTo,
    };
  }
  if (forecast > tolerance.cap) {
    return {
      ...base,
      verdict: 'forecast_breach_escalate_before_commitment',
      mayCommit: false,
      escalateTo: input.escalateTo,
    };
  }
  return { ...base, verdict: 'within_tolerance_pm_manages_and_reports', mayCommit: true, escalateTo: null };
}

/**
 * The decision that releases an escalated commitment must be explicit,
 * by someone other than the requester, and current: an expired or
 * silent approval releases nothing.
 */
export function assertPlcEscalationDecision(input: {
  assessment: PlcCommitmentAssessment;
  decision: 'approved' | 'rejected' | 'pending' | 'timed_out' | null;
  requesterId: string;
  deciderId: string | null;
}): void {
  if (input.assessment.mayCommit) return;
  if (input.decision !== 'approved') {
    fail(
      `commitment stays blocked (${input.assessment.verdict}); ` +
        'silence, timeout and rejection are never approval',
    );
  }
  if (!input.deciderId) fail('an approving decider must be named');
  if (input.deciderId === input.requesterId) fail('the requester never approves their own escalation');
}

/* ------------------------------------------------------------------ */
/* PLC-071 / PLC-T40: anti-splitting, cumulative detection             */
/* ------------------------------------------------------------------ */

export interface PlcToleranceRequest {
  id: string;
  projectId: string;
  stageCode: string;
  wbsPackageId: string;
  dimension: PlcToleranceDimension;
  /** Signed amount in the cap's unit; detection uses magnitude. */
  amount: number;
  requesterId: string;
  purpose: string;
  /** ISO timestamp; the window is judged on request time. */
  requestedAt: string;
}

export interface PlcSplittingFinding {
  splittingDetected: boolean;
  /** Requests counted together: same project, stage, package, dimension. */
  countedRequestIds: string[];
  cumulativeAmount: number;
  cap: number;
  unit: string;
  /** Each request alone was within the cap but together they breach it. */
  eachWithinCapAlone: boolean;
}

/**
 * Detect request splitting: requests for the same project, stage, WBS
 * package and dimension inside the window are summed cumulatively, so
 * slicing one commitment into pieces under the cap is caught and
 * escalated as one breach. Requests outside the window, or for another
 * project/stage/package/dimension, are not counted together.
 */
export function detectPlcRequestSplitting(input: {
  tolerance: PlcResolvedTolerance;
  requests: PlcToleranceRequest[];
  windowDays: number;
  now: string;
}): PlcSplittingFinding {
  const now = Date.parse(input.now);
  if (!Number.isFinite(now)) fail('now must be an ISO timestamp');
  if (!(input.windowDays > 0)) fail('the cumulative window must be a positive number of days');
  const windowStart = now - input.windowDays * 24 * 60 * 60 * 1000;
  const mine = input.requests.filter((r) => r.dimension === input.tolerance.dimension);
  if (mine.length === 0) {
    return {
      splittingDetected: false,
      countedRequestIds: [],
      cumulativeAmount: 0,
      cap: input.tolerance.cap,
      unit: input.tolerance.unit,
      eachWithinCapAlone: true,
    };
  }
  const anchor = mine[0] as PlcToleranceRequest;
  const counted = mine.filter((r) => {
    const at = Date.parse(r.requestedAt);
    return (
      r.projectId === anchor.projectId &&
      r.stageCode === anchor.stageCode &&
      r.wbsPackageId === anchor.wbsPackageId &&
      Number.isFinite(at) &&
      at >= windowStart &&
      at <= now
    );
  });
  const cumulative = counted.reduce((sum, r) => sum + Math.abs(finite(r.amount, 'request amount')), 0);
  const eachWithin = counted.every((r) => Math.abs(r.amount) <= input.tolerance.cap);
  return {
    splittingDetected: counted.length > 1 && eachWithin && cumulative > input.tolerance.cap,
    countedRequestIds: counted.map((r) => r.id),
    cumulativeAmount: r2(cumulative),
    cap: input.tolerance.cap,
    unit: input.tolerance.unit,
    eachWithinCapAlone: eachWithin,
  };
}

/* ------------------------------------------------------------------ */
/* PLC-071: baseline variance opens a decision, never rewrites         */
/* ------------------------------------------------------------------ */

export interface PlcBaselineVariance {
  /** The frozen baseline version the variance is measured against. */
  baselineVersion: number;
  dimension: PlcToleranceDimension;
  planned: number;
  forecast: number;
  actual: number;
  cause: string;
  impact: string;
  correction: string;
  /** A variance always opens a decision record; it edits nothing prior. */
  opensDecision: true;
  rewritesBaseline: false;
}

/**
 * Record a variance against the baseline: planned, forecast and actual
 * stay separate, cause/impact/correction are required, and the record
 * opens a decision instead of writing over the baseline or the past.
 */
export function recordPlcBaselineVariance(input: {
  baselineVersion: number;
  dimension: PlcToleranceDimension;
  planned: number;
  forecast: number;
  actual: number;
  cause: string;
  impact: string;
  correction: string;
}): PlcBaselineVariance {
  if (!Number.isInteger(input.baselineVersion) || input.baselineVersion < 1) {
    fail('a variance is measured against a numbered frozen baseline version');
  }
  for (const [label, value] of [
    ['cause', input.cause],
    ['impact', input.impact],
    ['correction', input.correction],
  ] as const) {
    if (!value.trim()) fail(`a baseline variance needs a stated ${label}`);
  }
  return {
    baselineVersion: input.baselineVersion,
    dimension: input.dimension,
    planned: r2(finite(input.planned, 'planned')),
    forecast: r2(finite(input.forecast, 'forecast')),
    actual: r2(finite(input.actual, 'actual')),
    cause: input.cause.trim(),
    impact: input.impact.trim(),
    correction: input.correction.trim(),
    opensDecision: true,
    rewritesBaseline: false,
  };
}

/* ------------------------------------------------------------------ */
/* PLC-T47 / PLC-090: reversing entry, never delete                    */
/* ------------------------------------------------------------------ */

export interface PlcFinancialEntry {
  id: string;
  projectId: string;
  stageCode: string;
  wbsPackageId: string;
  amount: number;
  currency: string;
  kind: 'original' | 'reversal';
  /** Set on a reversal: the entry it reverses. */
  reversesEntryId?: string | null;
  /** Set once an original has been reversed; a second reversal refuses. */
  reversedByEntryId?: string | null;
}

export interface PlcReversingEntry extends PlcFinancialEntry {
  kind: 'reversal';
  reversesEntryId: string;
  reason: string;
  actorId: string;
  /** Deterministic: re-submitting the same reversal duplicates nothing. */
  idempotencyKey: string;
}

/**
 * Build the reversing entry for a financial entry. The original is
 * never deleted or rewritten: the reversal is a new entry with the
 * negated amount, the same project/stage/package/currency, a stated
 * reason and actor, and a deterministic idempotency key so a retried
 * batch reverses once. An entry already reversed, and a reversal
 * itself, cannot be reversed again.
 */
export function buildPlcReversingEntry(input: {
  original: PlcFinancialEntry;
  reversalId: string;
  reason: string;
  actorId: string;
}): PlcReversingEntry {
  const { original } = input;
  if (original.kind === 'reversal') {
    fail('a reversing entry is never reversed; post a new original entry instead');
  }
  if (original.reversedByEntryId) {
    fail(`entry ${original.id} is already reversed by ${original.reversedByEntryId}; no second reversal`);
  }
  if (!input.reason.trim()) fail('a reversal needs a stated reason');
  if (!input.actorId.trim()) fail('a reversal needs a named actor');
  if (!input.reversalId.trim() || input.reversalId === original.id) {
    fail('the reversing entry needs its own new id');
  }
  return {
    id: input.reversalId,
    projectId: original.projectId,
    stageCode: original.stageCode,
    wbsPackageId: original.wbsPackageId,
    amount: r2(-finite(original.amount, 'entry amount')),
    currency: original.currency,
    kind: 'reversal',
    reversesEntryId: original.id,
    reversedByEntryId: null,
    reason: input.reason.trim(),
    actorId: input.actorId,
    idempotencyKey: `plc-finance:reversal:${original.id}`,
  };
}

/* ------------------------------------------------------------------ */
/* EVM link: forecast cost deviation judged before commitment          */
/* ------------------------------------------------------------------ */

export interface PlcEvmToleranceAssessment {
  /** Earned value behind its gate: unavailable is never read as zero. */
  evmAvailable: boolean;
  unavailableReasons: string[];
  costVariancePct: number | null;
  scheduleVariancePct: number | null;
  varianceBreach: boolean;
  /** Forecast overrun at completion (EAC - BAC), null when unavailable. */
  forecastCostDeviation: number | null;
  assessment: PlcCommitmentAssessment | null;
}

/**
 * Judge forecast cost deviation from earned value against the cost
 * tolerance, using this carrier's own evmAnalysis. When earned value
 * is unavailable (no approved baseline, no cost match, incomplete
 * labour cost, no progress source) the result says so with reasons and
 * no commitment verdict is declared: unavailable is never within
 * tolerance by default.
 */
export function assessPlcEvmAgainstTolerance(input: {
  evm: EvmInput;
  method?: EacMethod;
  /** Reasons from pmo_evm_status; empty means earned value is valid. */
  unavailableReasons: string[];
  costTolerance: PlcResolvedTolerance;
  varianceThresholdPct: number;
  escalateTo: string;
}): PlcEvmToleranceAssessment {
  if (input.costTolerance.dimension !== 'cost') fail('earned value is judged against the cost tolerance');
  if (input.unavailableReasons.length > 0) {
    return {
      evmAvailable: false,
      unavailableReasons: [...input.unavailableReasons],
      costVariancePct: null,
      scheduleVariancePct: null,
      varianceBreach: false,
      forecastCostDeviation: null,
      assessment: null,
    };
  }
  const analysis = evmAnalysis(input.evm, input.method ?? 'cpi_spi');
  const forecastDeviation =
    analysis.estimate_at_completion === null
      ? null
      : r2(analysis.estimate_at_completion - input.evm.bac);
  const actualDeviation = r2(Math.max(0, input.evm.ac - input.evm.ev));
  return {
    evmAvailable: true,
    unavailableReasons: [],
    costVariancePct: analysis.cost_variance_pct,
    scheduleVariancePct: analysis.schedule_variance_pct,
    varianceBreach: varianceBreach(input.evm, input.varianceThresholdPct),
    forecastCostDeviation: forecastDeviation,
    assessment:
      forecastDeviation === null
        ? null
        : assessPlcCommitment({
            tolerance: input.costTolerance,
            forecastDeviation,
            actualDeviation,
            escalateTo: input.escalateTo,
          }),
  };
}

/* ------------------------------------------------------------------ */
/* AI / external guard (first release)                                 */
/* ------------------------------------------------------------------ */

/**
 * AI/Ask may propose a finance change as a diff/draft for an authorised
 * human; it never commits, approves or posts. No write outside the
 * system in the first release: external finance data is governed read.
 */
export function assertPlcFinanceWriteAllowed(input: {
  actorKind: 'human' | 'ai' | 'external_system';
  action: 'propose_draft' | 'commit' | 'approve' | 'post_entry' | 'write_external';
}): void {
  if (input.action === 'write_external') {
    fail('no write outside the system in the first release; external finance data is governed read');
  }
  if (input.actorKind !== 'human' && input.action !== 'propose_draft') {
    fail('AI/Ask and external systems propose a diff/draft only; a human commits, approves and posts');
  }
}

/* ------------------------------------------------------------------ */
/* Stored settings wiring (PLC-069/070/071 surface in this carrier)    */
/* ------------------------------------------------------------------ */

/** One cap as stored in the pmo.plc.tolerance settings (snake_case). */
export interface PlcStoredToleranceCap {
  level: PlcToleranceLevel;
  dimension: PlcToleranceDimension;
  source: string;
  absolute?: number | null;
  relative_pct?: number | null;
  unit: string;
  locked?: boolean;
}

export interface PlcToleranceSettings {
  enabled: boolean;
  escalate_to: string;
  splitting_window_days: number;
  caps: PlcStoredToleranceCap[];
}

export const PLC_TOLERANCE_SETTINGS_DEFAULT: PlcToleranceSettings = {
  enabled: false,
  escalate_to: 'portfolio_owner',
  splitting_window_days: 30,
  caps: [],
};

/** Stored caps only: a caller never supplies caps in the request body. */
export function plcStoredCaps(settings: PlcToleranceSettings): PlcToleranceCap[] {
  return (settings.caps ?? []).map((c) => ({
    level: c.level,
    dimension: c.dimension,
    source: c.source,
    absolute: c.absolute ?? null,
    relativePct: c.relative_pct ?? null,
    unit: c.unit,
    locked: c.locked === true,
  }));
}

export interface PlcToleranceAssessmentResult {
  dimension: PlcToleranceDimension;
  tolerance: PlcResolvedTolerance;
  assessment: PlcCommitmentAssessment;
  splitting: PlcSplittingFinding;
  variance: PlcBaselineVariance | null;
  /** Splitting or a breach both block a silent commitment. */
  mayCommit: boolean;
  /** Compute only: the decision itself is recorded by its own door. */
  writes: false;
}

/**
 * Judge one commitment from the stored settings: narrowest cap
 * (PLC-069), forecast escalates / actual stops (PLC-070), cumulative
 * anti-splitting inside the stored window and a variance record that
 * opens a decision without rewriting the baseline (PLC-071). Disabled
 * settings or a dimension with no stored cap refuse: the safe default
 * is closed, never unlimited.
 */
export function assessPlcToleranceFromSettings(input: {
  settings: PlcToleranceSettings;
  dimension: PlcToleranceDimension;
  baselineValue: number | null;
  forecastDeviation: number;
  actualDeviation: number;
  requests?: PlcToleranceRequest[];
  now: string;
  variance?: {
    baselineVersion: number;
    planned: number;
    forecast: number;
    actual: number;
    cause: string;
    impact: string;
    correction: string;
  } | null;
}): PlcToleranceAssessmentResult {
  if (!input.settings.enabled) {
    fail('plc tolerance settings are disabled; enable them in Settings before assessing a commitment');
  }
  const tolerance = resolvePlcTolerance(
    input.dimension,
    plcStoredCaps(input.settings),
    input.baselineValue,
  );
  const assessment = assessPlcCommitment({
    tolerance,
    forecastDeviation: input.forecastDeviation,
    actualDeviation: input.actualDeviation,
    escalateTo: input.settings.escalate_to,
  });
  const splitting = detectPlcRequestSplitting({
    tolerance,
    requests: input.requests ?? [],
    windowDays: input.settings.splitting_window_days,
    now: input.now,
  });
  const variance = input.variance
    ? recordPlcBaselineVariance({ ...input.variance, dimension: input.dimension })
    : null;
  return {
    dimension: input.dimension,
    tolerance,
    assessment,
    splitting,
    variance,
    mayCommit: assessment.mayCommit && !splitting.splittingDetected,
    writes: false,
  };
}

/* ------------------------------------------------------------------ */
/* Budget and reserve (initiation finance, carrier #3914)              */
/* ------------------------------------------------------------------ */

/**
 * One budget, one reserve model. The cost baseline is the base estimate
 * plus contingency reserve (known risks, project-manager controlled
 * within tolerance); the total budget adds management reserve (unknown
 * unknowns, released only by a governance decision). Funding is named
 * and never silently assumed. Tolerance stays the existing narrowest-cap
 * contract above; change control and programme/portfolio structures stay
 * with their own carriers and consume this contract, never a second
 * finance engine.
 */
export interface PlcBudget {
  projectRef: string;
  currency: string;
  baseEstimate: number;
  contingencyReserve: number;
  managementReserve: number;
  fundingSource: string;
  fundingAmount: number;
  committed?: number;
  actual?: number;
  forecastAtCompletion?: number | null;
  contingencyDrawn?: number;
  managementDrawn?: number;
}
export interface PlcBudgetAssessment {
  projectRef: string; currency: string;
  costBaseline: number; totalBudget: number;
  fundingAmount: number; fundingGap: number;
  committed: number; actual: number;
  forecastAtCompletion: number | null;
  forecastVariance: number | null;
  contingencyRemaining: number; managementRemaining: number;
  errors: string[];
  verdict: "within_budget" | "forecast_over_baseline" | "forecast_over_budget" | "funding_gap" | "invalid";
}
export function assessPlcBudget(b: PlcBudget): PlcBudgetAssessment {
  const errors: string[] = [];
  const nonNeg = (v: number, label: string) => {
    if (!Number.isFinite(v) || v < 0) errors.push(`${label}_invalid`);
    return Number.isFinite(v) ? v : 0;
  };
  const base = nonNeg(b.baseEstimate, "base_estimate");
  const contingency = nonNeg(b.contingencyReserve, "contingency_reserve");
  const management = nonNeg(b.managementReserve, "management_reserve");
  const funding = nonNeg(b.fundingAmount, "funding_amount");
  if (!/^[A-Z]{3}$/.test(b.currency)) errors.push("currency_invalid");
  if (b.fundingSource.trim().length < 3) errors.push("funding_source_required");
  const contingencyDrawn = nonNeg(b.contingencyDrawn ?? 0, "contingency_drawn");
  const managementDrawn = nonNeg(b.managementDrawn ?? 0, "management_drawn");
  if (contingencyDrawn > contingency) errors.push("contingency_overdrawn");
  if (managementDrawn > management) errors.push("management_reserve_overdrawn");
  const costBaseline = r2(base + contingency);
  const totalBudget = r2(costBaseline + management);
  const forecast = b.forecastAtCompletion == null ? null : r2(finite(b.forecastAtCompletion, "forecast"));
  const fundingGap = r2(Math.max(0, totalBudget - funding));
  const verdict: PlcBudgetAssessment["verdict"] = errors.length ? "invalid"
    : fundingGap > 0 ? "funding_gap"
    : forecast != null && forecast > totalBudget ? "forecast_over_budget"
    : forecast != null && forecast > costBaseline ? "forecast_over_baseline"
    : "within_budget";
  return {
    projectRef: b.projectRef, currency: b.currency, costBaseline, totalBudget,
    fundingAmount: r2(funding), fundingGap,
    committed: r2(b.committed ?? 0), actual: r2(b.actual ?? 0),
    forecastAtCompletion: forecast,
    forecastVariance: forecast == null ? null : r2(forecast - totalBudget),
    contingencyRemaining: r2(contingency - contingencyDrawn),
    managementRemaining: r2(management - managementDrawn),
    errors, verdict,
  };
}

/** Reserve drawdown: contingency inside tolerance is managed and
 * reported; management reserve, or any drawdown past the remaining
 * reserve, needs an explicit governance decision by someone other than
 * the requester. Silence and timeout are never approval. */
export function assessPlcReserveDrawdown(input: {
  budget: PlcBudget;
  reserve: "contingency" | "management";
  amount: number;
  requesterId: string;
  decision?: { decision: "approved" | "rejected" | "pending" | "timed_out"; deciderId?: string | null; reference?: string | null } | null;
  withinTolerance: boolean;
}) {
  const assessed = assessPlcBudget(input.budget);
  const remaining = input.reserve === "contingency"
    ? assessed.contingencyRemaining : assessed.managementRemaining;
  const errors: string[] = [...assessed.errors];
  if (!Number.isFinite(input.amount) || input.amount <= 0) errors.push("amount_invalid");
  if (input.amount > remaining) errors.push("reserve_insufficient");
  const needsDecision = input.reserve === "management" || !input.withinTolerance;
  let mayDraw = errors.length === 0 && !needsDecision;
  if (needsDecision && errors.length === 0) {
    const d = input.decision;
    if (!d || d.decision !== "approved") errors.push("governance_decision_required");
    else if (!d.deciderId || d.deciderId === input.requesterId) errors.push("decider_is_requester");
    else if (!(d.reference ?? "").trim()) errors.push("decision_reference_required");
    else mayDraw = true;
  }
  return {
    reserve: input.reserve, amount: r2(input.amount), remainingBefore: remaining,
    remainingAfter: mayDraw ? r2(remaining - input.amount) : remaining,
    needsGovernanceDecision: needsDecision, mayDraw, errors,
    budget: assessed,
  };
}

/* ------------------------------------------------------------------ */
/* INIT-02: Business Case financial limits and tolerance (carrier     */
/* #3914 side). The case, Charter/Mandate and roles live in #3864;    */
/* this contract judges the money: budget cap, contingency, approval  */
/* limit and cost/benefit tolerance, with sensitivity. Escalation     */
/* follows decisions 318-320: forecast breach to the lead Sponsor     */
/* before commitment, budget-cap breach to the Executive/board, and   */
/* a Controlling PMO never overrides Sponsor/board/acceptance.        */
/* ------------------------------------------------------------------ */

export interface PlcBusinessCaseFinanceInput {
  recommendedCost: number;
  recommendedBenefit: number;
  forecastCost: number;
  forecastBenefit: number;
  budgetCap: number;
  contingencyPct: number;
  approvalLimit: number;
  costTolerancePct: number;
  benefitTolerancePct: number;
  sensitivityPct: number;
  commitmentAmount: number;
}

export interface PlcBusinessCaseFinanceAssessment {
  verdict: 'within_tolerance' | 'escalate_before_commitment' | 'stop_until_decision';
  escalateTo: 'lead_sponsor' | 'executive_board' | null;
  reasons: string[];
  costDeviationPct: number | null;
  benefitDeviationPct: number | null;
  contingencyAmount: number;
  headroom: number;
  sensitivity: { downsideNet: number; baseNet: number; upsideNet: number };
  pmoControlling: { governsAbovePm: true; overridesSponsor: false; overridesBoard: false; overridesIndependentAcceptance: false };
  silenceIsApproval: false;
  writes: false;
}

export function assessPlcBusinessCaseFinance(
  input: PlcBusinessCaseFinanceInput,
): PlcBusinessCaseFinanceAssessment {
  for (const [label, v] of Object.entries(input)) finite(v, label);
  if (input.budgetCap <= 0) fail('budget cap must be positive; an unset cap is never unlimited');
  if (input.approvalLimit <= 0 || input.approvalLimit > input.budgetCap) {
    fail('approval limit must be positive and within the budget cap');
  }
  const dev = (actual: number, base: number) =>
    base > 0 ? r2((100 * (actual - base)) / base) : null;
  const costDev = dev(input.forecastCost, input.recommendedCost);
  const benDev = dev(input.forecastBenefit, input.recommendedBenefit);
  const reasons: string[] = [];
  if (input.forecastCost > input.budgetCap) reasons.push('budget_cap_breach');
  if (input.commitmentAmount > input.approvalLimit) reasons.push('approval_limit_breach');
  if (costDev !== null && costDev > input.costTolerancePct) reasons.push('cost_tolerance_breach');
  if (benDev !== null && benDev < -input.benefitTolerancePct) reasons.push('benefit_tolerance_breach');
  const p = Math.min(100, Math.max(0, input.sensitivityPct)) / 100;
  const net = (costF: number, benF: number) =>
    r2(input.recommendedBenefit * benF - input.recommendedCost * costF);
  const stop = reasons.includes('budget_cap_breach');
  return {
    verdict: stop ? 'stop_until_decision' : reasons.length ? 'escalate_before_commitment' : 'within_tolerance',
    escalateTo: stop ? 'executive_board' : reasons.length ? 'lead_sponsor' : null,
    reasons,
    costDeviationPct: costDev,
    benefitDeviationPct: benDev,
    contingencyAmount: r2((input.recommendedCost * input.contingencyPct) / 100),
    headroom: r2(input.budgetCap - input.forecastCost),
    sensitivity: { downsideNet: net(1 + p, 1 - p), baseNet: net(1, 1), upsideNet: net(1 - p, 1 + p) },
    pmoControlling: { governsAbovePm: true, overridesSponsor: false, overridesBoard: false, overridesIndependentAcceptance: false },
    silenceIsApproval: false,
    writes: false,
  };
}
