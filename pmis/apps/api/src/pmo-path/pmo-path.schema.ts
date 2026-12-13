import { z } from "zod";
import { uuidSchema } from "../common/zod";

/** PMO path and automation (contract 0.15.9670, migrations 9670-9677). The database checks the same rules again, so a delegate gets exactly what was delegated. */

const reason = z.string().trim().min(3).max(1000);
const nameEn = z.string().trim().min(1).max(200);
const nameAr = z.string().trim().min(1).max(200).nullable().optional();
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const demandAcceptSchema = z
  .object({
    reason,
    funding_amount: z.number().min(0),
  })
  .strict();

export const automationRegisterSchema = z
  .object({
    reason,
    kind: z.enum(["gate_decided", "demand_accepted"]),
    code: z
      .string()
      .trim()
      .regex(/^[a-z0-9][a-z0-9-]{1,60}$/),
    name_en: nameEn,
    name_ar: z.string().trim().min(1).max(200),
    actions: z
      .array(
        z
          .object({
            type: z.literal("notify"),
            audience: z.object({ type: z.enum(["system_admin", "explicit"]) }).strict(),
            title_en: z.string().trim().min(1).max(200),
            title_ar: z.string().trim().min(1).max(200),
            body_en: z.string().trim().min(1).max(2000),
            body_ar: z.string().trim().min(1).max(2000),
            link: z.string().trim().min(1).max(500).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(10),
  })
  .strict();

export const automationEnableSchema = z
  .object({
    reason,
    enabled: z.boolean(),
  })
  .strict();

export const automationEmitSchema = z
  .object({
    kind: z.enum(["gate_decided", "demand_accepted"]),
    subject: z.record(z.string(), z.unknown()),
  })
  .strict();

export const portfolioReviewDecideSchema = z
  .object({
    outcome: z.enum(["approved", "approved_with_conditions", "rejected", "deferred"]),
    rationale: z.string().trim().min(10).max(2000),
    conditions: z.string().trim().min(1).max(2000).nullable().optional(),
  })
  .strict();

export const tickEnableSchema = z
  .object({
    reason,
    enabled: z.boolean(),
  })
  .strict();

export const gateDueSchema = z
  .object({
    reason,
    gate_key: z.string().trim().min(1).max(100),
    subject_kind: z.enum(["project", "site"]),
    subject_id: uuidSchema,
    due_date: dateString,
  })
  .strict();

export const boardSaveSchema = z
  .object({
    reason,
    user_id: uuidSchema,
    seat: z.enum(["chair", "member"]),
  })
  .strict();

export const boardRemoveSchema = z
  .object({
    reason,
    user_id: uuidSchema,
  })
  .strict();

export const maturityAssessSchema = z
  .object({
    reason,
    subject_kind: z.enum(["project", "site"]),
    subject_id: uuidSchema,
    level: z.number().int().min(1).max(5),
    note: z.string().trim().min(3).max(2000),
    evidence: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export const settlementSettleSchema = z
  .object({
    reason,
    amount: z.number().positive(),
    currency: z
      .string()
      .trim()
      .regex(/^[A-Z]{3}$/),
  })
  .strict();

export const executionCompleteSchema = z
  .object({
    reason,
  })
  .strict();

const pmoPathSection = (shape: Record<string, z.ZodTypeAny>) =>
  z.object(shape).strict().partial().optional();

export const pmoPathSettingsPutSchema = z
  .object({
    reason,
    demand: pmoPathSection({
      intake_max_open_per_site: z.number().int().min(1).max(50),
      auto_create: z.boolean(),
      dedup_window_days: z.number().int().min(0).max(365),
    }),
    gates: pmoPathSection({
      notify_on_decision: z.boolean(),
      due_default_days: z.number().int().min(1).max(90),
      late_threshold_days: z.number().int().min(1).max(30),
      kill_requires_manual_execution: z.boolean(),
    }),
    automation: pmoPathSection({
      enabled: z.boolean(),
    }),
    ticks: z
      .object({
        contract: pmoPathSection({
          notice_days: z.number().int().min(1).max(365),
          auto_terminate_expired: z.boolean(),
        }),
        portfolio_review: pmoPathSection({
          cadence_days: z.number().int().min(7).max(365),
          notice_days: z.number().int().min(0).max(90),
          escalation_days: z.number().int().min(0).max(90),
          notify_board: z.boolean(),
          include_benefits: z.boolean(),
          include_gates: z.boolean(),
          include_finance: z.boolean(),
          include_demands: z.boolean(),
        }),
      })
      .strict()
      .partial()
      .optional(),
    governance: pmoPathSection({
      board_seat_default: z.enum(["chair", "member"]),
    }),
    approvals: pmoPathSection({
      pmo_areas_enabled: z.boolean(),
    }),
  })
  .strict();
