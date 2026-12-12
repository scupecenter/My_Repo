import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { parse } from "../common/zod";
import { problems } from "../common/problem";
import { AiService } from "./ai.service";
import { DbService } from "../db/db.service";
import { Prisma } from "../generated/prisma/client";
import { connectCitations, deterministicAnswer, resolveAsk, verifyCitations } from "./ai-deterministic";
import { AiReaderService, kindParam } from "./ai-reader.service";
import type { AiSource } from "./ai-features.service";

const askBody = z
  .object({
    question: z.string().trim().min(1).max(2000),
    records: z.array(z.object({ kind: kindParam, id: z.string().max(64) }).strict()).min(1).max(10000).optional(),
  })
  .strict();

/**
 * The free-form ask (BUILD-AI-01 lane D, contract 0.15.9588, migration 9588): one question over the records of the AI
 * record reader. With anchor records (the "Ask about this record" button sends them) the answer is about exactly those;
 * without anchors the question itself is the text filter across the five kinds. Either way every record is read as the
 * caller through the reader (row security, masked fields omitted, hidden records never revealed), at most the record
 * cap in force. The answer cites the records read; the call is an ai_calls row like any feature call, behind the ask
 * feature switch (default off).
 */
@Injectable()
export class AiAskService {
  constructor(
    private readonly reader: AiReaderService,
    private readonly ai: AiService,
    private readonly db: DbService,
  ) {}

  async ask(body: unknown): Promise<{ id: string; text: string; sources: AiSource[]; caps: { ask: number; effective: number } }> {
    const b = parse(askBody, body);
    const cfg = await this.ai.askSettings();
    if (b.question.length > cfg.max_question_chars) {
      throw problems.validation(
        [{ path: "/question", code: "too_long", message: `At most ${cfg.max_question_chars} characters.` }],
        `The question is at most ${cfg.max_question_chars} characters.`);
    }
    if (!cfg.allow_unanchored && !b.records?.length) {
      throw problems.validation(
        [{ path: "/records", code: "required", message: "Ask about a record." }],
        "AI Ask is set to anchored questions only.");
    }
    const anchors = cfg.scope_kinds.length
      ? (b.records ?? []).filter((r) => cfg.scope_kinds.includes(r.kind))
      : b.records;
    if (cfg.max_records > 0 && (anchors?.length ?? 0) > cfg.max_records) {
      throw problems.validation(
        [{ path: "/records", code: "too_long", message: `At most ${cfg.max_records} records per call.` }],
        `One call reads at most ${cfg.max_records} records.`);
    }
    const read = await this.reader.askRecords(anchors, b.question, cfg.max_records);
    const records = read.records;
    const caps = { ask: cfg.max_records, effective: read.max_records };
    const lines = [
      "You answer a question inside a project management system. Answer from the records below only; when they do not hold the answer, say so plainly. Do not invent facts.",
    ];
    if (cfg.require_citations) lines.push("Cite every record you use exactly as [kind:id]; citations that do not name a record below are removed.");
    if (cfg.answer_language === "ar") lines.push("Answer in Arabic.");
    if (cfg.answer_language === "en") lines.push("Answer in English.");
    if (cfg.system_prompt_extra.trim()) lines.push(cfg.system_prompt_extra.trim());
    for (const r of records) {
      lines.push(`Record ${r.kind} "${r.display}" (id ${r.id}):`);
      for (const f of r.fields) lines.push(`- ${f.code}: ${f.value ?? ""}`);
    }
    if (records.length === 0) lines.push("No records were read for this answer; say plainly that it is general wording, no records used.");
    lines.push(`Question: ${b.question}`);
    const sources = records.map((x) => ({ entity: x.kind, id: x.id, display: x.display }));
    // Tier 0 (one AI engine): explicit count/check/KPI/view/report intents are answered
    // deterministically from the records read — no provider call, no key needed.
    const tier0 = deterministicAnswer(resolveAsk(b.question), records, {
      capped: records.length >= caps.effective,
      lang: cfg.answer_language === "ar" ? "ar" : "en",
    });
    if (tier0 !== null) return { id: "tier0", text: tier0.slice(0, cfg.max_answer_chars), sources, caps };
    const r = await this.ai.runFeature("ask", lines.join("\n"));
    const verified = cfg.require_citations ? verifyCitations(r.text, sources).text : r.text;
    return { id: r.id, text: verified.slice(0, cfg.max_answer_chars), sources, caps };
  }

  /**
   * Connect Ask surface bridge (one AI engine): answer a queued Connect Ask
   * thread through this engine and write the answer through the surface's
   * answer door (ask_answer_write) with labelled citations. Guarded: while
   * the Connect Ask carrier has not merged this reports written:false instead
   * of failing, and an answer with no record read is never written (the door
   * refuses citation-less answers by design).
   */
  async answerConnectThread(body: unknown): Promise<{ written: boolean; reason?: string; id?: string }> {
    const b = parse(
      z.object({ thread_id: z.string().uuid(), question: z.string().trim().min(1).max(2000) }).strict(),
      body,
    );
    const r = await this.ask({ question: b.question });
    const citations = connectCitations(r.sources);
    if (citations.length === 0) return { written: false, reason: "no_citations" };
    const rows = await this.db.tx.$queryRaw<{ present: boolean }[]>(
      Prisma.sql`SELECT to_regprocedure('public.ask_answer_write(uuid,text,jsonb)') IS NOT NULL AS present`);
    if (!rows[0]?.present) return { written: false, reason: "connect_ask_surface_not_merged" };
    const written = await this.db.tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT public.ask_answer_write(${b.thread_id}::uuid, ${r.text}::text, ${JSON.stringify(citations)}::jsonb) AS id`);
    return { written: true, id: written[0]!.id };
  }
}
