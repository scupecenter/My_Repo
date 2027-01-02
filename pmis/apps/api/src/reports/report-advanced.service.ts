import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import {
  ADVANCED_DEFAULTS, REPORT_FORMATS, advancedSettingsSchema, calculatedFieldsSchema, consistencyProblem,
  diffCsv, diffRuns, packProblem, packSchema, performanceFlags, renderModel, reportLayoutSchema,
  type AdvancedSettings, type PackSection,
} from './report-advanced.rules';
import { ReportsService, type ReportRun } from './reports.service';

const runParams = z.object({
  region_id: z.number().int().min(1).max(99).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  company_id: z.string().uuid().optional(),
  group_by: z.enum(['state', 'region', 'record_type', 'site_code']).optional(),
  layout: reportLayoutSchema.optional(),
  calculated_fields: calculatedFieldsSchema.optional(),
  definition_version: z.number().int().min(1).max(100000).optional(),
}).strict();
const compareBody = z.object({
  left: runParams, right: runParams,
  key_column: z.string().regex(/^[a-z][a-z0-9_]{0,79}$/).default('site_code'),
  format: z.enum(['json', 'csv']).default('json'),
}).strict();
const settingsBody = advancedSettingsSchema.extend({ reason: z.string().trim().min(3).max(1000) }).strict();

interface PackRow { id: string; name: string; name_ar: string | null; sections: PackSection[]; shared: boolean; mine: boolean }

/**
 * Report Center advanced (11710): settings, custom packs, comparison and
 * performance analytics over the ready reports. Every figure still comes from
 * ReportsService.run under the caller's own grants; a pack section or a
 * comparison side the caller may not read is refused or named missing, never
 * widened. No public link and no drag-and-drop designer (ADR 0016).
 */
@Injectable()
export class ReportAdvancedService {
  constructor(private readonly door: DbDoorService, private readonly reports: ReportsService) {}

  async settings(): Promise<AdvancedSettings & { version: number; can_edit: boolean }> {
    try {
      const rows = await this.door.queryRows<{ r: AdvancedSettings & { version: number; can_edit: boolean } }[]>(
        Prisma.sql`SELECT reports_advanced_state() AS r`);
      return rows[0]!.r;
    } catch {
      return { ...ADVANCED_DEFAULTS, version: 0, can_edit: false };
    }
  }

  async saveSettings(ifMatch: string | undefined, raw: unknown) {
    const { reason, ...cfg } = parse(settingsBody, raw);
    const version = ifMatch === undefined ? null : parseIfMatch(ifMatch);
    try {
      const rows = await this.door.queryRows<{ r: unknown }[]>(
        Prisma.sql`SELECT admin_set_reports_advanced(${JSON.stringify(cfg)}::jsonb, ${reason}::text, ${version}::int) AS r`);
      return rows[0]!.r;
    } catch (e) { throw mapDbError(e) ?? e; }
  }

  /** Compare two runs of one report: added, removed and changed rows, totals and group deltas. */
  async compare(auth: AuthContext, key: string, raw: unknown) {
    const cfg = await this.settings();
    if (!cfg.compare_enabled) throw problems.validation([{ path: '/compare_enabled', code: 'disabled', message: 'Report comparison is off in Settings > Reports > Advanced.' }]);
    if (!(await this.reports.resolveReportDef(key))) throw problems.notFound();
    const b = parse(compareBody, raw ?? {});
    const left = await this.reports.run(auth, key, b.left);
    const right = await this.reports.run(auth, key, b.right);
    const diff = diffRuns(left, right, b.key_column);
    const cap = cfg.compare_max_rows; // 0 = no limit; a positive cap is a
    // display top-N only, with the full totals beside it and the full CSV.
    const top = <T,>(rows: T[]): T[] => (cap > 0 ? rows.slice(0, cap) : rows);
    return {
      key, title_en: left.title_en, title_ar: left.title_ar,
      left: { as_of: left.as_of, params: left.params, totals: left.totals, layout: left.layout, definition_version: b.left.definition_version ?? null },
      right: { as_of: right.as_of, params: right.params, totals: right.totals, layout: right.layout, definition_version: b.right.definition_version ?? null },
      ...diff,
      added: top(diff.added), removed: top(diff.removed), changed: top(diff.changed),
      added_total: diff.added.length, removed_total: diff.removed.length, changed_total: diff.changed.length,
      diff_truncated: cap > 0 && (diff.added.length > cap || diff.removed.length > cap || diff.changed.length > cap),
      // 8423 export: the same diff as CSV, one row per changed cell.
      ...(b.format === 'csv' ? { csv: diffCsv(diff) } : {}),
    };
  }

