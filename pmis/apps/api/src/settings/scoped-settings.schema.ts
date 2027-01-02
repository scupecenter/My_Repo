import { z } from "zod";
import { jsonValueSchema } from "../common/json-value";

const key = z.string().trim().min(1).max(128);
const reason = z.string().trim().min(3).max(1000);
const project = z.string().trim().min(2).max(32).optional();
const user = z.string().uuid().optional();
const device = z.string().trim().min(1).max(128).optional();

/** GET /settings/resolved query (contract 0.15.9152). The user is always the caller. */
export const scopedResolveQuerySchema = z
  .object({
    key,
    project,
    device,
  })
  .strict();

/** GET /settings/scoped query (contract 0.15.9152). */
export const scopedListQuerySchema = z
  .object({
    scope: z.enum(["system", "global", "project", "user", "device"]),
    project,
    user,
    device,
  })
  .strict();

/** PUT /settings/scoped body (contract 0.15.9152). The database checks the shape again. */
export const scopedSaveSchema = z
  .object({
    reason,
    key,
    scope: z.enum(["system", "global", "project", "user", "device"]),
    project,
    user,
    device,
    value: jsonValueSchema,
  })
  .strict()
  .refine((b) => b.value !== null && b.value !== undefined, { message: "value is required; delete the row to clear it." });

/** DELETE /settings/scoped body (contract 0.15.9152). */
export const scopedDeleteSchema = z
  .object({
    reason,
    key,
    scope: z.enum(["system", "global", "project", "user", "device"]),
    project,
    user,
    device,
  })
  .strict();
