import { z } from "zod";

/**
 * PMO bundle J-3 (migrations 9680-9686): the baseline and measurement API (chosen writer with
 * cut-off date, cost matching and the earned-value gate, financial periods, the "unavailable"
 * state, the timesheet actuals feed, the shared scenario identity, settings and counters).
 * Every write carries a reason (3 to 500 characters) and goes through a guarded database writer
 * (System Admin, audited); approve, cost matching and period close additionally require a fresh
 * step-up (401 step_up_required otherwise). Earned value is never a misleading zero: when its
 * inputs are missing the status is 'unavailable' with reasons, and the operational progress keeps
 * running beside it. No fixed limit anywhere: versions, entries, periods and scenarios are
 * unbounded, and the rollup takes any number of project ids.
 */

export const reasonSchema = z.string().trim().min(3).max(500);
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const uuidSchema = z.string().uuid();
const currencySchema = z.string().regex(/^[A-Z]{3}$/);

export const createDraftSchema = z
  .object({
    reason: reasonSchema,
    label: z.string().trim().min(1).max(120),
    cut_off_date: dateSchema.nullable().optional(),
    project_id: uuidSchema.nullable().optional(),
    seed: z.enum(["latest_approved", "proposal"]).optional(),
  })
  .strict();

export const entrySaveSchema = z
  .object({
    reason: reasonSchema,
    site_id: uuidSchema,
    milestone_code: z.string().regex(/^MS(10|[1-9])$/),
    baseline_date: dateSchema.nullable(),
  })
  .strict();

export const approveSchema = z
  .object({ reason: reasonSchema, cut_off_date: dateSchema.nullable().optional() })
  .strict();

export const costSaveSchema = z
  .object({
    reason: reasonSchema,
    site_id: uuidSchema,
    currency: currencySchema,
    planned_cost: z.number().min(0).max(1_000_000_000_000),
  })
  .strict();

export const matchSchema = z.object({ reason: reasonSchema }).strict();

export const periodSaveSchema = z
  .object({
    reason: reasonSchema,
    code: z.string().regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/),
    label: z.string().trim().min(1).max(120),
    start_date: dateSchema,
    end_date: dateSchema,
    currency: currencySchema,
  })
  .strict();

export const closeSchema = z.object({ reason: reasonSchema }).strict();

export const rateSaveSchema = z
  .object({
    reason: reasonSchema,
    person_id: uuidSchema,
    hourly_rate: z.number().min(0).max(100000),
    currency: currencySchema,
  })
  .strict();

export const scenarioCreateSchema = z
  .object({
    reason: reasonSchema,
    code: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/),
    kind: z.enum(["funding", "capacity", "schedule", "combined", "monte_carlo"]),
    label: z.string().trim().min(1).max(120),
  })
  .strict();

export const scenarioLinkSchema = z
  .object({
    reason: reasonSchema,
    source_kind: z.enum(["funding", "capacity", "schedule", "simulation", "monte_carlo", "portfolio", "roadmap"]),
    source_id: z.string().trim().min(1).max(200),
  })
  .strict();

export const scenarioStatusSchema = z
  .object({ reason: reasonSchema, status: z.enum(["active", "archived"]) })
  .strict();

export const rollupSchema = z
  .object({ project_ids: z.array(uuidSchema).nullable() })
  .strict();

export const periodMatchQuerySchema = z
  .object({ date: dateSchema, currency: currencySchema })
  .strict();

// --------------------------------------------------------------------------- responses
const nullableNumber = z.number().nullable();
const nullableString = z.string().nullable();

const baselineEntrySchema = z
  .object({
    site_id: z.string(),
    region_id: z.number().int(),
    milestone_code: z.string(),
    baseline_date: nullableString,
    planned_start: nullableString,
  })
  .strict();

const baselineCostSchema = z
  .object({ site_id: z.string(), currency: z.string(), planned_cost: z.number() })
  .strict();

const baselineMatchSchema = z
  .object({
    site_id: z.string(),
    currency: z.string(),
    period_id: nullableString,
    planned_cost: z.number(),
    actual_cost: nullableNumber,
    variance: nullableNumber,
    labour_cost_complete: z.boolean(),
    matched_at: z.string(),
  })
  .strict();

