import { z } from "zod";

/** UX-13 phase 2 (contract 0.15.1401). The database checks the size and the object shape again. */
export const tableScreenSchema = z.string().min(1).max(80);
const prefs = z.record(z.string(), z.unknown()).refine((v) => JSON.stringify(v).length <= 16000, "too large");
/** An empty object removes the screen's preferences. */
export const tablePrefsSaveSchema = z.object({ prefs }).strict();
export const tablePrefsImportSchema = z
  .object({ prefs: z.record(tableScreenSchema, prefs).refine((v) => Object.keys(v).length <= 200, "at most 200 screens") })
  .strict();
