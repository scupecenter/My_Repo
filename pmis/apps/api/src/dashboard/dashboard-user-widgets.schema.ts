import { z } from "zod";

/** Bodies of the per-user dashboard widgets (contract 0.15.585). The database checks the card codes and duplicates again. */
const code = z.string().min(1).max(60);
export const tabSchema = z.enum(["pmo", "cw", "te"]);

/** `version` is the version read with the layout (0 for a tab the caller has not customised yet). */
export const layoutSaveSchema = z
  .object({
    order: z.array(code).max(60),
    hidden: z.array(code).max(60),
    half: z.array(code).max(60).default([]),
    sections: z.record(code, z.string().trim().min(1).max(60)).default({}),
    version: z.number().int().min(0),
  })
  .strict();

const tabLayout = z
  .object({ order: z.array(code).max(60), hidden: z.array(code).max(60) })
  .strict();

export const templateSaveSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    layouts: z
      .object({ pmo: tabLayout.optional(), cw: tabLayout.optional(), te: tabLayout.optional() })
      .strict(),
  })
  .strict();

/** UX-13 phase 1 (0.15.1400): a note on a Dashboard card, 1 to 500 characters (an empty text removes it). The database checks the card and the length again. */
export const cardNoteSchema = z.object({ text: z.string().trim().max(500) }).strict();
/** The one-time move of the notes kept in the browser: {card: {text, at}}. At most 200; the database skips what it cannot take and never overwrites a server note. */
export const cardNotesImportSchema = z
  .object({ notes: z.record(code, z.object({ text: z.string().max(2000), at: z.string().max(40).optional() }).passthrough()) })
  .strict()
  .refine((v) => Object.keys(v.notes).length <= 200, "at most 200 notes");
