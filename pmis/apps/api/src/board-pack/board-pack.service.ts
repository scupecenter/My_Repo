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
  recipients: z.array(z.string().trim().min(1).max(200)).max(100),
  max_sections: z.number().int().min(1).max(50).optional(),
  require_decisions_section: z.boolean().optional(),
  require_exceptions_section: z.boolean().optional() }).strict();
const packBody = z.object({ reason, code: z.string().trim().min(1).max(60), title_en: z.string().trim().min(1).max(200),
  title_ar: z.string().trim().max(200).nullable().optional(), period: z.string().trim().min(1).max(40),
  sections: z.array(z.object({ key: z.string().trim().min(1).max(60), title_en: z.string().trim().min(1).max(200),
    title_ar: z.string().trim().max(200).nullable().optional(), lines: z.array(z.string().max(1000)).max(200) }).strict()).max(30) }).strict();
const computeBody = z.object({ scope_key: z.string().trim().min(1).max(100).default("all"), ref_date: z.string().date().optional() }).strict();
interface BoardPackSettingsConfig { enabled: boolean; cadence: "weekly" | "monthly"; day_of_month: number;
  hour_utc: number; format: "markdown" | "html"; sections: string[]; recipients: string[];
  max_sections: number; require_decisions_section: boolean; require_exceptions_section: boolean }
interface BoardPackSettingsResult { settings: BoardPackSettingsConfig; version: number;
  updated_at: string | null; updated_by: string | null }
interface TelecomComputeResult { scope_key: string; ref_date: string; computed_at: string; inputs_hash: string;
  metrics: Record<string, number | null>; basis: string }
interface BoardPackRow { id: string; code: string; title_en: string; title_ar: string | null; period: string;
  sections: { key: string; title_en: string; title_ar?: string | null; lines: string[] }[];
  rendered: string; generated_at: string; generated_by: string | null }

/** Telecom compute keys + board pack rendering/scheduling (11722), off by default.
 *  Settings are the one merged reports.board_pack document (12732): a save here
 *  merges over the stored document and never wipes the catalogue fields. */
@Injectable()
export class BoardPackService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}
  private async one<T>(sql: Prisma.Sql): Promise<T> { const r = await this.db.tx.$queryRaw<{ j: T }[]>(sql); return r[0]!.j; }
  private async settingsRaw() { return this.one<BoardPackSettingsResult>(Prisma.sql`SELECT board_pack_settings_json() AS j`); }
  async getSettings(auth: AuthContext) { await this.access.requireModuleView(auth, "dashboard"); return this.settingsRaw(); }
  async putSettings(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch); const { reason: r, ...cfg } = parse(settingsBody, raw);
    return this.one<BoardPackSettingsResult>(Prisma.sql`SELECT admin_save_board_pack_settings(${JSON.stringify(cfg)}::jsonb, ${r}::text, ${version}::int) AS j`);
  }
  private async requireEnabled() { const s = await this.settingsRaw();
    if (!s.settings.enabled) throw new ProblemException(404, "not_found", { detail: "Board pack and telecom compute are off." });
    return s.settings; }
  async computeTelecom(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard"); await this.requireEnabled();
    const b = parse(computeBody, raw ?? {});
    const result = await this.one<TelecomComputeResult>(Prisma.sql`SELECT pmo_telecom_metrics_compute(${b.scope_key}::text, ${b.ref_date ?? null}::date) AS j`);
    return { keys: TELECOM_COMPUTE_KEYS, ...result };
  }
  async listPacks(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard"); const cfg = await this.requireEnabled();
    const rows = await this.one<BoardPackRow[]>(Prisma.sql`SELECT board_packs_json() AS j`);
    const now = new Date().toISOString();
    return { items: rows, schedule: { next_run_at: nextBoardPackRun(now, cfg),
      due: boardPackDue(rows[0]?.generated_at ?? null, now, cfg), cadence: cfg.cadence } };
  }
  async renderPack(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit"); await this.requireEnabled();
    const b = parse(packBody, raw);
    const generatedAt = new Date().toISOString();
    const rendered = renderBoardPack({ ...b, generated_at: generatedAt });
    return this.one<BoardPackRow>(Prisma.sql`SELECT board_pack_save(${JSON.stringify({ ...b, rendered, generated_at: generatedAt })}::jsonb) AS j`);
  }
}