export const baselineVersionSchema = z
  .object({
    id: z.string(),
    version: z.number().int(),
    label: nullableString,
    status: z.enum(["draft", "approved", "superseded"]),
    cut_off_date: nullableString,
    project_id: nullableString,
    approved_by: nullableString,
    approved_at: nullableString,
    created_at: z.string(),
    entries: z.array(baselineEntrySchema),
    costs: z.array(baselineCostSchema),
    matches: z.array(baselineMatchSchema),
    can_write: z.boolean(),
  })
  .strict();

const baselineVersionSummarySchema = z
  .object({
    id: z.string(),
    version: z.number().int(),
    label: nullableString,
    status: z.enum(["draft", "approved", "superseded"]),
    cut_off_date: nullableString,
    project_id: nullableString,
    approved_by: nullableString,
    approved_at: nullableString,
    created_at: z.string(),
    entries: z.number().int(),
    sites: z.number().int(),
  })
  .strict();

export const baselineVersionsResponseSchema = z
  .object({ items: z.array(baselineVersionSummarySchema), can_write: z.boolean() })
  .strict();

const evmCurrencySchema = z
  .object({
    currency: z.string(),
    status: z.enum(["valid", "unavailable"]),
    planned: z.number(),
    earned: nullableNumber,
    actual: nullableNumber,
    cpi: nullableNumber,
    spi: nullableNumber,
    eac: nullableNumber,
    vac: nullableNumber,
    period_id: nullableString,
    match: z.enum(["stored", "live", "missing"]),
  })
  .strict();

export const evmStatusSchema = z
  .object({
    site_id: z.string(),
    status: z.enum(["valid", "unavailable"]),
    reasons: z.array(z.string()),
    warnings: z.array(z.string()),
    baseline_version_id: nullableString,
    cut_off_date: nullableString,
    period_id: nullableString,
    currency: nullableString,
    planned: nullableNumber,
    earned: nullableNumber,
    actual: nullableNumber,
    cpi: nullableNumber,
    spi: nullableNumber,
    eac: nullableNumber,
    vac: nullableNumber,
    progress_pct: nullableNumber,
    as_of: z.string(),
    currencies: z.array(evmCurrencySchema),
  })
  .strict();

export const evmAvailabilitySchema = z
  .object({
    site_id: z.string(),
    status: z.enum(["valid", "unavailable"]),
    reasons: z.array(z.string()),
    warnings: z.array(z.string()),
    baseline_version_id: nullableString,
    cut_off_date: nullableString,
    as_of: z.string(),
  })
  .strict();

export const taskProgressSchema = z
  .object({
    site_id: z.string(),
    total: z.number().int(),
    done: z.number().int(),
    progress_pct: nullableNumber,
    reason: nullableString,
    as_of: z.string(),
  })
  .strict();

const actualsTaskSchema = z
  .object({
    task_id: z.string(),
    task_code: z.string(),
    state: z.string(),
    minutes: z.number().int(),
    hours: z.number(),
    billable_minutes: z.number().int(),
    labour_cost: nullableNumber,
    cost_available: z.boolean(),
  })
  .strict();

export const actualsSummarySchema = z
  .object({
    site_id: z.string(),
    completion_pct: nullableNumber,
    tasks_total: z.number().int(),
    tasks_done: z.number().int(),
    hours_total: z.number(),
    hours_without_rate: z.number(),
    labour_by_currency: z.array(
      z.object({ currency: z.string(), hours: z.number(), cost: z.number() }).strict(),
    ),
    default_rate_hours: z.number(),
    default_rate_cost: nullableNumber,
    cost_available: z.boolean(),
    weeks_approved: z.number().int(),
    weeks_submitted_not_approved: z.number().int(),
    tasks: z.array(actualsTaskSchema),
    as_of: z.string(),
  })
  .strict();

export const financialPeriodSchema = z
  .object({
    id: z.string(),
    code: z.string(),
    label: z.string(),
    start_date: z.string(),
    end_date: z.string(),
    currency: z.string(),
    status: z.enum(["open", "closed"]),
    created_at: z.string(),
    closed_at: nullableString,
  })
  .strict();

export const financialPeriodsResponseSchema = z
  .object({ items: z.array(financialPeriodSchema), can_write: z.boolean() })
  .strict();

export const financialPeriodMatchSchema = z
  .object({ period: financialPeriodSchema.nullable() })
  .strict();

