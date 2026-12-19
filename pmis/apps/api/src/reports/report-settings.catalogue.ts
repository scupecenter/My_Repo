import { z } from 'zod';

/**
 * C1-10 (migration 10301): the report settings catalogue for impact preview (E2) and where-used (E1 applied
 * to Reports). For each key it says what reads it and how a change is graded. The general where-used mechanism
 * lives in S2-6; this is the report-settings application of it only.
 *
 * Schedule kinds a key touches: 'pack' (the executive weekly pack), 'view' (a saved-view export), 'mail'
 * (a schedule that mails its owner), 'all' (every scheduled export).
 */
export type ScheduleKind = 'pack' | 'view' | 'mail' | 'all';

export interface ReportSettingImpact {
  kind: 'schedule' | 'subscription' | 'link' | 'user' | 'setting';
  label: string;
  href: string | null;
  severity: 'high' | 'medium' | 'low';
  detail: string;
}

export interface ReportSettingDef {
  key: string;
  label: string;
  valueSchema: z.ZodTypeAny;
  defaultValue: unknown;
  scheduleKinds: ScheduleKind[];
  /** Grade the proposed value against the current one; `counts` carries the live numbers the service counted. */
  impacts: (current: unknown, proposed: unknown, counts: { schedules: number; subscriptions: number }) => ReportSettingImpact[];
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const formatsSchema = z.record(z.string(), z.array(z.enum(['xlsx', 'pdf'])));

function removedFormats(current: unknown, proposed: unknown): { role: string; format: string }[] {
  const out: { role: string; format: string }[] = [];
  if (typeof current !== 'object' || current === null || typeof proposed !== 'object' || proposed === null) return out;
  for (const [role, formats] of Object.entries(current as Record<string, unknown>)) {
    if (!Array.isArray(formats)) continue;
    const next = (proposed as Record<string, unknown>)[role];
    const kept = new Set(Array.isArray(next) ? (next as unknown[]) : []);
    for (const f of formats) if (typeof f === 'string' && !kept.has(f)) out.push({ role, format: f });
  }
  return out;
}

export const REPORT_SETTINGS: ReportSettingDef[] = [
  {
    key: 'reports.formats_by_role',
    label: 'Formats per role',
    valueSchema: formatsSchema,
    defaultValue: { executive: ['xlsx', 'pdf'], pmo: ['xlsx', 'pdf'], delivery: ['xlsx', 'pdf'] },
    scheduleKinds: ['pack', 'view'],
    impacts: (current, proposed, counts) => {
      const removed = removedFormats(current, proposed);
      if (!removed.length) return [{ kind: 'setting', label: 'Formats per role', href: null, severity: 'low', detail: 'No role loses a format; schedules keep working.' }];
      return removed.map((r) => ({ kind: 'schedule' as const, label: `Role ${r.role} loses ${r.format}`, href: '/exports/schedules', severity: 'high' as const, detail: `${counts.schedules} scheduled export(s) use report formats; a schedule that asked for ${r.format} for ${r.role} can no longer run in that format.` }));
    },
  },
  {
    key: 'reports.hidden',
    label: 'Hidden reports',
    valueSchema: z.array(z.string().trim().min(1).max(120)).max(500),
    defaultValue: [],
    scheduleKinds: ['view'],
    impacts: (current, proposed, counts) => {
      const before = new Set(Array.isArray(current) ? (current as unknown[]) : []);
      const after = new Set(Array.isArray(proposed) ? (proposed as unknown[]) : []);
      const added = [...after].filter((x) => !before.has(x));
      if (!added.length) return [{ kind: 'setting', label: 'Hidden reports', href: null, severity: 'low', detail: 'No report is newly hidden.' }];
      return added.map((x) => ({ kind: 'schedule' as const, label: `Report hidden: ${String(x)}`, href: '/reports', severity: 'high' as const, detail: `The report leaves the library; ${counts.schedules} scheduled export(s) read report settings and must be checked against the hidden list.` }));
    },
  },
  {
    key: 'reports.row_limit',
    label: 'Row limit',
    valueSchema: z.number().int().min(100).max(1000000),
    defaultValue: 10000,
    scheduleKinds: ['all'],
    impacts: (current, proposed, counts) => {
      const c = num(current); const p = num(proposed);
      if (c !== null && p !== null && p < c) return [{ kind: 'schedule', label: 'Exports truncate sooner', href: '/exports/schedules', severity: 'high', detail: `The row limit drops from ${c} to ${p}; ${counts.schedules} scheduled export(s) may lose rows they used to write.` }];
      return [{ kind: 'schedule', label: 'Row limit', href: '/exports/schedules', severity: 'low', detail: 'The limit does not drop, so no export loses rows.' }];
    },
  },
  {
    key: 'reports.retention_days',
    label: 'Delivery retention',
    valueSchema: z.number().int().min(1).max(3650),
    defaultValue: 365,
    scheduleKinds: ['all'],
    impacts: (current, proposed, counts) => {
      const c = num(current); const p = num(proposed);
      if (c !== null && p !== null && p < c) return [{ kind: 'setting', label: 'Deliveries purge sooner', href: '/reports/packs', severity: 'high', detail: `Retention drops from ${c} to ${p} days; archived packs older than ${p} days are purged, including ${counts.schedules} scheduled export(s) still listed.` }];
      return [{ kind: 'setting', label: 'Delivery retention', href: '/reports/packs', severity: 'low', detail: 'Retention does not drop, so nothing is purged sooner.' }];
    },
  },
  {
    key: 'reports.snapshot_retention_days',
    label: 'Snapshot retention',
    valueSchema: z.number().int().min(1).max(3650),
    defaultValue: 90,
    scheduleKinds: ['pack'],
    impacts: (current, proposed, counts) => {
      const c = num(current); const p = num(proposed);
      if (c !== null && p !== null && p < c) return [{ kind: 'setting', label: 'Snapshots purge sooner', href: '/reports/packs', severity: 'medium', detail: `Snapshot retention drops from ${c} to ${p} days; pack versions lose the snapshots their comparisons read, and ${counts.schedules} scheduled export(s) run against the shorter retention.` }];
      return [{ kind: 'setting', label: 'Snapshot retention', href: '/reports/packs', severity: 'low', detail: 'Retention does not drop.' }];
    },
  },
  {
    key: 'reports.default_recipients_per_team',
    label: 'Default recipients per team',
    valueSchema: z.record(z.string(), z.array(z.string().max(200)).max(50)),
    defaultValue: {},
    scheduleKinds: ['mail'],
    impacts: (current, proposed, counts) => {
      const same = JSON.stringify(current) === JSON.stringify(proposed);
      if (same) return [{ kind: 'setting', label: 'Default recipients per team', href: null, severity: 'low', detail: 'Nothing changes.' }];
      return [{ kind: 'user', label: 'Default recipients change', href: '/exports/schedules', severity: 'medium', detail: `${counts.schedules} mailed schedule(s) send to different default recipients from the next run.` }];
    },
  },
  {
    key: 'reports.default_format',
    label: 'Default format',
    valueSchema: z.enum(['xlsx', 'pdf']),
    defaultValue: 'xlsx',
    scheduleKinds: ['all'],
    impacts: (current, proposed, counts) =>
      current === proposed
        ? [{ kind: 'setting', label: 'Default format', href: null, severity: 'low', detail: 'Nothing changes.' }]
        : [{ kind: 'schedule', label: `New exports default to ${String(proposed)}`, href: '/exports/schedules', severity: 'medium', detail: `${counts.schedules} scheduled export(s) that use the default format change their file form from the next run.` }],
  },
  {
    key: 'reports.mail_language',
    label: 'Mail language',
    valueSchema: z.enum(['ar', 'en']),
    defaultValue: 'ar',
    scheduleKinds: ['mail'],
    impacts: (current, proposed, counts) =>
      current === proposed
        ? [{ kind: 'setting', label: 'Mail language', href: null, severity: 'low', detail: 'Nothing changes.' }]
        : [{ kind: 'user', label: `Scheduled report mail switches to ${String(proposed) === 'ar' ? 'Arabic' : 'English'}`, href: '/exports/schedules', severity: 'low', detail: `${counts.schedules} mailed schedule(s) change language from the next run; the files themselves do not change.` }],
  },
  {
    key: 'reports.public_share',
    label: 'Signed-link sharing',
    valueSchema: z.object({ enabled: z.boolean() }).strict(),
    defaultValue: { enabled: false },
    scheduleKinds: [],
    impacts: (current, proposed) => {
      const was = (current as { enabled?: unknown } | null)?.enabled === true;
      const now = (proposed as { enabled?: unknown } | null)?.enabled === true;
      if (was && !now) return [{ kind: 'link', label: 'Signed links stop working', href: '/reports', severity: 'high', detail: 'Sharing is switched off: every signed report link stops opening.' }];
      if (!was && now) return [{ kind: 'link', label: 'Signed links open', href: '/reports', severity: 'medium', detail: 'Sharing is switched on: reports can be opened from a signed link without signing in.' }];
      return [{ kind: 'setting', label: 'Signed-link sharing', href: null, severity: 'low', detail: 'Nothing changes.' }];
    },
  },
  {
    key: 'reports.company_contacts',
    label: 'Company contacts',
    valueSchema: z.object({ enabled: z.boolean() }).strict(),
    defaultValue: { enabled: true },
    scheduleKinds: ['mail'],
    impacts: (current, proposed, counts) => {
      const was = (current as { enabled?: unknown } | null)?.enabled === true;
      const now = (proposed as { enabled?: unknown } | null)?.enabled === true;
      if (was && !now) return [{ kind: 'user', label: 'Company contacts stop receiving reports', href: '/exports/schedules', severity: 'medium', detail: `${counts.schedules} mailed schedule(s) no longer send to company contacts.` }];
      return [{ kind: 'setting', label: 'Company contacts', href: null, severity: 'low', detail: 'Nothing changes, or contacts start receiving reports.' }];
    },
  },
  {
    key: 'reports.header_text_en',
    label: 'Header text (English)',
    valueSchema: z.string().max(500),
    defaultValue: '',
    scheduleKinds: [],
    impacts: (current, proposed) =>
      current === proposed
        ? [{ kind: 'setting', label: 'Header text (English)', href: null, severity: 'low', detail: 'Nothing changes.' }]
        : [{ kind: 'setting', label: 'Header text (English)', href: '/reports', severity: 'low', detail: 'Only new exports carry the new header; past files do not change.' }],
  },
  {
    key: 'reports.header_text_ar',
    label: 'Header text (Arabic)',
    valueSchema: z.string().max(500),
    defaultValue: '',
    scheduleKinds: [],
    impacts: (current, proposed) =>
      current === proposed
        ? [{ kind: 'setting', label: 'Header text (Arabic)', href: null, severity: 'low', detail: 'Nothing changes.' }]
        : [{ kind: 'setting', label: 'Header text (Arabic)', href: '/reports', severity: 'low', detail: 'Only new exports carry the new header; past files do not change.' }],
  },
];

export function reportSettingDef(key: string): ReportSettingDef | undefined {
  return REPORT_SETTINGS.find((d) => d.key === key);
}

export function previewReportSettingImpacts(key: string, current: unknown, proposed: unknown, counts: { schedules: number; subscriptions: number }): { impacts: ReportSettingImpact[]; requires_confirmation: boolean } {
  const def = reportSettingDef(key);
  if (!def) throw new Error(`unknown report setting: ${key}`);
  const parsed = def.valueSchema.safeParse(proposed);
  if (!parsed.success) throw new Error(`invalid value for ${key}`);
  const impacts = def.impacts(current ?? def.defaultValue, parsed.data, counts);
  return { impacts, requires_confirmation: impacts.some((i) => i.severity === 'high') };
}
