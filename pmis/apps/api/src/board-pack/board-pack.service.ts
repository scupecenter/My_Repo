import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { ProblemException } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { boardPackDue, nextBoardPackRun, renderBoardPack, TELECOM_COMPUTE_KEYS } from "./board-pack.rules";
const reason = z.string().trim().min(3).max(1000);
const settingsBody = z.object({ reason, enabled: z.boolean(), cadence: z.enum(["weekly", "monthly"]),
  day_of_month: z.number().int().min(1).max(28), hour_utc: z.number().int().min(0).max(23),
  format: z.enum(["markdown", "html"]), sections: z.array(z.string().trim().min(1).max(60)).max(20),
  recipients: z.array(z.string().trim().min(1).max(200)).max(100) }).strict();
const packBody = z.object({ reason, code: z.string().trim().min(1).max(60), title_en: z.string().trim().min(1).max(200),
  title_ar: z.string().trim().max(200).nullable().optional(), period: z.string().trim().min(1).max(40),
  sections: z.array(z.object({ key: z.string().trim().min(1).max(60), title_en: z.string().trim().min(1).max(200),
    title_ar: z.string().trim().max(200).nullable().optional(), lines: z.array(z.string().max(1000)).max(200) }).strict()).max(30) }).strict();
const computeBody = z.object({ scope_key: z.string().trim().min(1).max(100).default("all"), ref_date: z.string().date().optional() }).strict();

/** Telecom compute keys + board pack rendering/scheduling (11722), off by default. */
@Injectable()
export class BoardPackService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}
  private async one<T>(sql: Prisma.Sql): Promise<T> { const r = await this.db.tx.$queryRaw<{ j: T }[]>(sql); return r[0]!.j; }
  private async settingsRaw() { return this.one<{ settings: Record<string, any>; version: number }>(Prisma.sql`SELECT board_pack_settings_json() AS j`); }
  async getSettings(auth: AuthContext) { await this.access.requireModuleView(auth, "dashboard"); return this.settingsRaw(); }
  async putSettings(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch); const { reason: r, ...cfg } = parse(settingsBody, raw);
    return this.one(Prisma.sql`SELECT admin_save_board_pack_settings(${JSON.stringify(cfg)}::jsonb, ${r}::text, ${version}::int) AS j`);
  }
  private async requireEnabled() { const s = await this.settingsRaw();
    if (!s.settings.enabled) throw new ProblemException(404, "not_found", { detail: "Board pack and telecom compute are off." });
    return s.settings; }
  async computeTelecom(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard"); await this.requireEnabled();
    const b = parse(computeBody, raw ?? {});
    const result = await this.one<any>(Prisma.sql`SELECT pmo_telecom_metrics_compute(${b.scope_key}::text, ${b.ref_date ?? null}::date) AS j`);
    return { keys: TELECOM_COMPUTE_KEYS, ...result };
  }
  async listPacks(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard"); const cfg = await this.requireEnabled();
    const rows = await this.one<any[]>(Prisma.sql`SELECT board_packs_json() AS j`);
    const now = new Date().toISOString();
    return { items: rows, schedule: { next_run_at: nextBoardPackRun(now, cfg as { cadence: string; day_of_month: number; hour_utc: number }),
      due: boardPackDue(rows[0]?.generated_at ?? null, now, cfg as { cadence: string; day_of_month: number; hour_utc: number }), cadence: cfg.cadence } };
  }
  async renderPack(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit"); await this.requireEnabled();
    const b = parse(packBody, raw);
    const generatedAt = new Date().toISOString();
    const rendered = renderBoardPack({ ...b, generated_at: generatedAt });
    return this.one(Prisma.sql`SELECT board_pack_save(${JSON.stringify({ ...b, rendered, generated_at: generatedAt })}::jsonb) AS j`);
  }
}
