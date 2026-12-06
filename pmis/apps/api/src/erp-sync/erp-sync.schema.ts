import { z } from "zod";

/** POST /integrations/erp/run body (contract 0.15.7231): a manual run needs a reason, like every admin write. */
export const erpRunSchema = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
