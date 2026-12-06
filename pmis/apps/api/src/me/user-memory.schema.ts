import { z } from "zod";

/** UX-13 phase 3 (contract 0.15.1402). The database checks the kind, the size and the shape again. */
export const memoryKindSchema = z.string().regex(/^(records|recent_filters\.[A-Za-z0-9_.:-]{1,60})$/);
const data = z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]).refine((v) => JSON.stringify(v).length <= 16000, "too large");
/** An empty object or array removes the kind. */
export const memorySaveSchema = z.object({ data }).strict();
export const memoryImportSchema = z
  .object({ data: z.record(memoryKindSchema, data).refine((v) => Object.keys(v).length <= 200, "at most 200 kinds") })
  .strict();
