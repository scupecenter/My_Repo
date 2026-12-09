import { z } from "zod";

/** POST /integrations/jira/run body (contract 0.15.7230): a manual run needs a reason, like every admin write. */
export const jiraRunSchema = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
