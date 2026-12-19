import { z } from 'zod';

/**
 * Settings-completeness audit P15 gap #13 (migration 9637), integrated into #3898: storage driver change
 * requests. The driver itself is switched only in Settings > Data > Storage (12322, sealed secret), so
 * these bodies carry a *requested* target for the governed switch, never keys. The SQL doors check every
 * rule again.
 */

const plainText = (max: number) => z.string().trim().min(1).max(max).refine((v) => !/[<>]/.test(v), 'plain text, no < or >');

/** POST /settings/storage-driver/requests: the target the switch is asked to move to, with a reason. */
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

/** POST /settings/storage-driver/requests/:id/mark-applied: a System Admin records that the switch was applied. */
export const storageDriverMarkAppliedSchema = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();

/** GET /settings/storage-driver/requests?status=: pending, applied, withdrawn or all. */
export const storageDriverRequestsQuerySchema = z.enum(['pending', 'applied', 'withdrawn', 'all']).nullish();
