import { Injectable } from "@nestjs/common";
import { fileLimit } from '../file-limits/file-limits';
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { likePattern } from "../common/cursor";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { AiService } from "./ai.service";
import { PdfReadError, pageTextBlock, readPdfPages, renderPdfPages } from "./ai-pdf";
import { imageMagicOk } from "./ai-governance";

/** One record an answer used, per the citations spec (docs/spec/ai-answer-citations.md): every feature answer names the records it read. */
export interface AiSource {
  entity: string;
  id: string;
  display: string;
  href?: string;
  /** Knowledge-governance citation freshness (8406), present while that switch is on. */
  source_version?: string | null;
  owner?: string | null;
  review_due?: string | null;
  fresh?: boolean;
}

/** Stamp citation freshness (source version/owner/review date) onto sources by entity kind. */
function enrichSources(sources: AiSource[], knowledge: ({ kind: string; source_version: string | null; owner: string | null; review_due: string | null; fresh: boolean } | null)[]): AiSource[] {
  return sources.map((src) => {
    const k = knowledge.find((x) => x && x.kind === src.entity);
    return k ? { ...src, source_version: k.source_version, owner: k.owner, review_due: k.review_due, fresh: k.fresh } : src;
  });
}

const draftBody = z
  .object({
    site_id: z.string().uuid(),
    instruction: z.string().trim().max(500).optional(),
  })
  .strict();

const siteBody = z.object({ site_id: z.string().uuid() }).strict();

const searchBody = z.object({ question: z.string().trim().min(1).max(500) }).strict();

const dataQualityBody = z.object({ scope: z.literal("sites") }).strict();

const DOC_MIMES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
/** ARCH46-24 (12624): the decoded cap follows the ai_doc_json_max_mb setting (base64 carries about 4/3 of the
 * decoded bytes, so the default 15 MB on the wire is the former 10 MB decoded). Raising the setting raises both. */
const docMaxBytes = (): number => Math.floor(fileLimit("ai_doc_json_max_mb") * 1024 * 1024 * 2 / 3);
const docBody = z
  .object({
    filename: z.string().trim().min(1).max(200),
    mime: z.enum(DOC_MIMES),
    content_base64: z.string().min(8), // length bounded by the ai_doc_json_max_mb parser cap (app.factory), decoded size checked below
    instruction: z.string().trim().max(500).optional(),
  })
  .strict();

/** The closed filter a question may map to; anything outside it never reaches SQL. */
const filterSchema = z
  .object({
    overall_status: z.enum(["not_started", "in_progress", "on_hold", "completed", "cancelled"]).nullable(),
    region_id: z.number().int().min(1).max(7).nullable(),
    overdue: z.literal(true).nullable(),
    q: z.string().trim().max(100).nullable(),
  })
  .strict();
export type SiteFilter = z.infer<typeof filterSchema>;

interface TaskStatRow {
  state: string;
  n: number;
}

interface RecentTaskRow {
  id: string;
  name: string;
  approved_date: Date | null;
}

interface SiteRow {
  id: string;
  site_code: string;
  name: string;
  name_ar: string | null;
  overall_status: string;
  current_milestone: string | null;
  next_milestone: string | null;
  updated_at: Date;
  region: string | null;
}

/**
 * The AI feature endpoints (contract 0.15.1661 door, citations spec). Each feature reads the rows the caller can already
 * see (the request transaction carries the actor, so RLS applies), builds a prompt from those rows only, runs it through
 * the door (mode, switches, right, caps, audit) and returns the answer with its sources. A row the caller cannot see
 * never enters a prompt.
 */
@Injectable()
export class AiFeaturesService {
  constructor(
    private readonly db: DbService,
    private readonly ai: AiService,
  ) {}

