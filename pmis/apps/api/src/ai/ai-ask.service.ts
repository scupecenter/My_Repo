import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { parse } from "../common/zod";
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
    const { records } = await this.reader.askRecords(b.records, b.question);
    const lines = [
      "You answer a question inside a project management system. Answer from the records below only; when they do not hold the answer, say so plainly. Do not invent facts.",
    ];
    for (const r of records) {
      lines.push(`Record ${r.kind} "${r.display}" (id ${r.id}):`);
      for (const f of r.fields) lines.push(`- ${f.code}: ${f.value ?? ""}`);
    }
    if (records.length === 0) lines.push("No records were read for this answer; say plainly that it is general wording, no records used.");
    lines.push(`Question: ${b.question}`);
    const r = await this.ai.runFeature("ask", lines.join("\n"));
    return { id: r.id, text: r.text, sources: records.map((x) => ({ entity: x.kind, id: x.id, display: x.display })) };
  }
}