export const personRateSchema = z
  .object({ person_id: z.string(), currency: z.string(), hourly_rate: z.number() })
  .strict();

const scenarioRefSchema = z
  .object({ source_kind: z.string(), source_id: z.string() })
  .strict();

export const scenarioSchema = z
  .object({
    id: z.string(),
    code: z.string(),
    kind: z.enum(["funding", "capacity", "schedule", "combined", "monte_carlo"]),
    label: z.string(),
    status: z.enum(["draft", "active", "archived"]),
    created_at: z.string(),
    archived_at: nullableString,
    refs: z.array(scenarioRefSchema),
  })
  .strict();

export const scenariosResponseSchema = z
  .object({ items: z.array(scenarioSchema), can_write: z.boolean() })
  .strict();

export const countersSchema = z
  .object({
    versions: z.object({
      total: z.number().int(),
      draft: z.number().int(),
      approved: z.number().int(),
      superseded: z.number().int(),
    }),
    sites_with_approved_baseline: z.number().int(),
    cost_matches: z.number().int(),
    periods: z.object({
      total: z.number().int(),
      open: z.number().int(),
      closed: z.number().int(),
    }),
    scenarios: z.object({
      total: z.number().int(),
      draft: z.number().int(),
      active: z.number().int(),
      archived: z.number().int(),
    }),
    scenario_refs: z.number().int(),
    person_rates: z.number().int(),
  })
  .strict();

const rollupProjectSchema = z
  .object({
    project_id: nullableString,
    versions: z.number().int(),
    sites: z.number().int(),
    sites_with_approved_baseline: z.number().int(),
    evm_valid: z.number().int(),
    evm_unavailable: z.number().int(),
    planned_cost: z.number(),
    actual_cost: z.number(),
  })
  .strict();

export const rollupResponseSchema = z
  .object({
    projects: z.array(rollupProjectSchema),
    j1_pending: z.boolean(),
    totals: z.object({
      projects: z.number().int(),
      sites: z.number().int(),
      evm_valid: z.number().int(),
      evm_unavailable: z.number().int(),
    }),
  })
  .strict();

export const pmoBaselineStatusSchema = z
  .object({
    counters: countersSchema,
    pmo_baseline_settings: z.object({
      version: z.number().int(),
      items: z.array(z.object({ key: z.string(), value: z.unknown() }).passthrough()),
    }),
    can_write: z.boolean(),
  })
  .strict();

/** PLC tolerance settings (PLC-069/070/071, carrier #3914): stored caps only,
 *  off by default; the assess door never accepts caps from the caller. */
export const plcToleranceCapSchema = z
  .object({
    level: z.enum(["system", "organisation", "portfolio", "project_type", "project", "stage", "wbs_package"]),
    dimension: z.enum(["time", "cost", "scope", "quality", "benefit", "risk"]),
    source: z.string().trim().min(1).max(200),
    absolute: z.number().min(0).nullable().optional(),
    relative_pct: z.number().min(0).max(1000).nullable().optional(),
    unit: z.string().trim().min(1).max(40),
    locked: z.boolean().optional(),
  })
  .strict()
  .refine((c) => c.absolute != null || c.relative_pct != null, {
    message: "a tolerance cap defines an absolute cap, a relative cap, or both",
  });

export const plcToleranceSettingsSchema = z
  .object({
    enabled: z.boolean(),
    escalate_to: z.string().trim().min(1).max(200),
    splitting_window_days: z.number().int().min(1).max(365),
    caps: z.array(plcToleranceCapSchema).max(100),
  })
  .strict();

export const plcToleranceSettingsSaveSchema = z
  .object({
    settings: plcToleranceSettingsSchema,
    reason: z.string().trim().min(3).max(1000),
    version: z.number().int().optional(),
  })
  .strict();