  /** POST /ai/draft-text: drafts report text for one site from its own fields. */
  async draftText(body: unknown): Promise<{ id: string; text: string; sources: AiSource[] }> {
    const b = parse(draftBody, body);
    const site = await this.readSite(b.site_id);
    const masked = await this.maskedAiFields();
    const prompt = [
      "You draft short site report text for a telecoms project management system. Use only the fields below; do not invent facts.",
      ...this.unmaskedLines(masked, [
        { code: "site_code", line: `Site code: ${site.site_code}` },
        { code: "name", line: `Name: ${site.name}` },
        { code: "name_ar", line: site.name_ar ? `Arabic name: ${site.name_ar}` : "" },
        { code: "region", line: `Region: ${site.region ?? "not set"}` },
        { code: "overall_status", line: `Overall status: ${site.overall_status}` },
        { code: "current_milestone", line: `Current milestone: ${site.current_milestone ?? "none"}` },
        { code: "next_milestone", line: `Next milestone: ${site.next_milestone ?? "none"}` },
        { code: "updated_at", line: `Last updated: ${site.updated_at.toISOString().slice(0, 10)}` },
      ].filter((p) => p.line !== "")),
      b.instruction ? `Instruction: ${b.instruction}` : "Write a brief status paragraph.",
    ].join("\n");
    const r = await this.ai.runFeature("draft_text", prompt, [], ["site"]);
    return { id: r.id, text: r.text, sources: enrichSources([{ entity: "site", id: site.id, display: `${site.site_code} ${site.name}` }], r.knowledge) };
  }

