import { z } from 'zod';
import { uuidSchema } from '../common/zod';

/**
 * C3-1: the single server-side bulk-patch endpoint (POST /registers/:key/records/bulk-patch). One call carries many
 * cells of many records of one register; the database applies them in one transaction under one bulk_action_id.
 *
 * - `mode` defaults to `all_or_nothing` (the safest: one bad cell refuses the whole call). `partial` applies the
 *   good cells and reports each failed cell with its reason, so the caller can retry only the failed cells.
 * - `version` is required per cell: it is the optimistic-lock version the grid holds (the ETag of the record read),
 *   so a stale cell fails instead of silently overwriting a newer save.
 * - `bulk_action_id` is client-generated when the caller wants idempotent replay: re-sending the same id returns
 *   the stored result and writes nothing twice. The server generates one when it is absent.
 * - `cells` is capped at 5000 (the grid core ceiling, G3-1); the organisation ceiling
 *   `registers.bulk_patch_max_cells` in the settings table can only lower it, and the door enforces the lower one.
 * - This endpoint edits existing records only. Creating rows from a paste block is C3-5, not this endpoint.
 */
export const bulkPatchCellSchema = z
  .object({
    record_id: uuidSchema,
    field: z.string().min(1).max(80),
    value: z.unknown(),
    version: z.number().int().min(1),
  })
  .strict();

export const bulkPatchSchema = z
  .object({
    bulk_action_id: uuidSchema.optional(),
    mode: z.enum(['all_or_nothing', 'partial']).default('all_or_nothing'),
    reason: z.string().trim().min(1).max(2000).optional(),
    cells: z.array(bulkPatchCellSchema).min(1).max(5000),
  })
  .strict();

export type BulkPatchInput = z.infer<typeof bulkPatchSchema>;
export type BulkPatchCell = z.infer<typeof bulkPatchCellSchema>;
