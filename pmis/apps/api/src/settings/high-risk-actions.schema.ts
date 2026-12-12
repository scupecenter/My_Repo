import { z } from 'zod';

/**
 * C2-8: the central registry of high-risk actions (GET/PUT /settings/high-risk-actions). One row per action: its
 * risk level, the countdown seconds for that row, and whether the confirm, a reason and a step-up are required.
 * The countdown default is per level (high 5 s, critical 10 s) and is filled by the database door when it is
 * left out; a row is the whole decision, so no call site passes a `highRisk` flag any more.
 */
export const riskLevelSchema = z.enum(['high', 'critical']);

export const highRiskActionSchema = z
  .object({
    action_key: z.string().regex(/^[a-z][a-z0-9_.]{1,79}$/),
    risk_level: riskLevelSchema,
    countdown_seconds: z.number().int().min(0).max(120).optional(),
    confirm_required: z.boolean().optional(),
    reason_required: z.boolean().optional(),
    step_up_required: z.boolean().optional(),
    title_en: z.string().trim().min(1).max(200),
    title_ar: z.string().trim().min(1).max(200),
    reason: z.string().trim().min(1).max(2000),
  })
  .strict();

export const highRiskActionDeleteSchema = z
  .object({
    reason: z.string().trim().min(1).max(2000),
  })
  .strict();

export type HighRiskActionInput = z.infer<typeof highRiskActionSchema>;
