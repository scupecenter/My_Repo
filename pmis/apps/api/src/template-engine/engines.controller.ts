import { Body, Controller, Get, Headers, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { StepUpService } from '../auth/step-up.service';
import { etagHeader, parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { Prisma } from '../generated/prisma/client';
import { ImportProfileRegistry, parsePastedRows } from '../imports/import-runner';
import { placeholderErrors, renderTemplate, TEMPLATE_KINDS, type TemplateKindKey } from './template-engine';

const renderBody = z.object({
  kind: z.enum(['library', 'field_form', 'intake', 'record_template', 'custom_field', 'register', 'mail']),
  body: z.string().max(100000),
  data: z.record(z.string(), z.unknown()).default({}),
  mode: z.enum(['text', 'html']).default('text'),
}).strict();

const pasteBody = z.object({
  text: z.string().max(2000000),
  fields: z.array(z.string().trim().min(1).max(60)).min(1).max(100),
  delimiter: z.enum(['\t', ',', ';']).optional(),
  header: z.boolean().optional(),
}).strict();

const mappingLearnBody = z.object({
  profile_key: z.string().trim().regex(/^[a-z][a-z0-9_.-]{1,79}$/),
  mappings: z.array(z.object({ source_header: z.string().trim().min(1).max(200), target_field: z.string().trim().min(1).max(120) }).strict()).min(1).max(200),
  reason: z.string().trim().min(3).max(1000),
}).strict();
const mappingSuggestBody = z.object({
  profile_key: z.string().trim().regex(/^[a-z][a-z0-9_.-]{1,79}$/),
  headers: z.array(z.string().max(200)).max(200),
}).strict();
const mappingLearnBody = z.object({
  profile_key: z.string().trim().regex(/^[a-z][a-z0-9_.-]{1,79}$/),
  mappings: z.array(z.object({ source_header: z.string().trim().min(1).max(200), target_field: z.string().trim().min(1).max(120) }).strict()).min(1).max(200),
  reason: z.string().trim().min(3).max(1000),
}).strict();
const mappingSuggestBody = z.object({
  profile_key: z.string().trim().regex(/^[a-z][a-z0-9_.-]{1,79}$/),
  headers: z.array(z.string().max(200)).max(200),
}).strict();
const settingsBody = z.object({
  reason: z.string().trim().min(3).max(1000),
  import: z.object({ enabled: z.boolean(), paste_max_rows: z.number().int().min(1).max(50000), inbox_enabled: z.boolean() }).strict(),
  export: z.object({ enabled: z.boolean(), notify_on_done: z.boolean(), retention_days: z.number().int().min(1).max(90) }).strict(),
  templates: z.object({ enabled: z.boolean(), render_preview: z.boolean(), sanitize_html: z.boolean() }).strict(),
}).strict();

interface EnginesSettings {
  import: { enabled: boolean; paste_max_rows: number; inbox_enabled: boolean };
  export: { enabled: boolean; notify_on_done: boolean; retention_days: number };
  templates: { enabled: boolean; render_preview: boolean; sanitize_html: boolean };
  version: number;
  can_edit: boolean;
}

/**
 * Engine unification G (migration 10900, contract 0.15.10900): the registry reads and the settings of the three
 * unified engines (import, export/print, templates/forms). Registry reads are for every signed-in user (keys,
 * labels, modules and status only — no data). The render preview renders the caller's own body and data through
 * the one renderer/sanitizer and stores nothing. Settings change only by a System Admin with reason, step-up and
 * If-Match, audited in the database door; the export door and the preview read the same setting.
 */
@Controller('engines')
export class EnginesController {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService, private readonly importProfilesRegistry: ImportProfileRegistry) {}

  @Get('import/profiles')
  importProfiles() {
    return { items: this.importProfilesRegistry.profiles() };
  }

  /** Paste alignment preview: pasted TSV/CSV becomes staged rows through the one import runner; stores nothing. */
  @Post('import/paste-preview')
  async pastePreview(@Body() raw: unknown) {
    const b = parse(pasteBody, raw);
    const settings = await this.settings();
    if (!settings.import.enabled) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'The import engine is switched off by a System Admin (Settings > Engines).' });
    }
    return parsePastedRows(b.text, b.fields, { delimiter: b.delimiter, header: b.header, maxRows: settings.import.paste_max_rows });
  }

  /** Learned column mapping (10960): learn confirmed mappings, suggest them back; off by default in Settings. */
  @Post('import/column-mapping/learn')
  async mappingLearn(@Auth() auth: AuthContext, @Body() raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    void auth;
    const b = parse(mappingLearnBody, raw);
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT import_mapping_learn(${b.profile_key}::text, ${JSON.stringify(b.mappings)}::jsonb, ${b.reason}::text) AS j`);
    return rows[0]!.j;
  }

  @Post('import/column-mapping/suggest')
  async mappingSuggest(@Body() raw: unknown) {
    const b = parse(mappingSuggestBody, raw);
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT import_mapping_suggest(${b.profile_key}::text, ${JSON.stringify(b.headers)}::jsonb) AS j`);
    return rows[0]!.j;
  }

  /** Learned column mapping (10960): learn confirmed mappings, suggest them back; off by default in Settings. */
  @Post('import/column-mapping/learn')
  async mappingLearn(@Auth() auth: AuthContext, @Body() raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    void auth;
    const b = parse(mappingLearnBody, raw);
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT import_mapping_learn(${b.profile_key}::text, ${JSON.stringify(b.mappings)}::jsonb, ${b.reason}::text) AS j`);
    return rows[0]!.j;
  }

  @Post('import/column-mapping/suggest')
  async mappingSuggest(@Body() raw: unknown) {
    const b = parse(mappingSuggestBody, raw);
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT import_mapping_suggest(${b.profile_key}::text, ${JSON.stringify(b.headers)}::jsonb) AS j`);
    return rows[0]!.j;
  }

  @Get('templates/kinds')
  templateKinds() {
    return { items: TEMPLATE_KINDS };
  }

  @Post('templates/render')
  async render(@Body() raw: unknown) {
    const b = parse(renderBody, raw);
    const settings = await this.settings();
    if (!settings.templates.enabled || !settings.templates.render_preview) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'The template render preview is switched off by a System Admin (Settings > Engines).' });
    }
    const errs = placeholderErrors(b.kind as TemplateKindKey, b.body);
    if (errs.length) throw problems.validation(errs);
    // HTML preview is only ever answered sanitized: with the sanitizer switched off the html mode is refused,
    // never answered as raw markup under a text label.
    if (b.mode === 'html' && !settings.templates.sanitize_html) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'The HTML sanitizer is switched off by a System Admin (Settings > Engines); the html render preview needs it on.' });
    }
    return { kind: b.kind, mode: b.mode, rendered: renderTemplate(b.body, b.data, { mode: b.mode }) };
  }

  @Get('settings')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const s = await this.settings();
    res.setHeader('ETag', etagHeader(s.version));
    return s;
  }

  @Put('settings')
  async putSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() raw: unknown, @Res({ passthrough: true }) res: Response) {
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(settingsBody, raw);
    const rows = await this.db.tx.$queryRaw<{ j: EnginesSettings }[]>(Prisma.sql`
      SELECT admin_set_engines_settings(${JSON.stringify({ import: b.import, export: b.export, templates: b.templates })}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    const s = rows[0]!.j;
    res.setHeader('ETag', etagHeader(s.version));
    return s;
  }

  private async settings(): Promise<EnginesSettings> {
    const rows = await this.db.tx.$queryRaw<{ j: EnginesSettings }[]>(Prisma.sql`SELECT engines_settings_json() AS j`);
    return rows[0]!.j;
  }
}
