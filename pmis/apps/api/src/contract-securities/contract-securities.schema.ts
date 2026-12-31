import { z } from 'zod';

const reason = z.string().trim().min(3).max(1000);
const uuid = z.string().uuid();

export const contractSecuritySchema = z.object({
  reason,
  id: uuid.optional(),
  contract_id: uuid,
  kind: z.enum(['bid', 'performance', 'advance', 'retention', 'insurance']),
  issuer: z.string().trim().max(300).optional(),
  number: z.string().trim().max(120).optional(),
  amount: z.number().min(0).optional(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).optional(),
  valid_from: z.string().date().optional(),
  valid_to: z.string().date().optional(),
  original_held_by: z.string().trim().max(300).optional(),
  file_ref: z.string().trim().max(500).optional(),
  state: z.enum(['held', 'extended', 'claimed', 'released']).optional(),
}).strict();

export const securitiesCheckSchema = z.object({
  purpose: z.enum(['general', 'advance']).optional(),
  amount: z.number().min(0).optional(),
}).strict();
