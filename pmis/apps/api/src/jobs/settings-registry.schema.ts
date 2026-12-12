import { z } from "zod";

/** POST /settings/registry and PUT /settings/registry/{key} bodies (contract 0.15.9639, audit P17). The database checks the key, group, kind, screen and owner door again. A key starts lowercase; a later segment may be uppercase (forms.blank_rows.DN, 10183). */

const keySchema = z.string().regex(/^[a-z][A-Za-z0-9._-]*$/).max(128);
const ownerDoorSchema = z.string().regex(/^[a-z][a-z0-9_]*$/).max(128);
const screenSchema = z.union([z.literal("no screen"), z.string().regex(/^\/[a-z0-9/_-]+$/).max(128)]);
const descriptionSchema = z.string().max(500);
const reasonSchema = z.string().trim().min(3).max(1000);

export const settingsRegistryRegisterSchema = z
  .object({
    key: keySchema,
    group: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
    kind: z.enum(["bool", "int", "text", "int_list", "array", "object"]),
    default: z.unknown(),
    owner_door: ownerDoorSchema.nullable().optional(),
    screen: screenSchema.nullable().optional(),
    description: descriptionSchema.nullable().optional(),
    reason: reasonSchema,
  })
  .strict();

export const settingsRegistryUpdateSchema = z
  .object({
    owner_door: ownerDoorSchema.nullable(),
    screen: screenSchema.nullable(),
    description: descriptionSchema.nullable(),
    reason: reasonSchema,
  })
  .strict();
