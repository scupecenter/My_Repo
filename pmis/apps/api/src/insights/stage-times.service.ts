import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { mapDbError } from "../common/db-errors";
import { problems } from "../common/problem";
import { oneParam } from "../common/query";
import { DbService } from "../db/db.service";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Time in stage (0.15.482, migration 0623): per site and the slowest stages ranked. Read only; the database applies the caller's regions. */
@Injectable()
export class StageTimesService {
  constructor(private readonly db: DbService) {}

  site(siteId: string): Promise<unknown> {
    if (!UUID.test(siteId)) throw problems.notFound();
    return this.call(Prisma.sql`SELECT site_stage_times(${siteId}::uuid) AS j`);
  }

  report(q: Record<string, unknown>): Promise<unknown> {
    const r = oneParam(q, "region_id");
    if (r !== undefined && r !== "" && !/^[0-9]{1,6}$/.test(r)) throw problems.validation([{ path: "/region_id", code: "invalid", message: "A region id." }]);
    const region = r ? Number(r) : null;
    return this.call(Prisma.sql`SELECT stage_times_report(${region}::integer) AS j`);
  }

  /** FR-15 (migration 1161): median and P90 of the finished stages by region, contractor or site type. */
  breakdown(q: Record<string, unknown>): Promise<unknown> {
    const by = oneParam(q, "by") ?? "region";
    if (!["region", "contractor", "type"].includes(by)) throw problems.validation([{ path: "/by", code: "invalid", message: "region, contractor or type." }]);
    const r = oneParam(q, "region_id");
    if (r !== undefined && r !== "" && !/^[0-9]{1,6}$/.test(r)) throw problems.validation([{ path: "/region_id", code: "invalid", message: "A region id." }]);
    const region = r ? Number(r) : null;
    return this.call(Prisma.sql`SELECT stage_times_breakdown(${by}::text, ${region}::integer) AS j`);
  }

  /** 0.15.1494 (migration 1494): two sites side by side. */
  compare(q: Record<string, unknown>): Promise<unknown> {
    const a = oneParam(q, "a");
    const b = oneParam(q, "b");
    if (!a || !UUID.test(a)) throw problems.validation([{ path: "/a", code: "invalid", message: "A site id." }]);
    if (!b || !UUID.test(b)) throw problems.validation([{ path: "/b", code: "invalid", message: "A site id." }]);
    if (a.toLowerCase() === b.toLowerCase()) throw problems.validation([{ path: "/b", code: "invalid", message: "Two different sites." }]);
    return this.call(Prisma.sql`SELECT site_compare(${a}::uuid, ${b}::uuid) AS j`);
  }

  private async call(sql: Prisma.Sql): Promise<unknown> {
    try {
      const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(sql);
      return rows[0]?.j ?? null;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }
}
