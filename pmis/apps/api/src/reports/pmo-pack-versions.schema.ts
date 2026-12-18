import { z } from 'zod';

/** C1-9 (migration 10300): the version register and archive of scheduled PMO packs. */

/** A real calendar date (the shape alone would also accept month 13). */
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), { message: 'must be a real date' });

export const recordPackVersionSchema = z.object({
  pack_key: z.string().trim().min(1).max(120),
  as_of: dateString,
  scope: z.enum(['portfolio', 'program', 'project']).default('portfolio'),
  scope_ref: z.string().trim().max(120).optional(),
  kind: z.string().trim().min(1).max(60).default('weekly'),
  format: z.enum(['xlsx', 'pdf']).default('xlsx'),
  /** The preserved numbers of the pack run; `spec` (the export body) and `recipients` (user ids) let a version be re-sent. */
  snapshot: z.record(z.string(), z.unknown()).refine((s) => Object.keys(s).length > 0, { message: 'snapshot must not be empty' }),
}).strict();

export const listVersionsQuerySchema = z.object({
  pack_key: z.string().trim().min(1).max(120),
  limit: z.coerce.number().int().min(1).max(200).default(50),
}).strict();

export const compareQuerySchema = z.object({
  pack_key: z.string().trim().min(1).max(120),
  a: z.coerce.number().int().min(1),
  b: z.coerce.number().int().min(1),
}).strict();

export const archiveQuerySchema = z.object({
  scope: z.enum(['portfolio', 'program', 'project']).optional(),
  kind: z.string().trim().max(60).optional(),
  from: dateString.optional(),
  to: dateString.optional(),
  search: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();

export const resendBodySchema = z.object({
  reason: z.string().trim().min(3).max(1000),
}).strict();
