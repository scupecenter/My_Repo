import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { mapDbError } from "../common/db-errors";
import { problems } from "../common/problem";
import { DbService } from "../db/db.service";
import { knowledgeConfigOf, parseLessonQuery, textOf } from "./knowledge.query";

interface Row {
  id: string; entity_id: string; state: string; region_id: number | null; site_id: string | null; site_code: string | null; site_name: string | null;
  data: unknown; total: number;
}

/**
 * FT2-16 (contract 0.15.8603): the knowledge base is the Lessons Learned register read as a library. Read only, no table of its own. The caller needs the view
 * right of the module `lessons_learned` and sees only the regions of that right (plus global records), exactly as on the register page; row level security
 * applies beneath. Settings > Data > System values > Knowledge decides whether only approved lessons show and how many come in one page.
 */
@Injectable()
export class KnowledgeService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async lessons(raw: Record<string, unknown>): Promise<unknown> {
    const parsed = parseLessonQuery(raw);
    if (!parsed.ok) throw problems.validation(parsed.errors.map((e) => ({ path: e.path, code: "invalid", message: e.message })));
    const q = parsed.value;
    try {
      const cfgRows = await this.db.tx.$queryRaw<{ j: { items: { key: string; value: unknown }[] } }[]>(Prisma.sql`SELECT system_values_json('knowledge') AS j`);
      const cfg = knowledgeConfigOf(cfgRows[0]?.j?.items ?? []);
      const limit = q.limit ?? cfg.page_size;
      const base = { only_approved: cfg.only_approved, page_size: cfg.page_size };
      const regions = await this.access.regions("lessons_learned", "view");
      if (regions !== null && regions.length === 0) return { ...base, total: 0, truncated: false, items: [], categories: [] };
      const reach = regions === null ? Prisma.empty : Prisma.sql`AND (r.is_global OR r.region_id = ANY(${regions}::int[]))`;
      const approved = cfg.only_approved ? Prisma.sql`AND r.state = 'approved'` : Prisma.empty;
      const site = q.siteId ? Prisma.sql`AND r.site_id = ${q.siteId}::uuid` : Prisma.empty;
      let text = Prisma.empty;
      if (q.q !== "") {
        const norm = await this.db.tx.$queryRaw<{ n: string }[]>(Prisma.sql`SELECT search_norm(${q.q}) AS n`);
        const n = norm[0]?.n ?? "";
        if (n === "") return { ...base, total: 0, truncated: false, items: [], categories: [] };
        const pattern = `%${n.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
        text = Prisma.sql`AND search_register_text(r.register_key, r.record_type, r.data) LIKE ${pattern}`;
      }
      const where = Prisma.sql`r.register_key = 'lessons_learned' AND r.is_current AND r.voided_at IS NULL ${approved} ${reach} ${site} ${text}`;
      const category = q.category ? Prisma.sql`AND r.data ->> 'category' = ${q.category}` : Prisma.empty;
      const rows = await this.db.tx.$queryRaw<Row[]>(Prisma.sql`
        SELECT r.id::text AS id, r.entity_id::text AS entity_id, r.state, r.region_id, r.site_id::text AS site_id, s.site_code, s.name AS site_name, r.data,
               (COUNT(*) OVER())::int AS total
        FROM register_records r LEFT JOIN sites s ON s.id = r.site_id
        WHERE ${where} ${category}
        ORDER BY r.data ->> 'lesson_date' DESC NULLS LAST, r.id
        LIMIT ${limit} OFFSET ${q.offset}`);
      const counts = await this.db.tx.$queryRaw<{ code: string | null; n: number }[]>(Prisma.sql`
        SELECT r.data ->> 'category' AS code, (COUNT(*))::int AS n FROM register_records r WHERE ${where} GROUP BY 1`);
      const labels = await this.db.tx.$queryRaw<{ code: string; label_en: string; label_ar: string | null; sort_order: number }[]>(Prisma.sql`
        SELECT code, label_en, label_ar, sort_order FROM list_values WHERE catalogue_code = 'LessonCategory' ORDER BY sort_order, code`);
      const known = new Set(labels.map((l) => l.code));
      const categories = [
        ...labels.map((l) => ({ code: l.code, label_en: l.label_en, label_ar: l.label_ar, count: counts.find((c) => c.code === l.code)?.n ?? 0 })),
        ...counts.filter((c) => c.code && !known.has(c.code)).map((c) => ({ code: c.code as string, label_en: c.code as string, label_ar: null, count: c.n })),
      ].filter((c) => c.count > 0 || c.code === q.category);
      const total = rows[0]?.total ?? 0;
      return {
        ...base,
        total,
        truncated: total > q.offset + rows.length,
        offset: q.offset,
        items: rows.map((r) => ({
          id: r.id,
          entity_id: r.entity_id,
          state: r.state,
          title: textOf(r.data, "title") ?? "",
          category: textOf(r.data, "category"),
          lesson_date: textOf(r.data, "lesson_date"),
          lesson: textOf(r.data, "lesson"),
          what_happened: textOf(r.data, "description"),
          recommendation: textOf(r.data, "recommendation"),
          applied_to: textOf(r.data, "applied_to"),
          source: textOf(r.data, "source"),
          closed_date: textOf(r.data, "closed_date"),
          site: r.site_id ? { id: r.site_id, site_code: r.site_code ?? "", name: r.site_name ?? "" } : null,
          region_id: r.region_id,
          href: `/registers/lessons_learned?record=${r.id}`,
        })),
        categories,
      };
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }
}
