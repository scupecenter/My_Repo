import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { buildLineage, lineageProblem, type LineageDefinition } from './report-lineage.build';

/**
 * C1-14 (migration 10321): source index governance — freshness, quality,
 * certified reports, lineage. The database owns the stats cache, the
 * certification rows and the snapshots; this service only shapes the calls
 * and builds lineage graphs from report definitions.
 */

const reason = z.string().trim().min(3).max(1000);
const settingsBody = z.object({
  show_row_count: z.boolean(),
  show_last_updated: z.boolean(),
  show_quality: z.boolean(),
  stale_days: z.number().int().min(1).max(3650),
  certification_duration_days: z.number().int().min(1).max(3650),
  certification_review_warning_days: z.number().int().min(1).max(3650),
  certifier_role: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/),
  reason,
}).strict();
const qualityBody = z.object({ status: z.enum(['ok', 'warning', 'critical']), reason }).strict();
const noteBody = z.object({ note: z.string().trim().max(2000).optional(), reason }).strict();
const requestBody = z.object({ note: z.string().trim().max(2000).optional() }).strict();
const snapshotBody = z.object({
  run_id: z.string().trim().max(80).optional(),
  definition: z.object({
    report_key: z.string().trim().min(1).max(120),
    columns: z.array(z.object({
      name: z.string().trim().min(1).max(120),
      source_key: z.string().regex(/^src_[a-z][a-z0-9_]{1,60}$/),
      source_column: z.string().trim().min(1).max(120),
      transform: z.string().trim().max(200).optional(),
    }).strict()).min(1).max(400),
  }).strict(),
  visible_sources: z.array(z.string().regex(/^src_[a-z][a-z0-9_]{1,60}$/)).max(100).optional(),
}).strict();

@Injectable()
export class ReportSourceGovernanceService {
  constructor(private readonly db: DbService) {}

  /** GET /reports/source-index/settings: the index and certification settings, with the version for If-Match. */
  async getSettings() {
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT report_source_index_state() AS j`))[0]!.j;
  }

  /** PUT /reports/source-index/settings (If-Match): System Admin only. */
  async setSettings(ifMatch: string | undefined, raw: unknown) {
    const b = parse(settingsBody, raw);
    const { reason: r, ...cfg } = b;
    const version = parseIfMatch(ifMatch);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_set_report_source_index(${JSON.stringify(cfg)}::jsonb, ${r}::text, ${version}::int) AS j`))[0]!.j;
  }

  /** GET /reports/source-index?keys=src_a,src_b: the source cards (row count, last update, stale flag, quality). */
  async index(keys?: string) {
    const list = keys ? keys.split(',').map((k) => k.trim()).filter((k) => /^src_[a-z][a-z0-9_]{1,60}$/.test(k)) : null;
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_source_index_json(${list ? list : null}::text[]) AS j`))[0]!.j;
  }

  /** POST /reports/source-index/:sourceKey/refresh: recompute one source's cached metrics (approximate count, last update). */
  async refresh(sourceKey: string) {
    if (!/^src_[a-z][a-z0-9_]{1,60}$/.test(sourceKey)) throw problems.notFound();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_source_stats_refresh_one(${sourceKey}::text) AS j`))[0]!.j;
  }

  /** POST /reports/source-index/:sourceKey/quality: set a source's quality status (System Admin). Critical suspends certified reports that use it. */
  async setQuality(sourceKey: string, raw: unknown) {
    if (!/^src_[a-z][a-z0-9_]{1,60}$/.test(sourceKey)) throw problems.notFound();
    const b = parse(qualityBody, raw);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_source_quality_set(${sourceKey}::text, ${b.status}::text, ${b.reason}::text) AS j`))[0]!.j;
  }

  /** GET /reports/source-index/certifications/:reportKey: the certification state of one report, with its log. */
  async getCertification(reportKey: string) {
    if (!reportKey || reportKey.length > 120) throw problems.notFound();
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_certification_get(${reportKey}::text) AS j`))[0]!.j;
  }

  /** POST /reports/source-index/certifications/:reportKey/request: ask for certification. */
  async requestCertification(reportKey: string, raw: unknown) {
    if (!reportKey || reportKey.length > 120) throw problems.notFound();
    const b = parse(requestBody, raw);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_certification_request(${reportKey}::text, ${b.note ?? null}::text) AS j`))[0]!.j;
  }

  /** POST /reports/source-index/certifications/:reportKey/grant: certify for the configured term (reports.certify or System Admin). */
  async grantCertification(reportKey: string, raw: unknown) {
    if (!reportKey || reportKey.length > 120) throw problems.notFound();
    const b = parse(noteBody, raw);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_certification_grant(${reportKey}::text, ${b.note ?? null}::text, ${b.reason}::text) AS j`))[0]!.j;
  }

  /** POST /reports/source-index/certifications/:reportKey/revoke: withdraw certification (reports.certify or System Admin). */
  async revokeCertification(reportKey: string, raw: unknown) {
    if (!reportKey || reportKey.length > 120) throw problems.notFound();
    const b = parse(noteBody, raw);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_certification_revoke(${reportKey}::text, ${b.note ?? null}::text, ${b.reason}::text) AS j`))[0]!.j;
  }

  /** POST /reports/source-index/certifications/expire-check: the daily job's pass (expire lapsed terms, remind owners). */
  async expireCheck() {
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT report_certification_expire_check() AS j`))[0]!.j;
  }

  /** GET /reports/source-index/lineage/:reportKey?visible=src_a,src_b: the latest lineage snapshot, pruned to the visible sources. */
  async lineage(reportKey: string, visible?: string) {
    if (!reportKey || reportKey.length > 120) throw problems.notFound();
    const list = visible ? visible.split(',').map((k) => k.trim()).filter((k) => /^src_[a-z][a-z0-9_]{1,60}$/.test(k)) : null;
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_lineage_get(${reportKey}::text, ${list ? list : null}::text[]) AS j`))[0]!.j;
  }

  /** POST /reports/source-index/lineage/:reportKey/snapshot: build the lineage graph from a report definition and store it with the run. */
  async saveLineageSnapshot(reportKey: string, raw: unknown) {
    if (!reportKey || reportKey.length > 120) throw problems.notFound();
    const b = parse(snapshotBody, raw);
    const problem = lineageProblem(b.definition);
    if (problem) throw problems.validation([{ path: '/definition', code: 'invalid', message: problem }]);
    const snapshot = buildLineage(b.definition as LineageDefinition, b.visible_sources ?? null);
    return (await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT report_lineage_snapshot_save(${reportKey}::text, ${b.run_id ?? null}::text, ${JSON.stringify(snapshot)}::jsonb) AS j`))[0]!.j;
  }
}
