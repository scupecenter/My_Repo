import { z } from "zod";

/** Bodies of the personal state store (contract 0.15.4811, U-13). The database checks the key shape, the size and the key count again. */
export const stateKeySchema = z.string().regex(/^[a-z0-9][a-z0-9._:-]{0,79}$/);
export const statePutSchema = z
  .object({
    value: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown()), z.string(), z.number(), z.boolean()]),
    version: z.number().int().min(0),
  })
  .strict();
export const stateResetSchema = z.object({ prefix: z.string().max(80).default("") }).strict();
