import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { parse } from '../common/zod';
import { ProblemException, problems } from '../common/problem';
import { limit } from '../common/ops-limits';
import { DbService } from '../db/db.service';
import { LogsService } from '../logs/logs.service';
import { settingsAuditExportQuerySchema, type SettingsAuditExportQuery } from './settings-audit.schema';

/** One row of the settings audit log, as the Audit Log screen already shapes it (subset). */
export interface SettingsAuditRow {
  id: number;
  at: string;
  actor: { id: string; display_name: string; employee_id: string | null } | null;
  action: string;
  setting: string;
  reason: string | null;
  before: unknown;
  after: unknown;
}

const CSV_HEADER = ['id', 'at', 'actor', 'actor_employee_id', 'action', 'setting', 'reason', 'before', 'after'] as const;

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * C2-5: export/print of the general settings audit log (item: export/print of the settings audit
 * log (JSON/CSV) + actor/date filters). One engine with the Audit Log export (P2-5 in S2-6 is the
 * same engine for PMO): the rows come from the same reader (`log_audit_read`) and the same
 * counter (`log_audit_count`) as `GET /audit-log`, so the export never sees a row the reader may
 * not see and never cuts a row — above the export cap (`export.max_rows`, Settings > Security >
 * Limits) the export is refused with 422 `too_many_rows`, or runs as the existing `audit_export`
 * job (202) when no section filter is on. The print view is the Configuration changes page
 * itself (the web prints it); the file is the archivable document (JSON/CSV).
 *
 * Retention: the audit log is append-only and no audit retention window is configured on this
 * system yet (the audit retention setting lands with #3829, approved, unmerged); what retention
 * has purged never appears, and the file header says so. When a `logs.retention.audit_log_days`
 * value exists in the settings table, the header carries it.
 * Rights: a System Admin, or the `export` grant on `audit` — the same door as the Audit Log
 * export (`POST /audit-log/exports`). The reader rules of `log_audit_read` also limit the rows.
 */
@Injectable()
export class SettingsAuditService {
  constructor(private readonly db: DbService, private readonly logs: LogsService) {}

  /** The export cap per file: the export.max_rows limit (Settings > Security > Limits). */
  get exportMaxRows(): number { return limit('export.max_rows'); }

  private async requireExport(auth: AuthContext): Promise<void> {
    if (auth.state.isAdmin) return;
    const r = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT app_has_permission(${auth.user.id}::uuid, 'audit', 'export'::"PermissionAction") AS ok`);
    if (!r[0]?.ok) throw new ProblemException(403, 'action_forbidden', { detail: 'You need the export grant for this log.' });
  }

  private baseFilters(q: SettingsAuditExportQuery): Record<string, unknown> {
    return {
      entity_type: 'setting',
      ...(q.actor ? { actor_id: q.actor } : {}),
      ...(q.from ? { from: q.from } : {}),
      ...(q.to ? { to: q.to } : {}),
      ...(q.setting ? { entity_id: q.setting } : {}),
    };
  }

  /** Exact count of the settings rows in the period (before the section narrowing). */
  private async count(q: SettingsAuditExportQuery): Promise<number> {
    const r = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`SELECT log_audit_count(${JSON.stringify(this.baseFilters(q))}::jsonb) AS n`);
    return Number(r[0]?.n ?? 0);
  }

  /** The rows, newest first, narrowed by section (`ops` matches `ops.*` and `ops` itself). */
  private async rows(q: SettingsAuditExportQuery): Promise<SettingsAuditRow[]> {
    const section = q.section?.trim() ?? null;
    const sectionLike = section === null ? null : `${section}.%`;
    const f = this.baseFilters(q);
    const raw = await this.db.tx.$queryRaw<{
      id: bigint; at_text: string; actor_id: string | null; action: string; entity_id: string | null;
      before: unknown; after: unknown; reason: string | null;
    }[]>(Prisma.sql`SELECT a.id, log_ts_text(a.at) AS at_text, a.actor_id, a.action, a.entity_id, a.before, a.after, a.reason
      FROM log_audit_read(${JSON.stringify(f)}::jsonb, ${this.exportMaxRows + 1}::int) a
      WHERE (${section}::text IS NULL OR a.entity_id = ${section}::text OR a.entity_id LIKE ${sectionLike}::text)
      ORDER BY a.at DESC, a.id DESC`);
    const ids = [...new Set(raw.map((r) => r.actor_id).filter((x): x is string => !!x))];
    const users = ids.length === 0 ? [] : await this.db.tx.$queryRaw<{ id: string; display_name: string; employee_id: string | null }[]>(
      Prisma.sql`SELECT id::text AS id, display_name, employee_id FROM users WHERE id = ANY(${ids}::uuid[])`);
    const byId = new Map(users.map((u) => [u.id, u]));
    return raw.map((r) => ({
      id: Number(r.id), at: r.at_text,
      actor: r.actor_id ? (byId.get(r.actor_id) ?? { id: r.actor_id, display_name: '', employee_id: null }) : null,
      action: r.action, setting: r.entity_id ?? '', reason: r.reason, before: r.before ?? null, after: r.after ?? null,
    }));
  }

  /** The retention the file header declares: the configured audit window, if one exists yet. */
  private async retentionDays(): Promise<number | null> {
    const r = await this.db.tx.$queryRaw<{ value: { audit_log_days?: unknown } | null }[]>(
      Prisma.sql`SELECT value FROM settings WHERE key = 'logs.retention.audit_log_days'`);
    const v = r[0]?.value?.audit_log_days;
    return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null;
  }

  private header(rowCount: number, q: SettingsAuditExportQuery, retentionDays: number | null, sectionNarrowed: boolean) {
    return {
      exported_at: new Date().toISOString(),
      filters: { actor: q.actor ?? null, from: q.from ?? null, to: q.to ?? null, setting: q.setting ?? null, section: q.section ?? null },
      row_count: rowCount,
      max_rows: this.exportMaxRows,
      section_narrowed: sectionNarrowed,
      retention: {
        audit_log_days: retentionDays,
        note: retentionDays === null
          ? 'The audit log is append-only and no audit retention window is configured on this system yet, so the export covers every matching row; rows purged by retention, if any, never appear.'
          : `Audit rows older than ${retentionDays} days are purged by retention and never appear in the export.`,
      },
    };
  }

  private fileName(format: 'json' | 'csv'): string {
    return `settings-audit-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.${format}`;
  }

  /** The file parts; the controller sets the download headers (the repo's downloadHeaders style). */
  private toFile(items: SettingsAuditRow[], q: SettingsAuditExportQuery, retentionDays: number | null, sectionNarrowed: boolean): { body: Buffer; contentType: string; filename: string } {
    if (q.format === 'csv') {
      const head = this.header(items.length, q, retentionDays, sectionNarrowed);
      const lines = [
        `# settings audit export; exported_at=${head.exported_at}; row_count=${head.row_count}; retention: ${head.retention.note}`,
        CSV_HEADER.join(','),
        ...items.map((r) => [r.id, r.at, r.actor?.display_name ?? '', r.actor?.employee_id ?? '', r.action, r.setting, r.reason ?? '', r.before, r.after].map(csvCell).join(',')),
      ];
      return { body: Buffer.from(`﻿${lines.join('\r\n')}\r\n`, 'utf8'), contentType: 'text/csv; charset=utf-8', filename: this.fileName('csv') };
    }
    const body = { ...this.header(items.length, q, retentionDays, sectionNarrowed), items };
    return { body: Buffer.from(`${JSON.stringify(body, null, 2)}\n`, 'utf8'), contentType: 'application/json; charset=utf-8', filename: this.fileName('json') };
  }

  /**
   * GET /settings/audit/export. A probe (`probe=true`) answers only the count envelope.
   * Otherwise the file, unless the rows are above the cap: then a job (202, no section filter)
   * or a refusal (422, with a section filter — the shared job cannot narrow by section).
   */
  async export(auth: AuthContext, raw: Record<string, unknown>, onStarted: (go: () => void) => void): Promise<unknown> {
    await this.requireExport(auth);
    const q = parse(settingsAuditExportQuerySchema, raw);
    const total = await this.count(q);
    const sectionNarrowed = !!q.section && total > this.exportMaxRows;
    if (q.probe) {
      const rowCount = total <= this.exportMaxRows ? (await this.rows(q)).length : total;
      return { row_count: rowCount, max_rows: this.exportMaxRows, async_required: total > this.exportMaxRows, section_narrowed: sectionNarrowed };
    }
    if (total > this.exportMaxRows) {
      if (q.section) {
        await this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write('audit_log.export_refused'::text, 'audit_log'::text, NULL, NULL,
          ${JSON.stringify({ filters: this.baseFilters(q), section: q.section, matching_rows: total, max_rows: this.exportMaxRows })}::jsonb, NULL)`);
        throw new ProblemException(422, 'too_many_rows', {
          detail: `${total} settings rows match, more than ${this.exportMaxRows} per file. Narrow the filters (for example a shorter date range) or export the period in parts.`,
          extra: { row_count: total, max_rows: this.exportMaxRows },
          errors: [{ path: '/from', code: 'too_many_rows', message: 'Choose a shorter period or more filters.' }],
        });
      }
      const job = await this.logs.startExport(auth, 'audit_export',
        { entity_type: 'setting', ...(q.actor ? { actor_id: q.actor } : {}), ...(q.from ? { from: q.from } : {}), ...(q.to ? { to: q.to } : {}), ...(q.setting ? { entity_id: q.setting } : {}) },
        undefined, onStarted);
      return { job, download: `/audit-log/exports/${(job as { id: string }).id}/download`, async: true };
    }
    const items = await this.rows(q);
    if (items.length > this.exportMaxRows) throw problems.validation([{ path: '/from', code: 'too_many_rows', message: 'Choose a shorter period or more filters.' }]);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write('settings_audit.export_done'::text, 'audit_log'::text, NULL, NULL,
      ${JSON.stringify({ filters: this.baseFilters(q), section: q.section ?? null, row_count: items.length, format: q.format })}::jsonb, NULL)`);
    return this.toFile(items, q, await this.retentionDays(), false);
  }
}
