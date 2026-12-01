import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { AiService } from "./ai.service";

/** One record an answer used, per the citations spec (docs/spec/ai-answer-citations.md): every feature answer names the records it read. */
export interface AiSource {
  entity: string;
  id: string;
  display: string;
}

const draftBody = z
  .object({
    site_id: z.string().uuid(),
    instruction: z.string().trim().max(500).optional(),
  })
  .strict();

const siteBody = z.object({ site_id: z.string().uuid() }).strict();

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
    const prompt = [
      "You draft short site report text for a telecoms project management system. Use only the fields below; do not invent facts.",
      `Site code: ${site.site_code}`,
      `Name: ${site.name}${site.name_ar ? ` (${site.name_ar})` : ""}`,
      `Region: ${site.region ?? "not set"}`,
      `Overall status: ${site.overall_status}`,
      `Current milestone: ${site.current_milestone ?? "none"}`,
      `Next milestone: ${site.next_milestone ?? "none"}`,
      `Last updated: ${site.updated_at.toISOString().slice(0, 10)}`,
      b.instruction ? `Instruction: ${b.instruction}` : "Write a brief status paragraph.",
    ].join("\n");
    const r = await this.ai.runFeature("draft_text", prompt);
    return { id: r.id, text: r.text, sources: [{ entity: "site", id: site.id, display: `${site.site_code} ${site.name}` }] };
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
    const prompt = [
      "Summarize the task status of one site in at most three short sentences. Use only the numbers below; do not invent facts.",
      `Site: ${site.site_code} ${site.name}`,
      `Tasks by state: ${Object.entries(byState).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`,
      `Overdue open tasks (planned date passed): ${overdue[0]?.n ?? 0}`,
      recent.length ? `Recently approved: ${recent.map((r2) => r2.name).join("; ")}` : "Recently approved: none",
    ].join("\n");
    const r = await this.ai.runFeature("summarize", prompt);
    const sources: AiSource[] = [{ entity: "site", id: site.id, display: `${site.site_code} ${site.name}` },
      ...recent.map((t) => ({ entity: "task", id: t.id, display: t.name }))];
    return { id: r.id, text: r.text, sources };
  }

  /** One site row as the caller (RLS); a hidden or missing site is a 404. */
  private async readSite(siteId: string): Promise<SiteRow> {
    const rows = await this.db.tx.$queryRaw<SiteRow[]>(Prisma.sql`
      SELECT s.id::text, s.site_code, s.name, s.name_ar, s.overall_status::text,
             s.current_milestone, s.next_milestone, s.updated_at, r.name_en AS region
      FROM sites s LEFT JOIN "Region" r ON r.id = s.region_id
      WHERE s.id = ${siteId}::uuid`);
    if (!rows[0]) throw problems.notFound("The site does not exist or is not visible to you.");
    return rows[0];
  }
}
