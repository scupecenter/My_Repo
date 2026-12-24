import { z } from 'zod';

/**
 * C2-6: GET /settings/changes — the server-side filtered 'recent changes' list of the settings
 * home page. Defaults: the last 7 days, excluding the caller's own changes. `section` is the
 * setting key's first segment (`ops` matches `ops.*` and `ops` itself).
 */
export const settingsChangesQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(30).default(7),
  // Not z.coerce.boolean(): it turns the query string 'false' into true. Only 'true'/'false'
  // (or a real boolean) are accepted, defaulting to true.
  exclude_mine: z.union([z.boolean(), z.enum(['true', 'false'])]).transform((v) => v === true || v === 'true').default(true),
  section: z.string().trim().min(1).max(80).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(500).optional(),
}).strict();

export type SettingsChangesQuery = z.infer<typeof settingsChangesQuerySchema>;
