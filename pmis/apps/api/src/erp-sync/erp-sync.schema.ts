import { z } from "zod";

/** POST /integrations/erp/run body (contract 0.15.7231): a manual run needs a reason and one
 *  explicit confirmation after the preview (test door); the scheduled tick is unaffected. */
export const erpRunSchema = z.object({ reason: z.string().trim().min(3).max(1000), confirm: z.literal(true) }).strict();
export const erpReasonSchema = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