  /**
   * POST /ai/search: natural-language site search. The model only maps the question onto the closed filter above (strict
   * JSON; anything else falls back to a plain text search); the API applies the filter as the caller (RLS), counts the
   * matches and cites a sample. The model never sees the rows.
   */
  async search(body: unknown): Promise<{ id: string; text: string; filter: SiteFilter; total: number; sources: AiSource[] }> {
    const b = parse(searchBody, body);
    const regions = await this.db.tx.$queryRaw<{ id: number; name_en: string }[]>(Prisma.sql`SELECT id, name_en FROM regions ORDER BY id`);
    const prompt = [
      "Map the question to a site filter. Answer with ONLY a JSON object, no prose, no code fences.",
      'Shape: {"overall_status": "not_started"|"in_progress"|"on_hold"|"completed"|"cancelled"|null, "region_id": number|null, "overdue": true|null, "q": "short search text"|null}',
      `Regions: ${regions.map((r) => `${r.id}=${r.name_en}`).join(", ")}`,
      "A field that does not apply is null. overdue = true only when the question is about late or overdue work.",
      `Question: ${b.question}`,
    ].join("\n");
    const r = await this.ai.runFeature("nl_search", prompt, [], ["site"]);
    const filter = this.parseFilter(r.text, b.question);
    const where: Prisma.Sql[] = [];
    if (filter.overall_status) where.push(Prisma.sql`s.overall_status::text = ${filter.overall_status}`);
    if (filter.region_id) where.push(Prisma.sql`s.region_id = ${filter.region_id}`);
    if (filter.overdue) where.push(Prisma.sql`EXISTS (SELECT 1 FROM task_instances t WHERE t.site_id = s.id AND t.planned_date < current_date AND t.state IN ('open','entry','in_review','in_approval'))`);
    if (filter.q) where.push(Prisma.sql`(s.site_code ILIKE ${likePattern(filter.q)} OR s.name ILIKE ${likePattern(filter.q)} OR coalesce(s.name_ar, '') ILIKE ${likePattern(filter.q)})`);
    const cond = where.length ? Prisma.sql`WHERE ${Prisma.join(where, " AND ")}` : Prisma.empty;
    const totalRow = await this.db.tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM sites s ${cond}`);
    const sample = await this.db.tx.$queryRaw<{ id: string; site_code: string; name: string }[]>(Prisma.sql`SELECT s.id::text, s.site_code, s.name FROM sites s ${cond} ORDER BY s.site_code LIMIT 6`);
    const parts = [
      filter.overall_status ? `status = ${filter.overall_status.replace(/_/g, " ")}` : null,
      filter.region_id ? `region = ${regions.find((x) => x.id === filter.region_id)?.name_en ?? filter.region_id}` : null,
      filter.overdue ? "with overdue open tasks" : null,
      filter.q ? `matching "${filter.q}"` : null,
    ].filter(Boolean);
    const total = totalRow[0]?.n ?? 0;
    const text = `Filter: ${parts.length ? parts.join(", ") : "all sites"}. ${total} site${total === 1 ? "" : "s"} match.`;
    return { id: r.id, text, filter, total, sources: enrichSources(sample.map((x) => ({ entity: "site", id: x.id, display: `${x.site_code} ${x.name}` })), r.knowledge) };
  }

  /** The model's strict JSON, or the plain-text fallback: the question itself as the search text. */
  private parseFilter(text: string, question: string): SiteFilter {
    const cleaned = text.replace(/```[a-z]*|```/gi, "");
    const start = cleaned.indexOf('{'), end = cleaned.lastIndexOf('}');
    const m = start >= 0 && end > start ? cleaned.slice(start, end + 1) : null;
    if (m) {
      try {
        const parsed = filterSchema.safeParse(JSON.parse(m));
        if (parsed.success) return parsed.data;
      } catch {
        // malformed JSON: fall back to the plain text search
      }
    }
    return { overall_status: null, region_id: null, overdue: null, q: question.slice(0, 100) };
  }

  /** POST /ai/summarize: summarizes the task status of one site the caller can see. */
  async summarize(body: unknown): Promise<{ id: string; text: string; sources: AiSource[] }> {
    const b = parse(siteBody, body);
    const site = await this.readSite(b.site_id);
    const stats = await this.db.tx.$queryRaw<TaskStatRow[]>(Prisma.sql`
      SELECT state::text, count(*)::int AS n FROM task_instances WHERE site_id = ${b.site_id}::uuid GROUP BY state`);
    const recent = await this.db.tx.$queryRaw<RecentTaskRow[]>(Prisma.sql`
      SELECT t.id::text, d.name_en AS name, t.approved_date
      FROM task_instances t JOIN task_definitions d ON d.id = t.task_def_id
      WHERE t.site_id = ${b.site_id}::uuid AND t.state = 'approved'
      ORDER BY t.approved_date DESC NULLS LAST LIMIT 5`);
    const overdue = await this.db.tx.$queryRaw<{ n: number }[]>(Prisma.sql`
      SELECT count(*)::int AS n FROM task_instances
      WHERE site_id = ${b.site_id}::uuid AND planned_date < current_date AND state IN ('open','entry','in_review','in_approval')`);
    const byState = Object.fromEntries(stats.map((r) => [r.state, r.n]));
    const masked = await this.maskedAiFields();
    const prompt = [
      "Summarize the task status of one site in at most three short sentences. Use only the numbers below; do not invent facts.",
      `Site: ${this.siteLabel(site, masked)}`,
      `Tasks by state: ${Object.entries(byState).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`,
      `Overdue open tasks (planned date passed): ${overdue[0]?.n ?? 0}`,
      recent.length && !masked.has("name") ? `Recently approved: ${recent.map((r2) => r2.name).join("; ")}` : `Recently approved: ${recent.length} task${recent.length === 1 ? "" : "s"}`,
    ].join("\n");
    const r = await this.ai.runFeature("summarize", prompt, [], ["site", "task"]);
    const sources: AiSource[] = [{ entity: "site", id: site.id, display: `${site.site_code} ${site.name}` },
      ...recent.map((t) => ({ entity: "task", id: t.id, display: t.name }))];
    return { id: r.id, text: r.text, sources: enrichSources(sources, r.knowledge) };
  }

  /**
   * POST /ai/data-quality: candidate data issues among the sites the caller can see (duplicate names, missing
   * coordinates, missing sub-region), found by the server with deterministic queries; the model only writes the
   * human-readable suggestions. The flagged sites are the sources.
   */
  async dataQuality(body: unknown): Promise<{ id: string; text: string; sources: AiSource[] }> {
    parse(dataQualityBody, body);
    const dupes = await this.db.tx.$queryRaw<{ id: string; site_code: string; name: string; norm: string }[]>(Prisma.sql`
      SELECT id::text, site_code, name, lower(btrim(name)) AS norm FROM sites
      WHERE lower(btrim(name)) IN (SELECT lower(btrim(name)) FROM sites GROUP BY 1 HAVING count(*) > 1)
      ORDER BY norm, site_code LIMIT 6`);
    const noCoords = await this.db.tx.$queryRaw<{ id: string; site_code: string; name: string }[]>(Prisma.sql`
      SELECT id::text, site_code, name FROM sites WHERE latitude IS NULL OR longitude IS NULL ORDER BY site_code LIMIT 5`);
    const noSub = await this.db.tx.$queryRaw<{ id: string; site_code: string; name: string }[]>(Prisma.sql`
      SELECT id::text, site_code, name FROM sites WHERE sub_region IS NULL OR btrim(sub_region) = '' ORDER BY site_code LIMIT 5`);
    const masked = await this.maskedAiFields();
    const lines: string[] = [];
    if (dupes.length) lines.push(masked.has("name") ? `Possible duplicate codes (names masked): ${dupes.map((d) => d.site_code).join("; ")}` : `Possible duplicate names: ${dupes.map((d) => `${d.site_code} "${d.name}"`).join("; ")}`);
    if (noCoords.length) lines.push(`Missing coordinates: ${noCoords.map((d) => this.siteLabel(d, masked)).join("; ")}${noCoords.length === 5 ? " (and possibly more)" : ""}`);
    if (noSub.length) lines.push(`Missing sub-region: ${noSub.map((d) => this.siteLabel(d, masked)).join("; ")}${noSub.length === 5 ? " (and possibly more)" : ""}`);
    const sources: AiSource[] = [];
    const seen = new Set<string>();
    for (const d of [...dupes, ...noCoords, ...noSub]) {
      if (!seen.has(d.id) && sources.length < 10) { seen.add(d.id); sources.push({ entity: "site", id: d.id, display: `${d.site_code} ${d.name}` }); }
    }
    if (!lines.length) {
      const r0 = await this.ai.runFeature("data_quality", "No candidate data issues were found among the visible sites. Say so in one sentence.", [], ["site"]);
      return { id: r0.id, text: r0.text, sources: enrichSources(sources, r0.knowledge) };
    }
    const prompt = [
      "You review data quality of a telecoms site register. For each finding below write one short suggestion (check, confirm or fill). Use only the findings; do not invent facts.",
      ...lines,
    ].join("\n");
    const r = await this.ai.runFeature("data_quality", prompt, [], ["site"]);
    return { id: r.id, text: r.text, sources: enrichSources(sources, r.knowledge) };
  }

  /**
   * POST /ai/doc-reading: reads one uploaded photo, scanned note or PDF with a vision-capable model and extracts its fields
   * as key: value lines (or the summary the instruction asks for). The file never leaves the network unless the external
   * provider is allowed; it is not stored (only its byte count lands in the audit row). The upload itself is the source;
   * for a PDF every fact is cited with the file name and page number. A PDF works only while the doc_pdf switch is on (and doc_reading).
   */
  async docReading(body: unknown): Promise<{ id: string; text: string; sources: AiSource[] }> {
    const parsed = docBody.safeParse(body);
    if (!parsed.success) {
      // An upload over the size cap is a 400, not a 422: the base64 length cap in the schema fires before the decoded-size check below.
      parse(docBody, body); // throws the standard 422 with field-level errors
      throw problems.badRequest("The file is empty or too large."); // unreachable: parse above always throws here
    }
    const b = parsed.data;
    const decoded = Buffer.from(b.content_base64, "base64");
    if (decoded.length < 8 || decoded.length > docMaxBytes()) throw problems.badRequest(`The file is empty or over ${Math.round(docMaxBytes() / 1024 / 1024)} MB. An admin can raise the limit in Settings > Data > Files and exports limits.`);
    if (b.mime === "application/pdf") return this.pdfReading(b.filename, b.instruction, decoded);
    // SEC-05: the bytes must really be the declared image type; a disguised file never reaches a model.
    if (!imageMagicOk(b.mime, decoded)) throw problems.badRequest("The file content does not match its declared image type.");
    const prompt = [
      "Read the attached image (a delivery note, form or label) and extract its fields, one `key: value` per line. Use only what is visible; write `unclear` for anything unreadable.",
      `File name: ${b.filename}`,
      b.instruction ? `Instruction: ${b.instruction}` : "",
    ].filter(Boolean).join("\n");
    const r = await this.ai.runFeature("doc_reading", prompt, [{ mime: b.mime, data_base64: b.content_base64 }], ["upload"]);
    return { id: r.id, text: r.text, sources: enrichSources([{ entity: "upload", id: b.filename, display: b.filename }], r.knowledge) };
  }

  /**
   * One PDF (feature doc_pdf, migration 9733): the text of each page goes into the prompt tagged [Page N]; a page with no text (a scan) is
   * rendered and sent as an image through the same vision path, in page order. Door first (nothing is parsed while the switch is off),
   * then the file is checked (a real PDF, at most 50 pages), then one audited model call. The sources name the file and each page read.
   */
  private async pdfReading(filename: string, instruction: string | undefined, bytes: Buffer): Promise<{ id: string; text: string; sources: AiSource[] }> {
    await this.ai.assertFeatureOn("doc_pdf");
    let pdf: Awaited<ReturnType<typeof readPdfPages>>;
    let images: Awaited<ReturnType<typeof renderPdfPages>>;
    try {
      pdf = await readPdfPages(bytes);
      images = await renderPdfPages(bytes, pdf.scanned);
    } catch (e) {
      if (e instanceof PdfReadError) throw problems.badRequest(e.message);
      throw e;
    }
    const block = pageTextBlock(pdf.pages);
    if (!block.text && !images.length) throw problems.badRequest("The PDF has no readable text or pages.");
    const prompt = [
      `Read the attached PDF "${filename}" (${pdf.total} page${pdf.total === 1 ? "" : "s"}) and extract its fields, one \`key: value\` per line, unless the instruction below asks for something else (for example a summary).`,
      "Use only what the file says; write `unclear` for anything unreadable. After every fact add its source in square brackets with the file name and the page number, for example [" + filename + ", p.2]. Never name a page that was not given.",
      images.length ? `These pages are scans and come as the attached images, in this order: ${images.map((im, i) => `image ${i + 1} is page ${im.page}`).join("; ")}.` : "",
      block.text ? `Text of the pages:\n${block.text}` : "",
      block.cut ? "The text of the last pages was cut because the file is long; say so if a fact may be on a page that was left out." : "",
      instruction ? `Instruction: ${instruction}` : "",
    ].filter(Boolean).join("\n");
    const r = await this.ai.runFeature("doc_pdf", prompt, images.map((im) => ({ mime: im.mime, data_base64: im.data_base64 })));
    const withText = new Set(pdf.pages.filter((p) => p.text && !pdf.scanned.includes(p.num)).map((p) => p.num));
    const read = [...withText, ...images.map((im) => im.page)].sort((a, c) => a - c);
    return { id: r.id, text: r.text, sources: read.map((n) => ({ entity: "upload", id: `${filename}#${n}`, display: `${filename}, p.${n}` })) };
  }

