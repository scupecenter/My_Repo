import { z } from 'zod';

/**
 * C2-5: GET /settings/audit/export — the filters of the general settings audit-log export.
 * `setting` is a setting key (the audit row's entity_id, as the Configuration changes page
 * already filters); `section` is the key's first segment (`ops` matches `ops.*` and
 * `ops` itself), the section of the setting until the central key registry (S2-5) lands. `actor`
 * is the actor's user id. `probe=true` answers only the count envelope (the web probes with it
 * before it starts a download or a job); otherwise the file is downloaded at once, unless the
 * rows are above the export cap — then a job is started instead (202), or the export is refused
 * (422) when a section filter is on, because the shared export job cannot narrow by section.
 */
export const settingsAuditExportQuerySchema = z.object({
  format: z.enum(['json', 'csv']).default('json'),
  actor: z.string().uuid().optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  setting: z.string().trim().min(1).max(200).optional(),
  section: z.string().trim().min(1).max(80).optional(),
  probe: z.coerce.boolean().default(false),
}).strict().refine((q) => !q.from || !q.to || Date.parse(q.to) >= Date.parse(q.from), {
  path: ['/to'],
  message: 'to must not be before from.',
});

export type SettingsAuditExportQuery = z.infer<typeof settingsAuditExportQuerySchema>;
