import { z } from 'zod';
import { codeSchema, dateStringSchema, nameArSchema, nameEnSchema, optUuidSchema, reasonSchema, uuidSchema } from '../common/zod';
import { PROGRAM_STATUSES } from './programs.rules';

const programShape = {
  reason: reasonSchema,
  portfolio_id: uuidSchema,
  code: codeSchema,
  name_ar: nameArSchema,
  name_en: nameEnSchema,
  description_ar: z.string().trim().max(4000).nullable().optional(),
  description_en: z.string().trim().max(4000).nullable().optional(),
  program_manager_id: optUuidSchema,
  sponsor_id: optUuidSchema,
  start_date: dateStringSchema.nullable().optional(),
  end_date: dateStringSchema.nullable().optional(),
  target_benefits: z.array(uuidSchema).max(200).optional(),
};

export const programCreateSchema = z
  .object({ ...programShape, status: z.enum(PROGRAM_STATUSES).optional() })
  .strict();

export const programPutSchema = z
  .object({ ...programShape, status: z.enum(PROGRAM_STATUSES) })
  .strict();

export const programProjectSchema = z
  .object({ reason: reasonSchema, project_id: uuidSchema })
  .strict();

export const programAssignmentScopeSchema = z
  .object({
    reason: reasonSchema,
    assignment_id: uuidSchema,
    program_ids: z.array(uuidSchema).max(500),
  })
  .strict();

export const programEscalateSchema = z
  .object({
    reason: reasonSchema,
    committee_id: uuidSchema,
    kind: z
      .enum(['business_case', 'charter', 'plan', 'report', 'risk', 'change', 'gate_pmbok', 'gate_prince2', 'document', 'other'])
      .default('report'),
    title: z.string().trim().min(1).max(300),
    summary: z.string().trim().max(8000).optional(),
    amount: z.number().nonnegative().nullable().optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
  })
  .strict();
