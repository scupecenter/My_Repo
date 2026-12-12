import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { BUILT_IN_TEMPLATES, renderPrintPreview, type LayoutTemplate } from './report-layout-templates';

/**
 * C1-15 (migration 10322): layout templates (narrow table / cards / chart)
 * and print preview. The database owns the templates and the per-report
 * choices; the preview is a pure render (nothing is written before save).
 */

const reason = z.string().trim().min(3).max(1000);
const settingsBody = z.object({
  shared_templates_enabled: z.boolean(),
  default_template: z.enum(['narrow_table', 'cards', 'chart']),
  print_simplified: z.boolean(),
  print_rows_limit: z.number().int().min(10).max(5000),
  reason,
}).strict();
const templateBody = z.object({
  name_en: z.string().trim().min(1).max(120),
  name_ar: z.string().trim().min(1).max(120),
  kind: z.enum(['narrow_table', 'cards', 'chart']),
  definition: z.object({
    density: z.enum(['compact', 'comfortable']),
    show_totals: z.boolean(),
    card_fields: z.array(z.string().max(120)).max(20).optional(),
    chart: z.object({ type: z.enum(['bar', 'line', 'pie']) }).strict().optional(),
    print: z.object({
      page_size: z.literal('A4'),
      orientation: z.enum(['portrait', 'landscape']),
      simplified: z.boolean(),
    }).strict(),
  }).strict(),
  scope: z.enum(['personal', 'shared']),
  reason,
}).strict();
const applyBody = z.object({
  template_key: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/),
  overrides: z.object({
    hidden_columns: z.array(z.string().max(120)).max(400).optional(),
    column_order: z.array(z.string().max(120)).max(400).optional(),
    column_widths: z.record(z.string(), z.number().int().min(20).max(600)).optional(),
  }).strict().optional(),
  reason,
}).strict();
const previewBody = z.object({
  template_key: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/),
  title: z.string().trim().min(1).max(200),
  header: z.string().trim().max(500).optional(),
  footer: z.string().trim().max(500).optional(),
  logo_text: z.string().trim().max(120).optional(),
  columns: z.array(z.string().trim().min(1).max(120)).min(1).max(50),
  rows: z.array(z.record(z.string(), z.unknown())).max(5000),
  totals: z.record(z.string(), z.number()).optional(),
}).strict();

@Injectable()
export class ReportLayoutTemplatesService {
  constructor(private readonly db: DbService) {}

  /** GET /reports/layouts/settings: the layout settings, with the version for If-Match. */
  async getSettings() {
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT report_layouts_state() AS j`))[0]!.j;
  }

  /** PUT /reports/layouts/settings (If-Match): System Admin only. */
  async setSettings(ifMatch: string | undefined, raw: unknown) {
    const b = parse(settingsBody, raw);
    const { reason: r, ...cfg } = b;
    const version = parseIfMatch(ifMatch);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_set_report_layouts(${JSON.stringify(cfg)}::jsonb, ${r}::text, ${version}::int) AS j`))[0]!.j;
  }

  /** GET /reports/layouts/templates: the templates the caller may use (built-ins first). */
  async listTemplates(includeArchived = false) {
    const rows = (await this.db.tx.$queryRaw<{ j: unknown[] }[]>(Prisma.sql`
      SELECT report_layout_templates_json(${includeArchived}::boolean) AS j`))[0]!.j;
    return { templates: rows, built_in: BUILT_IN_TEMPLATES.map((t) => t.key) };
  }

  /** POST /reports/layouts/templates: save a template (personal, or shared with reports.manage_templates). */
  async saveTemplate(key: string, raw: unknown) {
    if (!/^[a-z][a-z0-9_]{1,60}$/.test(key)) throw problems.notFound();
    const b = parse(templateBody, raw);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_layout_template_save(${key}::text, ${b.name_en}::text, ${b.name_ar}::text, ${b.kind}::text,
        ${JSON.stringify(b.definition)}::jsonb, ${b.scope}::text, ${b.reason}::text) AS j`))[0]!.j;
  }

  /** POST /reports/layouts/templates/:key/archive: archive instead of deleting. */
  async archiveTemplate(key: string, raw: unknown) {
    if (!/^[a-z][a-z0-9_]{1,60}$/.test(key)) throw problems.notFound();
    const b = parse(z.object({ reason }).strict(), raw);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_layout_template_archive(${key}::text, ${b.reason}::text) AS j`))[0]!.j;
  }

  /** GET /reports/layouts/:reportKey: the layout the report uses (its choice, or the configured default). */
  async getChoice(reportKey: string) {
    if (!reportKey || reportKey.length > 120) throw problems.notFound();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_layout_choice_get(${reportKey}::text) AS j`))[0]!.j;
  }

  /** POST /reports/layouts/:reportKey/apply: apply a template to a report in one click (reports.edit). */
  async apply(reportKey: string, raw: unknown) {
    if (!reportKey || reportKey.length > 120) throw problems.notFound();
    const b = parse(applyBody, raw);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_layout_apply(${reportKey}::text, ${b.template_key}::text,
        ${JSON.stringify(b.overrides ?? {})}::jsonb, ${b.reason}::text) AS j`))[0]!.j;
  }

  /**
   * POST /reports/layouts/print-preview: render the A4 preview of a layout
   * (header/logo, footer, page numbers) with overflow warnings. Read-only:
   * nothing is written before the layout is saved.
   */
  async printPreview(raw: unknown) {
    const b = parse(previewBody, raw);
    const templates = (await this.listTemplates(false)).templates as LayoutTemplate[];
    const template = templates.find((t) => t.key === b.template_key)
      ?? BUILT_IN_TEMPLATES.find((t) => t.key === b.template_key);
    if (!template) throw problems.notFound();
    const settings = (await this.getSettings()) as { print_rows_limit: number };
    return renderPrintPreview(template, {
      title: b.title, header: b.header, footer: b.footer, logo_text: b.logo_text,
      columns: b.columns, rows: b.rows as Record<string, unknown>[], totals: b.totals,
    }, settings.print_rows_limit);
  }
}