export const plcToleranceAssessSchema = z
  .object({
    dimension: z.enum(["time", "cost", "scope", "quality", "benefit", "risk"]),
    baseline_value: z.number().nullable().optional(),
    forecast_deviation: z.number(),
    actual_deviation: z.number(),
    requests: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(200),
            project_id: z.string().trim().min(1).max(200),
            stage_code: z.string().trim().min(1).max(200),
            wbs_package_id: z.string().trim().min(1).max(200),
            dimension: z.enum(["time", "cost", "scope", "quality", "benefit", "risk"]),
            amount: z.number(),
            requester_id: z.string().trim().min(1).max(200),
            purpose: z.string().trim().min(1).max(500),
            requested_at: z.string().trim().min(1).max(60),
          })
          .strict(),
      )
      .max(200)
      .optional(),
    variance: z
      .object({
        baseline_version: z.number().int().min(1),
        planned: z.number(),
        forecast: z.number(),
        actual: z.number(),
        cause: z.string().trim().min(1).max(1000),
        impact: z.string().trim().min(1).max(1000),
        correction: z.string().trim().min(1).max(1000),
      })
      .strict()
      .nullable()
      .optional(),
  })
  .strict();

/** PLC governance settings (PLC-063..068, carrier #3914): stored matrix and
 *  decision policy only, off by default; the assess door never accepts a
 *  matrix or a policy from the caller. */
export const plcResponsibilityRowSchema = z
  .object({
    scope_type: z.enum(["project", "stage", "gate", "wbs_package", "record_type"]),
    scope_ref: z.string().trim().min(1).max(200),
    accountable: z.string().trim().min(1).max(200),
    executor: z.string().trim().min(1).max(200),
    reviewer: z.string().trim().min(1).max(200),
    approver: z.string().trim().min(1).max(200),
    consultant: z.array(z.string().trim().min(1).max(200)).max(50),
    informed: z.array(z.string().trim().min(1).max(200)).max(50),
    locked: z.boolean().optional(),
  })
  .strict();

export const plcGovernanceSettingsSchema = z
  .object({
    enabled: z.boolean(),
    matrix: z.array(plcResponsibilityRowSchema).max(200),
    decision: z
      .object({
        quorum_min: z.number().int().min(1).max(50),
        majority_pct: z.number().min(1).max(100),
        veto_roles: z.array(z.string().trim().min(1).max(100)).max(20),
        abstain_counts_toward_quorum: z.boolean(),
        absence_effect: z.enum(["escalate", "alternate", "block"]),
      })
      .strict(),
    separation: z
      .object({
        creator_cannot_approve: z.boolean(),
        approver_cannot_execute: z.boolean(),
        executor_cannot_verify: z.boolean(),
        exception_requester_cannot_grant: z.boolean(),
      })
      .strict(),
    delegation: z
      .object({
        allow_subdelegation: z.boolean(),
        max_days: z.number().int().min(1).max(365),
        max_amount: z.number().min(0).nullable(),
      })
      .strict(),
    alternate: z
      .object({
        activation: z.enum(["manual", "automatic", "either"]),
        absence_hours: z.number().min(0).max(8760),
      })
      .strict(),
    revocation: z
      .object({ reassign_to: z.enum(["accountable", "alternate", "committee"]) })
      .strict(),
    layers: z
      .array(
        z
          .object({
            layer: z.enum(["portfolio", "programme", "project", "stage", "gate"]),
            amount_ceiling: z.number().min(0).nullable(),
            quorum_floor: z.number().int().min(1).max(50),
            quorum_area_ref: z.string().trim().min(1).max(100).nullable().optional(),
          })
          .strict(),
      )
      .max(10)
      .optional(),
    escalation: z
      .object({
        steps: z
          .array(
            z
              .object({
                step: z.enum(["reminder", "alternate", "higher", "committee"]),
                after_hours: z.number().min(0).max(8760),
                reason: z.string().trim().min(1).max(500),
              })
              .strict(),
          )
          .max(10),
      })
      .strict(),
  })
  .strict();

export const plcGovernanceSettingsSaveSchema = z
  .object({
    settings: plcGovernanceSettingsSchema,
    reason: z.string().trim().min(3).max(1000),
    version: z.number().int().optional(),
  })
  .strict();

