import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { ProblemException, problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { AiReaderService, kindParam } from "./ai-reader.service";

/**
 * Save an AI answer as a report (BUILD-AI-01 lane E, contract 0.15.9589, migration 9589). The answer a person chose to keep
 * (title, question, text, the records it cited) is written as that person, behind the ai view right and the read_write AI mode
 * (both checked in the database door), and every save and delete is an audit row. Before the save each cited record is read
 * again through the AI record reader as the caller: a record the caller cannot see (or that does not exist) refuses the save
 * with 422, so a saved report never cites what its owner could not read. Export hands the report out as Markdown or CSV and
 * is a file export (the `disable_export` lock applies). Only the owner sees a saved answer; another person's id is a 404.
 */
export interface AiSavedAnswer {
  id: string;
  title: string;
  question: string;
  answer: string;
  sources: { entity: string; id: string; display: string }[];
  ai_call_id: string | null;
  created_at: string;
}

const sourceItem = z.object({ entity: kindParam, id: z.string().uuid(), display: z.string().max(300) }).strict();
const saveBody = z
  .object({
    title: z.string().trim().min(1).max(200),
    question: z.string().trim().min(1).max(2000),
    answer: z.string().min(1).max(50000),
    sources: z.array(sourceItem).max(200).default([]),
    ai_call_id: z.string().uuid().nullish(),
  })
  .strict();
const listQuery = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) });
const idParam = z.string().uuid();
export const exportFormat = z.enum(["md", "csv"]);

const csvCell = (v: string): string => {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
};

@Injectable()
export class AiAnswersService {
  constructor(
    private readonly db: DbService,
    private readonly reader: AiReaderService,
  ) {}

  /** The doors refuse with a Postgres insufficient_privilege; the API answers 403 like the reader does. */
  private async door<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (e) {
      const m = e instanceof Error ? e.message : "";
      if (/No right to use AI|AI write access is off|no signed-in actor/i.test(m)) throw problems.forbidden("action_forbidden", m.includes("off") ? "AI write access is off." : "No right to use AI features.");
      throw e;
    }
  }

  async save(body: unknown): Promise<AiSavedAnswer> {
    const b = parse(saveBody, body);
    for (const s of b.sources) {
      try {
        await this.reader.readRecord(s.entity, s.id);
      } catch (e) {
        if (e instanceof ProblemException && e.getStatus() === 404) {
          throw problems.validation([{ path: "/sources", code: "invalid", message: "A cited record is not readable by you." }]);
        }
        throw e;
      }
    }
    const sources = b.sources.map((s) => ({ entity: s.entity, id: s.id, display: s.display }));
    return this.door(async () => {
      const rows = await this.db.tx.$queryRaw<{ r: AiSavedAnswer }[]>(
        Prisma.sql`SELECT ai_answer_save(${b.title}, ${b.question}, ${b.answer}, ${JSON.stringify(sources)}::jsonb, ${b.ai_call_id ?? null}::uuid) AS r`,
      );
      return rows[0]!.r;
    });
  }

  async list(query: unknown): Promise<{ total: number; items: AiSavedAnswer[] }> {
    const q = parse(listQuery, query);
    return this.door(async () => {
      const rows = await this.db.tx.$queryRaw<{ r: { total: number | string; items: AiSavedAnswer[] } }[]>(Prisma.sql`SELECT ai_answer_list(${q.limit}::int, ${q.offset}::int) AS r`);
      const r = rows[0]!.r;
      return { total: Number(r.total), items: r.items };
    });
  }

  async get(id: string): Promise<AiSavedAnswer> {
    const uid = parse(idParam, id);
    const r = await this.door(async () => (await this.db.tx.$queryRaw<{ r: AiSavedAnswer | null }[]>(Prisma.sql`SELECT ai_answer_get(${uid}::uuid) AS r`))[0]?.r ?? null);
    if (!r) throw problems.notFound();
    return r;
  }

  async remove(id: string): Promise<void> {
    const uid = parse(idParam, id);
    const ok = await this.door(async () => (await this.db.tx.$queryRaw<{ r: boolean }[]>(Prisma.sql`SELECT ai_answer_delete(${uid}::uuid) AS r`))[0]?.r ?? false);
    if (!ok) throw problems.notFound();
  }

  /** The owner's report as a file: Markdown (title, question, answer, cited records) or CSV (one row per cited record). One audit row per export. */
  async exportFile(id: string, format: unknown): Promise<{ filename: string; contentType: string; body: string }> {
    const f = parse(exportFormat, format ?? "md");
    const a = await this.get(id);
    await this.db.tx.$queryRaw(
      Prisma.sql`SELECT public.log_audit_write('ai_answer_export', 'ai_saved_answer', ${a.id}, NULL, ${JSON.stringify({ format: f, records: a.sources.length })}::jsonb, 'AI answer exported by its owner')`,
    );
    const base = `ai-answer-${a.id.slice(0, 8)}`;
    if (f === "md") {
      const lines = [`# ${a.title}`, "", `**Question:** ${a.question}`, "", a.answer, "", `Saved: ${a.created_at}`, "", "## Records used"];
      if (a.sources.length === 0) lines.push("", "None.");
      for (const s of a.sources) lines.push(`- ${s.entity}: ${s.display} (${s.id})`);
      return { filename: `${base}.md`, contentType: "text/markdown; charset=utf-8", body: `${lines.join("\n")}\n` };
    }
    const rows = [["title", "question", "answer", "entity", "record_id", "record"].map(csvCell).join(",")];
    const src = a.sources.length > 0 ? a.sources : [{ entity: "", id: "", display: "" }];
    for (const s of src) rows.push([a.title, a.question, a.answer, s.entity, s.id, s.display].map(csvCell).join(","));
    return { filename: `${base}.csv`, contentType: "text/csv; charset=utf-8", body: `\uFEFF${rows.join("\r\n")}\r\n` };
  }
}
