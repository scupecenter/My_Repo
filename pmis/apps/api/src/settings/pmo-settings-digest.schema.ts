import { z } from 'zod';

/**
 * C2-6: the weekly summary of PMO settings changes for the portfolio board.
 * `week` is any date inside the week (YYYY-MM-DD); it is normalised to that week's Monday.
 * The digest is generated on demand from the audit log first; the push (send) uses the unified
 * notifications module and no new scheduler is switched on here.
 */
export const pmoDigestQuerySchema = z.object({
  week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD.').optional(),
}).strict();

export const pmoDigestSendSchema = z.object({
  week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD.').optional(),
  recipients: z.array(z.string().uuid()).max(200).optional(),
  channel: z.enum(['in_app', 'email']).optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

/** The digest's own settings, stored as the `pmo.settings_digest` row of the settings table. The version travels in the If-Match header, as on every other settings save. */
export const pmoDigestSettingsSchema = z.object({
  enabled: z.boolean(),
  day: z.number().int().min(0).max(6),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM.'),
  channel: z.enum(['in_app', 'email']),
  recipients: z.array(z.string().uuid()).max(200),
  unsubscribed: z.array(z.string().uuid()).max(200),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export type PmoDigestQuery = z.infer<typeof pmoDigestQuerySchema>;
export type PmoDigestSend = z.infer<typeof pmoDigestSendSchema>;
export type PmoDigestSettings = z.infer<typeof pmoDigestSettingsSchema>;