export const plcGovernanceAssessSchema = z
  .object({
    scope_type: z.enum(["project", "stage", "gate", "wbs_package", "record_type"]),
    scope_ref: z.string().trim().min(1).max(200),
    decision_type: z.string().trim().min(1).max(200),
    amount: z.number().nullable().optional(),
    creator_id: z.string().trim().min(1).max(200),
    executor_id: z.string().trim().min(1).max(200),
    verifier_id: z.string().trim().min(1).max(200).nullable().optional(),
    exception_requester_id: z.string().trim().min(1).max(200).nullable().optional(),
    exception_granter_id: z.string().trim().min(1).max(200).nullable().optional(),
    votes: z
      .array(
        z
          .object({
            voter_id: z.string().trim().min(1).max(200),
            role: z.string().trim().min(1).max(100),
            vote: z.enum(["approve", "reject", "abstain", "veto"]),
            conflict_declared: z.boolean().optional(),
            delegated_from: z.string().trim().min(1).max(200).nullable().optional(),
            delegation: z
              .object({
                scope_ref: z.string().trim().min(1).max(200),
                decision_types: z.array(z.string().trim().min(1).max(200)).max(50),
                valid_from: z.string().trim().min(1).max(60),
                valid_to: z.string().trim().min(1).max(60),
                amount_ceiling: z.number().min(0).nullable(),
                subdelegated: z.boolean().optional(),
              })
              .strict()
              .nullable()
              .optional(),
            alternate_for: z.string().trim().min(1).max(200).nullable().optional(),
            alternate: z
              .object({
                activation: z.enum(["manual", "automatic"]),
                absent_hours: z.number().min(0).max(8760),
                scope_ref: z.string().trim().min(1).max(200),
              })
              .strict()
              .nullable()
              .optional(),
          })
          .strict(),
      )
      .max(100),
    absent_ids: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
    revoked_ids: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
    snapshot_voter_ids: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
    elapsed_hours: z.number().min(0).max(87600),
  })
  .strict();

/** PLC-063..071 persisted lifecycle (migration 12078): decisions, votes,
 *  delegations, alternates, revocations, tolerance requests and the
 *  deviation register. Matrix, policy and caps never come from the body;
 *  they are read from the stored settings in the service. */
const plcId = z.string().trim().min(1).max(200);
export const plcDecisionOpenSchema = z
  .object({
    scope_type: z.enum(["project", "stage", "gate", "wbs_package", "record_type"]),
    scope_ref: plcId,
    decision_type: plcId,
    title: z.string().trim().max(500).optional(),
    amount: z.number().nullable().optional(),
    creator_id: plcId,
    executor_id: plcId,
    verifier_id: plcId.nullable().optional(),
    exception_requester_id: plcId.nullable().optional(),
    idempotency_key: z.string().trim().min(8).max(200).optional(),
  })
  .strict();
export const plcDecisionVoteSchema = z
  .object({
    voter_id: plcId,
    role: z.string().trim().min(1).max(100),
    vote: z.enum(["approve", "reject", "abstain", "veto"]),
    conflict_declared: z.boolean().optional(),
    delegated_from: plcId.nullable().optional(),
    delegation: z
      .object({
        scope_ref: plcId,
        decision_types: z.array(plcId).max(50),
        valid_from: z.string().trim().min(1).max(60),
        valid_to: z.string().trim().min(1).max(60),
        amount_ceiling: z.number().min(0).nullable(),
        subdelegated: z.boolean().optional(),
      })
      .strict()
      .nullable()
      .optional(),
    alternate_for: plcId.nullable().optional(),
    alternate: z
      .object({
        activation: z.enum(["manual", "automatic"]),
        absent_hours: z.number().min(0).max(8760),
        scope_ref: plcId,
      })
      .strict()
      .nullable()
      .optional(),
    absent_ids: z.array(plcId).max(100).optional(),
  })
  .strict();
export const plcDelegationCreateSchema = z
  .object({
    delegator_id: plcId,
    delegate_id: plcId,
    scope_ref: plcId,
    decision_types: z.array(plcId).min(1).max(50),
    valid_from: z.string().trim().min(1).max(60),
    valid_to: z.string().trim().min(1).max(60),
    amount_ceiling: z.number().min(0).nullable().optional(),
    subdelegated: z.boolean().optional(),
    reason: z.string().trim().min(3).max(1000),
  })
  .strict();
export const plcAlternateCreateSchema = z
  .object({
    principal_id: plcId,
    alternate_id: plcId,
    scope_ref: plcId,
    activation: z.enum(["manual", "automatic"]),
    absent_since: z.string().trim().min(1).max(60).nullable().optional(),
    reason: z.string().trim().min(3).max(1000),
  })
  .strict();
