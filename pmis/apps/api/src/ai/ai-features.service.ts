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
    const rows = await this.db.tx.$queryRaw<SiteRow[]>(Prisma.sql`
      SELECT s.id::text, s.site_code, s.name, s.name_ar, s.overall_status::text,
             s.current_milestone, s.next_milestone, s.updated_at, r.name_en AS region
      FROM sites s LEFT JOIN "Region" r ON r.id = s.region_id
      WHERE s.id = ${b.site_id}::uuid`);
    const site = rows[0];
    if (!site) throw problems.notFound("The site does not exist or is not visible to you.");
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
}
