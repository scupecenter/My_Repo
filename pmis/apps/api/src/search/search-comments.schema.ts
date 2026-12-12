import { z } from "zod";

/** PUT /settings/documents/search-comments body (contract 0.15.1445). The database checks the same rule again. */
export const searchCommentsPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
  })
  .strict();
