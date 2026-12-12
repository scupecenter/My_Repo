/** Report sources/favourites/recent (R1-2): a consumer surface over the ONE report library (reports/report-library.service, folders/tags carrier) and the ready catalogue (reports/reports.service). This service is not a second library: it indexes sources and remembers favourites/recent only. */
import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { oneParam } from "../common/query";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { reportFavouriteSchema, reportRecentSchema } from "../settings/reports-settings.schema";

export interface ReportSource {
  key: string;
  kind: "register" | "pmo";
  source: string;
  name_en: string;
  name_ar: string | null;
  description: string;
  module_key: string;
  certified: boolean;
  hidden: boolean;
  rows: number | null;
  updated_at: string | null;
  available: boolean;
  dependency: string | null;
  metric_keys: string[];
}

export interface ReportLibraryItem {
  report_key: string;
  label: string;
  created_at?: string;
  viewed_at?: string;
}

/**
 * R1-2 (migration 0897, items #677, #837): the data-source index and the report library, on the export engine (Path B).
 * A source is an active register read through the register tables, or one of the eight PMO source families whose certified
 * metrics come from the J-1 metric dictionary. Reads need reports.view; a report whose source the caller may not read is
 * never listed (the index only ever lists sources; running a report still re-checks the export grant, the regions and the
 * field rules at run time).
 */
@Injectable()
export class ReportSourcesService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  /** GET /exports/sources?q= : the data-source index (m-25, P1-10). */
  async sources(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: ReportSource[] }> {
    await this.access.requireModuleView(auth, "reports");
    const term = oneParam(q, "q") ?? null;
    const r = await this.db.tx.$queryRaw<{ j: { items: ReportSource[] } }[]>(
      Prisma.sql`SELECT report_sources_json(${term}::text) AS j`,
    );
    return r[0]!.j;
  }

  /** GET /exports/library?q= : sources, favourites and recent in one call (m-26). */
  async library(
    auth: AuthContext,
    q: Record<string, unknown>,
  ): Promise<{ sources: ReportSource[]; favourites: ReportLibraryItem[]; recent: ReportLibraryItem[] }> {
    await this.access.requireModuleView(auth, "reports");
    const term = oneParam(q, "q") ?? null;
    const r = await this.db.tx.$queryRaw<
      { j: { sources: ReportSource[]; favourites: ReportLibraryItem[]; recent: ReportLibraryItem[] } }[]
    >(Prisma.sql`SELECT report_library_json(${term}::text) AS j`);
    return r[0]!.j;
  }

  /** POST /exports/library/favourite : mark or unmark a favourite (m-5). */
  async setFavourite(auth: AuthContext, raw: unknown): Promise<ReportLibraryItem[]> {
    await this.access.requireModuleView(auth, "reports");
    const b = parse(reportFavouriteSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: ReportLibraryItem[] }[]>(
      Prisma.sql`SELECT report_favourite_set(${b.report_key}::text, ${b.favourite}::boolean, ${b.label ?? null}::text) AS j`,
    );
    return r[0]!.j;
  }

  /** POST /exports/library/recent : record a report view (m-26). */
  async touchRecent(auth: AuthContext, raw: unknown): Promise<ReportLibraryItem[]> {
    await this.access.requireModuleView(auth, "reports");
    const b = parse(reportRecentSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: ReportLibraryItem[] }[]>(
      Prisma.sql`SELECT report_recent_touch(${b.report_key}::text, ${b.label}::text) AS j`,
    );
    return r[0]!.j;
  }
}
