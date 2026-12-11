import { z } from 'zod';

/**
 * Settings-completeness audit P15 gap #13 (migration 9637): the file storage driver. The driver itself is
 * install-time-only (ADR 0008 amendment 3): the API never flips it at runtime, so these bodies carry a *requested*
 * target for the installer, never keys. The SQL doors check every rule again.
 */

const plainText = (max: number) => z.string().trim().min(1).max(max).refine((v) => !/[<>]/.test(v), 'plain text, no < or >');

/** POST /settings/storage-driver/requests: the target the installer is asked to switch to, with a reason. */
export const storageDriverRequestPostSchema = z.object({
  driver: z.enum(['local', 's3']),
  endpoint: plainText(500).nullish(),
  bucket: plainText(63).nullish(),
  region: plainText(32).nullish(),
  local_dir: plainText(500).nullish(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

/** POST /settings/storage-driver/requests/:id/withdraw: the requester (or a System Admin) drops a pending request. */
export const storageDriverWithdrawSchema = z.object({ reason: z.string().trim().min(3).max(1000).nullish() }).strict();

/** POST /settings/storage-driver/requests/:id/mark-applied: a System Admin records that the installer applied it. */
export const storageDriverMarkAppliedSchema = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();

/** GET /settings/storage-driver/requests?status=: pending, applied, withdrawn or all. */
export const storageDriverRequestsQuerySchema = z.enum(['pending', 'applied', 'withdrawn', 'all']).nullish();