  /** The field codes the AI side omits (privacy.masked_fields, scope ai or both; migration 1843). Masked means the field never enters a prompt. */
  private async maskedAiFields(): Promise<Set<string>> {
    const rows = await this.db.tx.$queryRaw<{ r: string[] }[]>(Prisma.sql`SELECT masked_fields_for('ai') AS r`);
    return new Set(rows[0]?.r ?? []);
  }

  /** Keeps the prompt lines whose field code is not masked; a masked field is left out entirely. */
  private unmaskedLines(masked: Set<string>, pairs: { code: string; line: string }[]): string[] {
    return pairs.filter((p) => !masked.has(p.code)).map((p) => p.line);
  }

  /** A site's short label inside a prompt: the name only while the admin has not masked it. */
  private siteLabel(site: { site_code: string; name: string }, masked: Set<string>): string {
    return masked.has("name") ? site.site_code : `${site.site_code} ${site.name}`;
  }

  /** One site row as the caller (RLS); a hidden or missing site is a 404. */
  private async readSite(siteId: string): Promise<SiteRow> {
    const rows = await this.db.tx.$queryRaw<SiteRow[]>(Prisma.sql`
      SELECT s.id::text, s.site_code, s.name, s.name_ar, s.overall_status::text,
             s.current_milestone, s.next_milestone, s.updated_at, r.name_en AS region
      FROM sites s LEFT JOIN regions r ON r.id = s.region_id
      WHERE s.id = ${siteId}::uuid`);
    if (!rows[0]) throw problems.notFound("The site does not exist or is not visible to you.");
    return rows[0];
  }
}
