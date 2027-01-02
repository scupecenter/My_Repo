import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { problems } from "../common/problem";
import { oneParam } from "../common/query";
import { DbService } from "../db/db.service";
import { DoorService } from '../platform/db-door';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Time in stage (0.15.482, migration 0623): per site and the slowest stages ranked. Read only; the database applies the caller's regions. */
@Injectable()
export class StageTimesService extends DoorService {
  constructor(db: DbService) {
    super(db);
  }

  site(siteId: string): Promise<unknown> {
    if (!UUID.test(siteId)) throw problems.notFound();
    return this.callJ(Prisma.sql`SELECT site_stage_times(${siteId}::uuid) AS j`);
  }

  report(q: Record<string, unknown>): Promise<unknown> {
    const r = oneParam(q, "region_id");
    if (r !== undefined && r !== "" && !/^[0-9]{1,6}$/.test(r)) throw problems.validation([{ path: "/region_id", code: "invalid", message: "A region id." }]);
    const region = r ? Number(r) : null;
    return this.callJ(Prisma.sql`SELECT stage_times_report(${region}::integer) AS j`);
  }

  /** 0.15.1494 (migration 1494): two sites side by side. */
  compare(q: Record<string, unknown>): Promise<unknown> {
    const a = oneParam(q, "a");
    const b = oneParam(q, "b");
    if (!a || !UUID.test(a)) throw problems.validation([{ path: "/a", code: "invalid", message: "A site id." }]);
    if (!b || !UUID.test(b)) throw problems.validation([{ path: "/b", code: "invalid", message: "A site id." }]);
    if (a.toLowerCase() === b.toLowerCase()) throw problems.validation([{ path: "/b", code: "invalid", message: "Two different sites." }]);
    return this.callJ(Prisma.sql`SELECT site_compare(${a}::uuid, ${b}::uuid) AS j`);
  }

}