  /**
   * Cross-format consistency (8427): run once, build the one rendering
   * model for screen/print/PDF/XLSX/CSV/schedule and prove they carry the
   * same columns, totals, direction and numerals. A mismatch is named and,
   * when the admin setting is on, blocks publishing (pack save/run).
   */
  async consistencyCheck(auth: AuthContext, key: string, raw: unknown) {
    if (!(await this.reports.resolveReportDef(key))) throw problems.notFound();
    const run = await this.reports.run(auth, key, raw ?? {});
    const models = REPORT_FORMATS.map((f) => renderModel(run, undefined, f));
    const problem = consistencyProblem(models);
    return {
      key, as_of: run.as_of, ok: problem === null, problem,
      layout: run.layout, consistency: run.consistency,
      formats: models.map((m) => ({ format: m.format, hash: m.hash, columns: m.columns, totals: m.totals, direction: m.direction, numerals: m.numerals })),
    };
  }

  /** Per-run quality history (8425), settings editors. */
  async quality(daysRaw?: string) {
    const days = daysRaw === undefined ? 30 : Number(daysRaw);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      throw problems.validation([{ path: '/days', code: 'invalid', message: 'days is a whole number from 1 to 3650.' }]);
    }
    try {
      const rows = await this.door.queryRows<{ r: unknown }[]>(
        Prisma.sql`SELECT report_quality_json(${days}::int) AS r`);
      return rows[0]!.r;
    } catch (e) { throw mapDbError(e) ?? e; }
  }

  /** Invalidate materialized snapshots (8426): one report, or all when no key. Settings editors. */
  async invalidateCache(raw: unknown) {
    const b = parse(z.object({ report_key: z.string().trim().min(1).max(60).optional(), reason: z.string().trim().min(3).max(1000) }).strict(), raw ?? {});
    try {
      const rows = await this.door.queryRows<{ r: unknown }[]>(
        Prisma.sql`SELECT report_cache_invalidate(${b.report_key ?? null}::text, ${b.reason}::text) AS r`);
      return rows[0]!.r;
    } catch (e) { throw mapDbError(e) ?? e; }
  }

  async listPacks() {
    const rows = await this.door.queryRows<{ r: { items: PackRow[] } }[]>(Prisma.sql`SELECT report_pack_list() AS r`);
    return rows[0]!.r;
  }

  async savePack(raw: unknown) {
    const cfg = await this.settings();
    const b = parse(packSchema, raw);
    const problem = packProblem(b.sections, cfg.max_pack_sections);
    if (problem) throw problems.validation([{ path: '/sections', code: 'invalid', message: problem }]);
    for (const s of b.sections) {
      if (s.report_key && !(await this.reports.resolveReportDef(s.report_key))) {
        throw problems.validation([{ path: '/sections', code: 'invalid', message: `Unknown report ${s.report_key} in section ${s.key}.` }]);
      }
    }
    try {
      const rows = await this.door.queryRows<{ r: PackRow }[]>(
        Prisma.sql`SELECT report_pack_save(${JSON.stringify(b)}::jsonb) AS r`);
      return rows[0]!.r;
    } catch (e) { throw mapDbError(e) ?? e; }
  }

  async removePack(id: string): Promise<void> {
    if (!z.string().uuid().safeParse(id).success) throw problems.notFound();
    try {
      await this.door.execute(Prisma.sql`SELECT report_pack_remove(${id}::uuid)`);
    } catch (e) { throw mapDbError(e) ?? e; }
  }

  /**
   * Run a pack: every section in order, each report read under the caller's own
   * access with its saved layout and calculated fields, so screen, print,
   * export and schedule carry the same layout descriptor per section. A
   * required section that cannot be read is named in missing_required.
   */
  async runPack(auth: AuthContext, id: string) {
    if (!z.string().uuid().safeParse(id).success) throw problems.notFound();
    let pack: PackRow;
    try {
      const rows = await this.door.queryRows<{ r: PackRow }[]>(Prisma.sql`SELECT report_pack_get(${id}::uuid) AS r`);
      pack = rows[0]!.r;
    } catch (e) { throw mapDbError(e) ?? e; }
    const sections: {
      key: string; title_en: string; title_ar: string; report_key: string | null;
      present: boolean; required: boolean; narrative?: string; run?: ReportRun; error?: string;
    }[] = [];
    for (const s of pack.sections) {
      if (!s.report_key) {
        sections.push({ key: s.key, title_en: s.title_en, title_ar: s.title_ar, report_key: null, required: s.required, present: (s.narrative ?? '').trim().length > 0, narrative: s.narrative });
        continue;
      }
      try {
        const run = await this.reports.run(auth, s.report_key, s.params ?? {});
        sections.push({ key: s.key, title_en: s.title_en, title_ar: s.title_ar, report_key: s.report_key, required: s.required, present: true, run });
      } catch {
        sections.push({ key: s.key, title_en: s.title_en, title_ar: s.title_ar, report_key: s.report_key, required: s.required, present: false, error: 'not_readable' });
      }
    }
    const missing = sections.filter((s) => s.required && !s.present).map((s) => s.key);
    // 8427: a section whose formats disagree blocks publishing the pack.
    const cfg = await this.settings();
    const inconsistent = sections
      .filter((s) => s.run && new Set(Object.values(s.run.consistency)).size > 1)
      .map((s) => s.key);
    const blocked = cfg.consistency_block_publish && inconsistent.length > 0;
    return {
      id: pack.id, name: pack.name, name_ar: pack.name_ar, as_of: new Date().toISOString(),
      sections, missing_required: missing, inconsistent_sections: inconsistent,
      complete: missing.length === 0 && !blocked,
      schedule_payload: { pack_id: pack.id, sections: sections.map((s) => ({ key: s.key, layout_hash: s.run?.layout.hash ?? null })) },
    };
  }

  /** Performance analytics (settings editors): runs, duration, failures, slow and unused reports. */
  async performance(daysRaw?: string) {
    const days = daysRaw === undefined ? 30 : Number(daysRaw);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      throw problems.validation([{ path: '/days', code: 'invalid', message: 'days is a whole number from 1 to 3650.' }]);
    }
    try {
      const rows = await this.door.queryRows<{ r: { days: number; settings: AdvancedSettings; items: Record<string, unknown>[] } }[]>(
        Prisma.sql`SELECT report_performance_json(${days}::int) AS r`);
      const out = rows[0]!.r;
      const cfg = { ...ADVANCED_DEFAULTS, ...out.settings };
      return {
        ...out,
        items: out.items.map((i) => ({
          ...i,
          flags: performanceFlags({
            runs: Number(i.runs ?? 0), p95_ms: i.p95_ms === null ? null : Number(i.p95_ms),
            failures: Number(i.failures ?? 0), last_run_at: (i.last_run_at as string | null) ?? null,
          }, cfg),
        })),
      };
    } catch (e) { throw mapDbError(e) ?? e; }
  }
}
