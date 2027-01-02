import { z } from "zod";
import { jsonValueSchema } from "../common/json-value";

/** Settings engine door bodies (contract 0.15.9640). The database checks the registry declaration again. */
const key = z.string().trim().min(1).max(128);
const reason = z.string().trim().min(3).max(1000);
const scope = z.enum(["system", "global", "project", "user", "device"]);
const project = z.string().trim().min(2).max(32).optional();
const user = z.string().uuid().optional();
const device = z.string().trim().min(1).max(128).optional();

export const settingsEngineSaveSchema = z
  .object({ reason, key, scope, project, user, device, value: jsonValueSchema })
  .strict()
  .refine((b) => b.value !== null && b.value !== undefined, { message: "value is required; delete the row to clear it." });

export const settingsEngineDeleteSchema = z.object({ reason, key, scope, project, user, device }).strict();
export const settingsEngineRollbackSchema = settingsEngineDeleteSchema;
export const settingsEngineSearchSchema = z.object({ q: z.string().trim().max(200).optional() }).strict();
