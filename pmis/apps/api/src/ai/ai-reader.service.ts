import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { problems } from "../common/problem";
import { AccessService } from "../access/access.service";
import { DbService } from "../db/db.service";

/**
 * AI record reader (BUILD-AI-01 lane B, contract 0.15.9586, citations spec docs/spec/ai-answer-citations.md).
 * One read path for the five record kinds an AI feature may quote: register record, task, document, company,
 * warehouse item. Every read runs in the request transaction, so the caller's own row security is the only gate:
 * a row the caller may not see comes back empty and the endpoint answers 404, the same shape as a record that does
 * not exist. No definer function and no bypass reads the row. Field codes listed in `privacy.masked_fields`
 * (scope ai or both, migration 1843) are omitted from the answer entirely - masked means omitted, never a placeholder.
 * The endpoint needs the `ai` view right and a mode that is not off (the kill switch closes every AI surface).
 */

export const AI_RECORD_KINDS = ["register-record", "task", "document", "company", "warehouse-item"] as const;
export type AiRecordKind = (typeof AI_RECORD_KINDS)[number];

/** Longest slice of a library document's extracted text one read returns (characters); the rest is flagged as truncated. */
export const AI_DOC_TEXT_MAX = 20000;

export const kindParam = z.enum(AI_RECORD_KINDS);

export interface AiRecordField {
  code: string;
  value: string | number | boolean | null;
}

export interface AiRecordView {
  kind: AiRecordKind;
  id: string;
  display: string;
  fields: AiRecordField[];
}

export interface AiRecordListItem {
  id: string;
  display: string;
}

export interface AiRecordList {
  kind: AiRecordKind;
  items: AiRecordListItem[];
  total: number;
  next_cursor: number | null;
  max_records: number;
}

export interface AiRecordOpenResult {
  records: AiRecordView[];
  max_records: number;
}

export interface AiRecordAggregate {
  kind: AiRecordKind;
  total: number;
  max_records: number;
}

interface GateRow {
  access: string;
  can: boolean;
}

