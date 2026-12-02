import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { delayRiskListQuery, delayRiskPutSchema } from "./delay-risk.schema";

interface RiskJson {
  enabled: boolean;
  rules: unknown[];
  amber_from: number;
  red_from: number;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

interface RiskRow {
  site_id: string;
  site_code: string;
  region_id: number;
  score: number;
  band: "green" | "amber" | "red";
  parts: unknown;
}

/**
 * N-137 (contract 0.15.1700): predictive delay risk of a site. Four transparent rules, no model; the setting dashboard.delay_risk is off until an admin
 * turns it on. Reads need dashboard.view and run under the caller's row security (site_delay_risk_all is SECURITY INVOKER). The write goes through
 * admin_save_delay_risk (admin.settings edit for all regions, reason, If-Match, audited). The server returns the band; the colour is the client's RAG tone.
 */
@Injectable()
export class DelayRiskService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async dto(j: RiskJson) {
    let updated_by: {
      id: string;
      display_name: string;
      employee_id: string | null;
    } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<
        { display_name: string; employee_id: string | null }[]
      >`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = {
        id: j.updated_by,
        display_name: u[0]?.display_name ?? "",
        employee_id: u[0]?.employee_id?.trim() ?? null,
      };
    }
    return { ...j, updated_by };
  }

  /** GET /settings/dashboard/delay-risk */
  async getSettings(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    const r = await this.db.tx.$queryRaw<
      { j: RiskJson }[]
    >`SELECT delay_risk_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/dashboard/delay-risk */
  async putSettings(
    _auth: AuthContext,
    ifMatch: string | undefined,
    raw: unknown,
  ) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(delayRiskPutSchema, raw);
    const value = {
      enabled: b.enabled,
      amber_from: b.amber_from,
      red_from: b.red_from,
      rules: b.rules,
    };
    const r = await this.db.tx.$queryRaw<{ j: RiskJson }[]>(Prisma.sql`
      SELECT admin_save_delay_risk(${JSON.stringify(value)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  /** GET /dashboard/delay-risk: the sites, highest score first, and the count per band (of the sites the caller sees). */
  async list(auth: AuthContext, rawQuery: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    const q = parse(delayRiskListQuery, rawQuery ?? {});
    const cfg = await this.db.tx.$queryRaw<
      { j: RiskJson }[]
    >`SELECT delay_risk_json() AS j`;
    const enabled = cfg[0]!.j.enabled;
    if (!enabled) {
      return {
        enabled: false,
        summary: { green: 0, amber: 0, red: 0 },
        items: [],
      };
    }
    const rows = await this.db.tx.$queryRaw<RiskRow[]>(Prisma.sql`
      SELECT site_id, site_code, region_id, score, band, parts FROM site_delay_risk_all()
      WHERE (${q.band ?? null}::text IS NULL OR band = ${q.band ?? null}::text)
        AND (${q.site_id ?? null}::uuid IS NULL OR site_id = ${q.site_id ?? null}::uuid)
      ORDER BY score DESC, site_code ASC
      LIMIT ${q.limit}`);
    const sum = await this.db.tx.$queryRaw<
      { band: string; n: bigint }[]
    >`SELECT band, count(*) AS n FROM site_delay_risk_all() GROUP BY band`;
    const summary = { green: 0, amber: 0, red: 0 };
    for (const s of sum) {
      if (s.band === "green" || s.band === "amber" || s.band === "red") {
        summary[s.band] = Number(s.n);
      }
    }
    return { enabled: true, summary, items: rows };
  }
}
