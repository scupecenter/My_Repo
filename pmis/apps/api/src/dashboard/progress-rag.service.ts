import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { progressRagPutSchema } from "./progress-rag.schema";

interface RagJson {
  items: unknown[];
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * Settings review gap 5 (contract 0.15.432): green and amber thresholds of the SPI, the progress against plan and the weekly velocity (setting dashboard.progress_rag).
 * A figure is coloured only after an admin turns it on and saves it, so nothing changes on deploy. Reads need dashboard.view. The write goes through
 * admin_save_progress_rag (admin.settings edit for all regions, reason, If-Match, audited). The colour is worked out when the figure is drawn.
 */
@Injectable()
export class ProgressRagService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async dto(j: RagJson) {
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
    return {
      version: j.version,
      items: j.items,
      updated_at: j.updated_at,
      updated_by,
    };
  }

  /** GET /settings/dashboard/progress-rag */
  async get(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    const r = await this.db.tx.$queryRaw<
      { j: RagJson }[]
    >`SELECT progress_rag_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/dashboard/progress-rag */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(progressRagPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: RagJson }[]>(Prisma.sql`
      SELECT admin_save_progress_rag(${JSON.stringify(b.items)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  /**
   * SL-7 (0.15.942): the affected-preview of the progress-RAG thresholds (`POST /settings/impact-preview`, key dashboard.progress_rag, body `{items}` of the save shape).
   * Read-only: it colours the live dashboard figures (SPI, progress against plan, weekly velocity of the latest progress_snapshots of the project and each region) with the
   * saved thresholds and with the proposed ones, counts the flips, and writes nothing. Same colour rule as the web (`progressRag.ragTone`): a figure without a value or a row
   * switched off carries no colour. The velocity uses the forecast settings (dashboard.forecast_window_weeks and dashboard.forecast_method), the same math as `scurve.weeklyVelocity`.
   */
  async previewRag(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const proposed = parse(
      progressRagPutSchema.shape.items,
      (raw as { items?: unknown } | null)?.items,
    );
    // A value the save would refuse is refused here too (the same catalogue ranges and green >= amber as the writer).
    const catalogue = (await this.db.tx.$queryRaw<{ j: { code: string; min: number; max: number }[] }[]>`SELECT progress_rag_catalogue() AS j`)[0]!.j;
    for (const c of catalogue) {
      const it = proposed[c.code as keyof typeof proposed];
      if (it.green < c.min || it.green > c.max || it.amber < c.min || it.amber > c.max)
        throw problems.validation([{ path: `/items/${c.code}`, code: "out_of_range", message: `Numbers from ${c.min} to ${c.max}.` }]);
      if (it.green < it.amber)
        throw problems.validation([{ path: `/items/${c.code}`, code: "invalid_order", message: "Green must not be below amber." }]);
    }
    const cur = ((await this.db.tx.$queryRaw<{ j: RagJson }[]>`SELECT progress_rag_json() AS j`)[0]!.j.items ?? []) as {
      code: string; enabled: boolean; green: number; amber: number;
    }[];
    const curOf = (code: string) => cur.find((i) => i.code === code) ?? { code, enabled: false, green: 0, amber: 0 };
    const weeks = Math.min(12, Math.max(2, Number((await this.db.tx.$queryRaw<{ j: { weeks: number } }[]>`SELECT forecast_window_json() AS j`)[0]!.j.weeks) || 4));
    const method = (await this.db.tx.$queryRaw<{ j: { method: string } }[]>`SELECT forecast_method_json() AS j`)[0]!.j.method === "linear" ? "linear" : "mean";

    // The last 13 snapshots that carry an actual figure per scope (scope 0 = the whole project): enough for the widest velocity window (12 gaps).
    const snaps = await this.db.tx.$queryRaw<
      { scope: number; d: string; actual: string; planned: string | null; spi: string | null }[]
    >(Prisma.sql`
      WITH scopes AS (
        SELECT DISTINCT CASE WHEN is_global THEN 0 ELSE region_id END AS scope FROM progress_snapshots
      )
      SELECT s.scope::int AS scope, p.snapshot_date::text AS d, p.actual_pct::text AS actual, p.planned_pct::text AS planned, p.spi::text AS spi
      FROM scopes s
      CROSS JOIN LATERAL (
        SELECT snapshot_date, actual_pct, planned_pct, spi FROM progress_snapshots p
        WHERE (CASE WHEN p.is_global THEN 0 ELSE p.region_id END) = s.scope AND p.actual_pct IS NOT NULL
        ORDER BY p.snapshot_date DESC, p.id DESC LIMIT 13
      ) p
      ORDER BY s.scope, p.snapshot_date ASC, p.id ASC`);
    const regions = await this.db.tx.$queryRaw<{ id: number; name_en: string; name_ar: string }[]>(Prisma.sql`
      SELECT id, name_en, name_ar FROM regions ORDER BY id`);
    const regionName = new Map(regions.map((r) => [r.id, r]));

    const DAY = 86_400_000;
    const dayMs = (iso: string) => new Date(iso.includes("T") ? iso : `${iso}T00:00:00Z`).getTime();
    const velocity = (pts: { d: string; actual: number }[]): number | null => {
      if (pts.length < 2) return null;
      if (method === "linear") {
        const tail = pts.slice(-(weeks + 1));
        if (tail.length < 2) return null;
        const x = tail.map((p) => (dayMs(p.d) - dayMs(tail[0]!.d)) / DAY);
        const y = tail.map((p) => p.actual);
        const n = tail.length;
        const mx = x.reduce((a, b) => a + b, 0) / n;
        const my = y.reduce((a, b) => a + b, 0) / n;
        let num = 0;
        let den = 0;
        for (let i = 0; i < n; i += 1) {
          num += (x[i]! - mx) * (y[i]! - my);
          den += (x[i]! - mx) ** 2;
        }
        return den === 0 ? null : (num / den) * 7;
      }
      const rates: number[] = [];
      for (let i = 1; i < pts.length; i += 1) {
        const days = (dayMs(pts[i]!.d) - dayMs(pts[i - 1]!.d)) / DAY;
        if (days <= 0) continue;
        rates.push(((pts[i]!.actual - pts[i - 1]!.actual) / days) * 7);
      }
      const last = rates.slice(-Math.max(1, weeks));
      if (!last.length) return null;
      return last.reduce((a, b) => a + b, 0) / last.length;
    };

    type Tone = "green" | "amber" | "red";
    const tone = (it: { enabled: boolean; green: number; amber: number }, value: number | null): Tone | null =>
      !it.enabled || value === null || Number.isNaN(value) ? null : value >= it.green ? "green" : value >= it.amber ? "amber" : "red";
    const rank = (toneNow: Tone | null): number => (toneNow === null ? 0 : toneNow === "red" ? 1 : toneNow === "amber" ? 2 : 3);

    const figures = ["spi", "progress_gap", "velocity"] as const;
    const out: Record<string, { colored_now: number; colored_after: number; flips_worse: number; flips_better: number }> = {};
    for (const f of figures) out[f] = { colored_now: 0, colored_after: 0, flips_worse: 0, flips_better: 0 };
    const samples: { scope: string; region_id: number | null; figure: string; value: number; before: Tone | null; after: Tone | null }[] = [];
    const scopeIds = [...new Set(snaps.map((s) => s.scope))];

    for (const sc of scopeIds) {
      const pts = snaps.filter((s) => s.scope === sc).map((s) => ({ d: s.d, actual: Number(s.actual), planned: s.planned === null ? null : Number(s.planned), spi: s.spi === null ? null : Number(s.spi) }));
      const latest = pts[pts.length - 1]!;
      const values: Record<(typeof figures)[number], number | null> = {
        spi: latest.spi,
        progress_gap: latest.planned === null ? null : Math.round((latest.actual - latest.planned) * 1000) / 1000,
        velocity: velocity(pts.map((p) => ({ d: p.d, actual: p.actual }))),
      };
      const label = sc === 0 ? "project" : (regionName.get(sc)?.name_en ?? `Region ${sc}`);
      for (const f of figures) {
        const before = tone(curOf(f), values[f]);
        const after = tone(proposed[f], values[f]);
        if (before !== null) out[f]!.colored_now += 1;
        if (after !== null) out[f]!.colored_after += 1;
        if (rank(after) < rank(before)) out[f]!.flips_worse += 1;
        if (rank(after) > rank(before)) out[f]!.flips_better += 1;
        if (before !== after && samples.length < 10)
          samples.push({ scope: label, region_id: sc === 0 ? null : sc, figure: f, value: values[f] ?? 0, before, after });
      }
    }
    return { key: "dashboard.progress_rag", scopes: scopeIds.length, figures: out, samples };
  }
}