@Injectable()
export class AiReaderService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  /** The door: a signed-in caller with the `ai` view right and a mode that is not off. */
  private async gate(): Promise<void> {
    const rows = await this.db.tx.$queryRaw<GateRow[]>(
      Prisma.sql`SELECT ai_cfg() ->> 'access' AS access, public.app_can('ai', 'view') AS can`,
    );
    const g = rows[0];
    if (!g || g.access === "off") throw problems.forbidden("action_forbidden", "AI access is off.");
    if (!g.can) throw problems.forbidden("action_forbidden", "No right to use AI features.");
  }

  /** The field codes the AI side omits (privacy.masked_fields, scope ai or both; migration 1843). */
  private async maskedAiFields(): Promise<Set<string>> {
    const rows = await this.db.tx.$queryRaw<{ r: string[] }[]>(Prisma.sql`SELECT masked_fields_for('ai') AS r`);
    return new Set(rows[0]?.r ?? []);
  }

  /** Reads one record of the given kind as the caller. A hidden or missing record is a 404. */
  async readRecord(kind: AiRecordKind, id: string): Promise<AiRecordView> {
    const view = await this.tryReadRecord(kind, id);
    if (!view) throw problems.notFound();
    return view;
  }

  /** The same read without the 404: a hidden or missing record is null, so a batch never reveals which ids exist. */
  private async tryReadRecord(kind: AiRecordKind, id: string): Promise<AiRecordView | null> {
    if (!z.string().uuid().safeParse(id).success) return null;
    await this.gate();
    const masked = await this.maskedAiFields();
    return kind === "register-record" ? await this.readRegisterRecord(id, masked)
      : kind === "task" ? await this.readTask(id, masked)
      : kind === "document" ? await this.readDocument(id, masked)
      : kind === "company" ? await this.readCompany(id, masked)
      : await this.readWarehouseItem(id, masked);
  }

  /** The per-call cap, read from Settings on every call (ai.reader, migration 9587): a change takes effect without a deploy. */
  private async maxRecords(): Promise<number> {
    const rows = await this.db.tx.$queryRaw<{ r: number | null }[]>(Prisma.sql`SELECT ai_reader_max_records() AS r`);
    const r = rows[0]?.r;
    if (!r) throw problems.forbidden("action_forbidden", "The AI record cap is not configured.");
    return r;
  }

  /** Lists record ids and display lines of one kind as the caller, page by page (offset cursor, stable order). */
  async listRecords(kind: AiRecordKind, q: string | undefined, cursor: number, limit: number | undefined): Promise<AiRecordList> {
    await this.gate();
    const cap = await this.maxRecords();
    const take = Math.max(1, Math.min(limit ?? cap, cap));
    const skip = Math.max(0, cursor);
    const pat = q && q.trim() ? `%${q.trim().replace(/[%_\\]/g, (c) => "\\" + c)}%` : null;
    const { items, total } =
      kind === "register-record" ? await this.listRegisterRecords(pat, take, skip)
      : kind === "task" ? await this.listTasks(pat, take, skip)
      : kind === "document" ? await this.listDocuments(pat, take, skip)
      : kind === "company" ? await this.listCompanies(pat, take, skip)
      : await this.listWarehouseItems(pat, take, skip);
    const next = skip + items.length < total ? skip + items.length : null;
    return { kind, items, total, next_cursor: next, max_records: cap };
  }

  /** Opens several records at once (at most the cap): hidden or missing ids are silently omitted, never revealed. */
  async openRecords(items: { kind: AiRecordKind; id: string }[]): Promise<AiRecordOpenResult> {
    await this.gate();
    const cap = await this.maxRecords();
    if (items.length > cap) {
      throw problems.validation([{ path: "/items", code: "too_long", message: `At most ${cap} records per call.` }], `One call opens at most ${cap} records.`);
    }
    const records: AiRecordView[] = [];
    for (const it of items) {
      const view = await this.tryReadRecord(it.kind, it.id);
      if (view) records.push(view);
    }
    return { records, max_records: cap };
  }

  /** The records one free-form ask may read: the anchor records, or a word search across the kinds - at most the cap in all. */
  async askRecords(anchors: { kind: AiRecordKind; id: string }[] | undefined, q: string | undefined): Promise<{ records: AiRecordView[]; max_records: number }> {
    await this.gate();
    const cap = await this.maxRecords();
    if (anchors && anchors.length) {
      if (anchors.length > cap) {
        throw problems.validation([{ path: "/records", code: "too_long", message: `At most ${cap} records per call.` }], `One call reads at most ${cap} records.`);
      }
      const records: AiRecordView[] = [];
      for (const a of anchors) {
        const view = await this.tryReadRecord(a.kind, a.id);
        if (view) records.push(view);
      }
      return { records, max_records: cap };
    }
    const records: AiRecordView[] = [];
    // The question's significant words (4+ letters, at most 5) are the text filter; a record matching any word is a candidate.
    const words = (q ?? "").split(/[^A-Za-z0-9]+/).filter((w) => w.length >= 4).slice(0, 5);
    if (words.length) {
      const share = Math.max(1, Math.floor(cap / AI_RECORD_KINDS.length));
      const seen = new Set<string>();
      for (const kind of AI_RECORD_KINDS) {
        if (records.length >= cap) break;
        for (const w of words) {
          if (records.length >= cap) break;
          const page = await this.listRecords(kind, w, 0, share);
          for (const item of page.items) {
            if (records.length >= cap || seen.has(item.id)) continue;
            seen.add(item.id);
            const view = await this.tryReadRecord(kind, item.id);
            if (view) records.push(view);
          }
        }
      }
    }
    return { records, max_records: cap };
  }

  /** Counts the records of one kind the caller may see (an optional text filter narrows the count). */
  async aggregateRecords(kind: AiRecordKind, q: string | undefined): Promise<AiRecordAggregate> {
    await this.gate();
    const cap = await this.maxRecords();
    const pat = q && q.trim() ? `%${q.trim().replace(/[%_\\]/g, (c) => "\\" + c)}%` : null;
    const total =
      kind === "register-record" ? await this.countRegisterRecords(pat)
      : kind === "task" ? await this.countTasks(pat)
      : kind === "document" ? await this.countDocuments(pat)
      : kind === "company" ? await this.countCompanies(pat)
      : await this.countWarehouseItems(pat);
    return { kind, total, max_records: cap };
  }

  /** Fixed columns become fields only while their code is not masked; a masked code never appears. */
  private fixed(masked: Set<string>, pairs: { code: string; value: AiRecordField["value"] }[]): AiRecordField[] {
    return pairs.filter((p) => !masked.has(p.code)).map((p) => ({ code: p.code, value: p.value }));
  }

  /** A JSON object of extra values (register data, custom fields): one field per key, masked keys omitted. */
  private jsonFields(masked: Set<string>, prefix: string, obj: unknown): AiRecordField[] {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
    const out: AiRecordField[] = [];
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (masked.has(k)) continue;
      if (v === null || ["string", "number", "boolean"].includes(typeof v)) {
        out.push({ code: prefix ? `${prefix}.${k}` : k, value: v as AiRecordField["value"] });
      } else {
        out.push({ code: prefix ? `${prefix}.${k}` : k, value: JSON.stringify(v) });
      }
    }
    return out;
  }

  private async readRegisterRecord(id: string, masked: Set<string>): Promise<AiRecordView | null> {
    const rows = await this.db.tx.$queryRaw<
      { id: string; register_key: string; record_type: string | null; state: string; version_no: number; site_code: string | null; region: string | null; source: string; updated_at: Date; data: unknown }[]
    >(Prisma.sql`
      SELECT r.id::text, r.register_key, r.record_type, r.state, r.version_no, s.site_code, rg.name_en AS region,
             r.source, r.updated_at, r.data
      FROM register_records r
      LEFT JOIN sites s ON s.id = r.site_id
      LEFT JOIN "Region" rg ON rg.id = r.region_id
      WHERE r.id = ${id}::uuid`);
    const r = rows[0];
    if (!r) return null;
    const fields = [
      ...this.fixed(masked, [
        { code: "register_key", value: r.register_key },
        { code: "record_type", value: r.record_type },
        { code: "state", value: r.state },
        { code: "version_no", value: r.version_no },
        { code: "site_code", value: r.site_code },
        { code: "region", value: r.region },
        { code: "source", value: r.source },
        { code: "updated_at", value: r.updated_at.toISOString() },
      ]),
      ...this.jsonFields(masked, "", r.data),
    ];
    return { kind: "register-record", id: r.id, display: `${r.register_key} v${r.version_no}${r.record_type ? ` (${r.record_type})` : ""}`, fields };
  }

  private async readTask(id: string, masked: Set<string>): Promise<AiRecordView | null> {
    const rows = await this.db.tx.$queryRaw<
      { id: string; name: string; state: string; site_code: string; region: string | null; party: string | null; planned_date: Date | null; actual_date: Date | null; approved_date: Date | null; due_date: Date | null; values: unknown }[]
    >(Prisma.sql`
      SELECT t.id::text, d.name_en AS name, t.state::text, s.site_code, rg.name_en AS region, ep.name AS party,
             t.planned_date, t.actual_date, t.approved_date, t.due_date, t.values
      FROM task_instances t
      JOIN task_definitions d ON d.id = t.task_def_id
      JOIN sites s ON s.id = t.site_id
      LEFT JOIN "Region" rg ON rg.id = t.region_id
      LEFT JOIN external_parties ep ON ep.id = t.external_party_id
      WHERE t.id = ${id}::uuid`);
    const r = rows[0];
    if (!r) return null;
    const date = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
    const fields = [
      ...this.fixed(masked, [
        { code: "name", value: r.name },
        { code: "state", value: r.state },
        { code: "site_code", value: r.site_code },
        { code: "region", value: r.region },
        { code: "external_party", value: r.party },
        { code: "planned_date", value: date(r.planned_date) },
        { code: "actual_date", value: date(r.actual_date) },
        { code: "approved_date", value: date(r.approved_date) },
        { code: "due_date", value: date(r.due_date) },
      ]),
      ...this.jsonFields(masked, "values", r.values),
    ];
    return { kind: "task", id: r.id, display: `${r.name} (${r.site_code})`, fields };
  }

  private async readDocument(id: string, masked: Set<string>): Promise<AiRecordView | null> {
    const rows = await this.db.tx.$queryRaw<
      { id: string; original_name: string; doc_type: string; code: string; status: string; version: number; mime_type: string; size_bytes: bigint | number; uploaded_at: Date; approved_date: Date | null; valid_to: Date | null; site_code: string | null }[]
    >(Prisma.sql`
      SELECT f.id::text, f.original_name, dt.name_en AS doc_type, dt.code, sl.status::text, f.version,
             f.mime_type, f.size_bytes, f.uploaded_at, f.approved_date, sl.valid_to, s.site_code
      FROM document_files f
      JOIN document_slots sl ON sl.id = f.slot_id
      JOIN document_types dt ON dt.id = sl.doc_type_id
      LEFT JOIN sites s ON s.id = sl.site_id
      WHERE f.id = ${id}::uuid AND f.is_current AND f.withdrawn_at IS NULL`);
    const r = rows[0];
    if (!r) return null;
    const date = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
    const text = await this.documentText(id);
    const fields = this.fixed(masked, [
      ...text,
      { code: "original_name", value: r.original_name },
      { code: "doc_type", value: r.doc_type },
      { code: "doc_type_code", value: r.code },
      { code: "status", value: r.status },
      { code: "version", value: r.version },
      { code: "mime_type", value: r.mime_type },
      { code: "size_bytes", value: Number(r.size_bytes) },
      { code: "uploaded_at", value: r.uploaded_at.toISOString() },
      { code: "approved_date", value: date(r.approved_date) },
      { code: "valid_to", value: date(r.valid_to) },
      { code: "site_code", value: r.site_code },
    ]);
    return { kind: "document", id: r.id, display: r.original_name, fields };
  }

  /**
   * AI-INT-F: the text already extracted from a library document (document_texts, migration 0255, OCR 0892). The table
   * has the same row security as the file; the content also needs the documents view right (sites.documents) in the file's
   * region and only site documents (no register slot) are read, the same reach global search uses. Nothing is extracted
   * here: a file with no extracted text answers text_status only (pending, empty, unsupported, too_large, failed).
   */
  private async documentText(id: string): Promise<{ code: string; value: AiRecordField["value"] }[]> {
    const docRegions = await this.access.regions("sites.documents", "view");
    if (docRegions !== null && docRegions.length === 0) return [];
    const reach = docRegions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${docRegions}::int[])`;
    const rows = await this.db.tx.$queryRaw<{ status: string | null; chars: number | null; part: string | null }[]>(Prisma.sql`
      SELECT dt.status, dt.chars, left(dt.text_norm, ${AI_DOC_TEXT_MAX}) AS part
      FROM document_files f
      JOIN document_slots sl ON sl.id = f.slot_id
      JOIN sites s ON s.id = sl.site_id
      LEFT JOIN document_texts dt ON dt.file_id = f.id
      WHERE f.id = ${id}::uuid AND sl.register_key IS NULL ${reach}`);
    const r = rows[0];
    if (!r) return [];
    const status = r.status ?? "pending";
    if (status !== "done" && status !== "ocr") return [{ code: "text_status", value: status }];
    return [
      { code: "text_status", value: status },
      { code: "text_chars", value: r.chars ?? 0 },
      { code: "text_truncated", value: (r.chars ?? 0) > AI_DOC_TEXT_MAX },
      { code: "text", value: r.part ?? "" },
    ];
  }

  private async readCompany(id: string, masked: Set<string>): Promise<AiRecordView | null> {
    const rows = await this.db.tx.$queryRaw<
      { id: string; name: string; type: string; company_type: string | null; contract_ref: string | null; contract_start: Date | null; contract_end: Date | null; is_active: boolean; custom: unknown }[]
    >(Prisma.sql`
      SELECT p.id::text, p.name, p.type::text, p.company_type, p.contract_ref, p.contract_start, p.contract_end, p.is_active, p.custom
      FROM external_parties p
      WHERE p.id = ${id}::uuid`);
    const r = rows[0];
    if (!r) return null;
    const date = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
    const fields = [
      ...this.fixed(masked, [
        { code: "name", value: r.name },
        { code: "type", value: r.type },
        { code: "company_type", value: r.company_type },
        { code: "contract_ref", value: r.contract_ref },
        { code: "contract_start", value: date(r.contract_start) },
        { code: "contract_end", value: date(r.contract_end) },
        { code: "is_active", value: r.is_active },
      ]),
      ...this.jsonFields(masked, "custom", r.custom),
    ];
    return { kind: "company", id: r.id, display: r.name, fields };
  }

  private async readWarehouseItem(id: string, masked: Set<string>): Promise<AiRecordView | null> {
    const rows = await this.db.tx.$queryRaw<
      { id: string; item_code: string; item_group: string; name: string; unit: string | null; serialised: boolean; expiry_date: Date | null; custom: unknown }[]
    >(Prisma.sql`
      SELECT i.id::text, i.item_code, i.item_group, i.name, i.unit, i.serialised, i.expiry_date, i.custom
      FROM warehouse_items i
      WHERE i.id = ${id}::uuid`);
    const r = rows[0];
    if (!r) return null;
    const fields = [
      ...this.fixed(masked, [
        { code: "item_code", value: r.item_code },
        { code: "item_group", value: r.item_group },
        { code: "name", value: r.name },
        { code: "unit", value: r.unit },
        { code: "serialised", value: r.serialised },
        { code: "expiry_date", value: r.expiry_date ? r.expiry_date.toISOString().slice(0, 10) : null },
      ]),
      ...this.jsonFields(masked, "custom", r.custom),
    ];
    return { kind: "warehouse-item", id: r.id, display: `${r.item_code} ${r.name}`, fields };
  }

  private async listRegisterRecords(pat: string | null, take: number, skip: number): Promise<{ items: { id: string; display: string }[]; total: number }> {
    const items = await this.db.tx.$queryRaw<{ id: string; display: string }[]>(Prisma.sql`
      SELECT r.id::text AS id, (r.register_key || ' v' || r.version_no) AS display
      FROM register_records r
      WHERE (${pat}::text IS NULL OR r.register_key ILIKE ${pat} OR coalesce(r.record_type, '') ILIKE ${pat})
      ORDER BY r.register_key, r.id
      LIMIT ${take} OFFSET ${skip}`);
    return { items, total: await this.countRegisterRecords(pat) };
  }

  private async countRegisterRecords(pat: string | null): Promise<number> {
    const rows = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`
      SELECT count(*) AS n FROM register_records r
      WHERE (${pat}::text IS NULL OR r.register_key ILIKE ${pat} OR coalesce(r.record_type, '') ILIKE ${pat})`);
    return Number(rows[0]?.n ?? 0);
  }

  private async listTasks(pat: string | null, take: number, skip: number): Promise<{ items: { id: string; display: string }[]; total: number }> {
    const items = await this.db.tx.$queryRaw<{ id: string; display: string }[]>(Prisma.sql`
      SELECT t.id::text AS id, (d.name_en || ' (' || s.site_code || ')') AS display
      FROM task_instances t
      JOIN task_definitions d ON d.id = t.task_def_id
      JOIN sites s ON s.id = t.site_id
      WHERE (${pat}::text IS NULL OR d.name_en ILIKE ${pat} OR d.name_ar ILIKE ${pat} OR s.site_code ILIKE ${pat})
      ORDER BY d.name_en, t.id
      LIMIT ${take} OFFSET ${skip}`);
    return { items, total: await this.countTasks(pat) };
  }

  private async countTasks(pat: string | null): Promise<number> {
    const rows = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`
      SELECT count(*) AS n FROM task_instances t
      JOIN task_definitions d ON d.id = t.task_def_id
      JOIN sites s ON s.id = t.site_id
      WHERE (${pat}::text IS NULL OR d.name_en ILIKE ${pat} OR d.name_ar ILIKE ${pat} OR s.site_code ILIKE ${pat})`);
    return Number(rows[0]?.n ?? 0);
  }

  private async listDocuments(pat: string | null, take: number, skip: number): Promise<{ items: { id: string; display: string }[]; total: number }> {
    const items = await this.db.tx.$queryRaw<{ id: string; display: string }[]>(Prisma.sql`
      SELECT f.id::text AS id, f.original_name AS display
      FROM document_files f
      JOIN document_slots sl ON sl.id = f.slot_id
      JOIN document_types dt ON dt.id = sl.doc_type_id
      WHERE f.is_current AND f.withdrawn_at IS NULL
        AND (${pat}::text IS NULL OR f.original_name ILIKE ${pat} OR dt.name_en ILIKE ${pat} OR dt.code ILIKE ${pat})
      ORDER BY f.original_name, f.id
      LIMIT ${take} OFFSET ${skip}`);
    return { items, total: await this.countDocuments(pat) };
  }

  private async countDocuments(pat: string | null): Promise<number> {
    const rows = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`
      SELECT count(*) AS n
      FROM document_files f
      JOIN document_slots sl ON sl.id = f.slot_id
      JOIN document_types dt ON dt.id = sl.doc_type_id
      WHERE f.is_current AND f.withdrawn_at IS NULL
        AND (${pat}::text IS NULL OR f.original_name ILIKE ${pat} OR dt.name_en ILIKE ${pat} OR dt.code ILIKE ${pat})`);
    return Number(rows[0]?.n ?? 0);
  }

  private async listCompanies(pat: string | null, take: number, skip: number): Promise<{ items: { id: string; display: string }[]; total: number }> {
    const items = await this.db.tx.$queryRaw<{ id: string; display: string }[]>(Prisma.sql`
      SELECT p.id::text AS id, p.name AS display
      FROM external_parties p
      WHERE (${pat}::text IS NULL OR p.name ILIKE ${pat} OR coalesce(p.contract_ref, '') ILIKE ${pat})
      ORDER BY p.name, p.id
      LIMIT ${take} OFFSET ${skip}`);
    return { items, total: await this.countCompanies(pat) };
  }

  private async countCompanies(pat: string | null): Promise<number> {
    const rows = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`
      SELECT count(*) AS n FROM external_parties p
      WHERE (${pat}::text IS NULL OR p.name ILIKE ${pat} OR coalesce(p.contract_ref, '') ILIKE ${pat})`);
    return Number(rows[0]?.n ?? 0);
  }

  private async listWarehouseItems(pat: string | null, take: number, skip: number): Promise<{ items: { id: string; display: string }[]; total: number }> {
    const items = await this.db.tx.$queryRaw<{ id: string; display: string }[]>(Prisma.sql`
      SELECT i.id::text AS id, (i.item_code || ' ' || i.name) AS display
      FROM warehouse_items i
      WHERE (${pat}::text IS NULL OR i.item_code ILIKE ${pat} OR i.name ILIKE ${pat})
      ORDER BY i.item_code, i.id
      LIMIT ${take} OFFSET ${skip}`);
    return { items, total: await this.countWarehouseItems(pat) };
  }

  private async countWarehouseItems(pat: string | null): Promise<number> {
    const rows = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`
      SELECT count(*) AS n FROM warehouse_items i
      WHERE (${pat}::text IS NULL OR i.item_code ILIKE ${pat} OR i.name ILIKE ${pat})`);
    return Number(rows[0]?.n ?? 0);
  }

}
