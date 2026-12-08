import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { applyOrgZone } from './org-zone';
import { orgZonePutSchema } from './org-zone.schema';

interface ZoneJson {
  timezone: string;
  default: string;
  version: number;
  updated_at: string | null;
}

const REFRESH_MS = 30_000;

/**
 * Settings review item 1 (contract 0.15.2773): the organisation time zone, setting `calc.timezone`. Every signed-in user reads it (the web app formats dates in it); only the System Admin
 * or an all-regions delegate of admin.settings changes it, with a reason, the ETag and the audit (the database decides). The code reads the zone through `orgZone()`.
 */
@Injectable()
export class OrgZoneService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('OrgZone');
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  onModuleInit(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), REFRESH_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Reads the zone outside any request. A failure keeps the previous value. */
  async refresh(): Promise<void> {
    try {
      const rows = await this.db.client.$queryRaw<{ j: ZoneJson }[]>`SELECT org_timezone_json() AS j`;
      if (rows[0]) applyOrgZone(rows[0].j.timezone);
    } catch (e) {
      this.log.warn(`could not read the organisation time zone, keeping the last value: ${(e as Error).message}`);
    }
  }

  /** GET /settings/org-timezone */
  async get(): Promise<ZoneJson> {
    const r = await this.db.tx.$queryRaw<{ j: ZoneJson }[]>`SELECT org_timezone_json() AS j`;
    return r[0]!.j;
  }

  /** PUT /settings/org-timezone */
  async put(ifMatch: string | undefined, raw: unknown): Promise<ZoneJson> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(orgZonePutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: ZoneJson }[]>(Prisma.sql`
      SELECT admin_save_org_timezone(${b.timezone}::text, ${b.reason}::text, ${version}::int) AS j`);
    void this.refresh();
    return r[0]!.j;
  }
}
