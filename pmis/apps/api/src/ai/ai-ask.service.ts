import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { parse } from "../common/zod";
import { problems } from "../common/problem";
import { AiService } from "./ai.service";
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
  ) {}

  async ask(body: unknown): Promise<{ id: string; text: string; sources: AiSource[] }> {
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
    const read = await this.reader.askRecords(anchors, b.question);
    const records = cfg.max_records > 0 ? read.records.slice(0, cfg.max_records) : read.records;
    const lines = [
      "You answer a question inside a project management system. Answer from the records below only; when they do not hold the answer, say so plainly. Do not invent facts.",
    ];
    if (cfg.require_citations) lines.push("Cite every record you use by its kind and id.");
    if (cfg.answer_language === "ar") lines.push("Answer in Arabic.");
    if (cfg.answer_language === "en") lines.push("Answer in English.");
    if (cfg.system_prompt_extra.trim()) lines.push(cfg.system_prompt_extra.trim());
    for (const r of records) {
      lines.push(`Record ${r.kind} "${r.display}" (id ${r.id}):`);
      for (const f of r.fields) lines.push(`- ${f.code}: ${f.value ?? ""}`);
    }
    if (records.length === 0) lines.push("No records were read for this answer; say plainly that it is general wording, no records used.");
    lines.push(`Question: ${b.question}`);
    const r = await this.ai.runFeature("ask", lines.join("\n"));
    return { id: r.id, text: r.text.slice(0, cfg.max_answer_chars), sources: records.map((x) => ({ entity: x.kind, id: x.id, display: x.display })) };
  }
}