export const plcRevocationCreateSchema = z
  .object({
    subject_id: plcId,
    kind: z.enum(["authority", "delegation", "alternate"]).optional(),
    reason: z.string().trim().min(3).max(1000),
    reassigned_to: plcId.nullable().optional(),
  })
  .strict();
export const plcReasonSchema = z
  .object({ reason: z.string().trim().min(3).max(1000) })
  .strict();
export const plcDeviationOpenSchema = z
  .object({
    project_ref: plcId,
    stage_code: plcId,
    wbs_package_id: plcId,
    dimension: z.enum(["time", "cost", "scope", "quality", "benefit", "risk"]),
    baseline_version: z.number().int().min(1),
    baseline_value: z.number().nullable().optional(),
    planned: z.number(),
    forecast: z.number(),
    actual: z.number(),
    forecast_deviation: z.number(),
    actual_deviation: z.number(),
    amount: z.number(),
    purpose: z.string().trim().min(3).max(500),
    cause: z.string().trim().min(3).max(1000),
    impact: z.string().trim().min(3).max(1000),
    correction: z.string().trim().min(3).max(1000),
    requester_id: plcId,
    idempotency_key: z.string().trim().min(8).max(200).optional(),
  })
  .strict();
export const plcDeviationSettleSchema = z
  .object({
    decision: z.enum(["approved", "rejected", "pending", "timed_out"]).nullable(),
    decider_id: plcId.nullable().optional(),
    reason: z.string().trim().min(3).max(1000),
    close: z.boolean().optional(),
  })
  .strict();

/** Budget and reserve (initiation finance, carrier #3914): one budget
 *  model over the existing tolerance caps and the one governance quorum. */
const plcMoney = z.number().min(0).max(1_000_000_000_000);
export const plcBudgetSchema = z
  .object({
    project_ref: plcId,
    currency: z.string().regex(/^[A-Z]{3}$/),
    base_estimate: plcMoney,
    contingency_reserve: plcMoney,
    management_reserve: plcMoney,
    funding_source: z.string().trim().min(3).max(200),
    funding_amount: plcMoney,
    committed: plcMoney.optional(),
    actual: plcMoney.optional(),
    forecast_at_completion: plcMoney.nullable().optional(),
    contingency_drawn: plcMoney.optional(),
    management_drawn: plcMoney.optional(),
  })
  .strict();
export const plcBudgetCreateSchema = z
  .object({
    budget: plcBudgetSchema,
    reason: z.string().trim().min(3).max(1000),
    idempotency_key: z.string().trim().min(8).max(200).optional(),
  })
  .strict();
export const plcReserveDrawdownSchema = z
  .object({
    reserve: z.enum(["contingency", "management"]),
    amount: z.number().positive().max(1_000_000_000_000),
    requester_id: plcId,
    reason: z.string().trim().min(3).max(1000),
    within_tolerance: z.boolean(),
    decision: z
      .object({
        decision: z.enum(["approved", "rejected", "pending", "timed_out"]),
        decider_id: plcId.nullable().optional(),
        reference: z.string().trim().min(1).max(200).nullable().optional(),
      })
      .strict()
      .nullable()
      .optional(),
    idempotency_key: z.string().trim().min(8).max(200).optional(),
  })
  .strict();
export const plcGovernanceLayerResolveSchema = z
  .object({
    start_layer: z.enum(["portfolio", "programme", "project", "stage", "gate"]),
    amount: z.number().min(0).nullable().optional(),
  })
  .strict();
/** INIT-02 Business Case finance assess door (carrier #3914): compute
 *  only over the one Business Case in #3864. An unset/zero budget cap is
 *  refused by the assessor, never treated as unlimited; percentages are
 *  bounded and unknown fields are rejected, so no escalation target,
 *  quorum or approval can be forged through this door. */
const plcPct = z.number().min(0).max(1000);
export const plcBusinessCaseFinanceAssessSchema = z
  .object({
    recommended_cost: plcMoney,
    recommended_benefit: plcMoney,
    forecast_cost: plcMoney,
    forecast_benefit: plcMoney,
    budget_cap: plcMoney,
    contingency_pct: plcPct,
    approval_limit: plcMoney,
    cost_tolerance_pct: plcPct,
    benefit_tolerance_pct: plcPct,
    sensitivity_pct: plcPct,
    commitment_amount: plcMoney,
  })
  .strict();
