import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { guestAlertsStripPutSchema } from "./guest-alerts-strip.schema";
import { DashboardAlertsStripService, type StripExpiry } from "./dashboard-alerts-strip.service";

interface FlagJson {
  enabled: boolean;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * FINAL-D3, the client view (contract 0.15.1377): the read-only client portal may show the expiry chips of the alerts strip. A Settings option, off by default
 * (setting security.guest_alerts_strip). The chips come from the existing strip service, so the rules and the read scope are the same: each register of the setting
 * `expiry.radar`, counted only in the regions the caller may view in that register. Only `expiries` is returned: never failed jobs, link health or team certificates.
 * The write goes through admin_save_guest_alerts_strip (admin.settings edit for all regions, reason, If-Match, audited).
 */
@Injectable()
export class GuestAlertsStripService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly strip: DashboardAlertsStripService,
  ) {}

  private async flag(): Promise<FlagJson> {
    const r = await this.db.tx.$queryRaw<{ j: FlagJson }[]>`SELECT guest_alerts_strip_json() AS j`;
    return r[0]!.j;
  }

  private async dto(j: FlagJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { version: j.version, enabled: j.enabled, updated_at: j.updated_at, updated_by };
  }

  /** GET /settings/guest-access/alerts-strip (System Admin or an admin.settings view delegate) */
  async get() {
    await this.access.requireAdmin("admin.settings", "view");
    return this.dto(await this.flag());
  }

  /** PUT /settings/guest-access/alerts-strip */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(guestAlertsStripPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: FlagJson }[]>(Prisma.sql`
      SELECT admin_save_guest_alerts_strip(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  /** GET /dashboard/client-alerts-strip: the expiry chips only, and nothing at all while the option is off. */
  async client(): Promise<{ enabled: boolean; expiries: StripExpiry[] }> {
    const f = await this.flag();
    if (!f.enabled) return { enabled: false, expiries: [] };
    const s = await this.strip.strip();
    return { enabled: true, expiries: s.expiries };
  }
}
