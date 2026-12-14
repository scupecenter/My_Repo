import { Injectable } from "@nestjs/common";
import { Prisma } from '../generated/prisma/client';
import { z } from "zod";
import { problems } from "../common/problem";
import { DbService } from "../db/db.service";

/**
 * AI record reader (BUILD-AI-01 lane B, contract 0.15.9586, citations spec docs/spec/ai-answer-citations.md).
 * One read path for the five record kinds an AI feature may quote: register record, task, document, company,
 * warehouse item. Every read runs in the request transaction, so the caller's own row security decides the row:
 * a row the caller may not see comes back empty and the endpoint answers 404, the same shape as a record that does
 * not exist. No definer function and no bypass reads the row. Field codes listed in `privacy.masked_fields`
 * (scope ai or both, migration 1843) are omitted from the answer entirely - masked means omitted, never a placeholder.
 * The endpoint needs the `ai` view right, a mode that is not off (the kill switch closes every AI surface) and the
 * per-kind read scope `ai_read.<scope>` view, checked through `ai_can_read(scope)` (migration 9592) before any row
 * is read: register-record reads `registers`, task reads `tasks`, document reads `documents`, company reads
 * `companies` and warehouse-item reads `warehouse`. A missing scope is a 403, never a hint about the record.
 */

export const AI_RECORD_KINDS = ["register-record", "task", "document", "company", "warehouse-item"] as const;
export type AiRecordKind = (typeof AI_RECORD_KINDS)[number];

export const kindParam = z.enum(AI_RECORD_KINDS);

/** The `ai_read.<scope>` scope each record kind needs (migration 9592); one scope per kind of data. */
export const AI_RECORD_SCOPES: Record<AiRecordKind, string> = {
  "register-record": "registers",
  task: "tasks",
  document: "documents",
  company: "companies",
  "warehouse-item": "warehouse",
};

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

interface GateRow {
  access: string;
  scoped: boolean;
}

@Injectable()
export class AiReaderService {
  constructor(private readonly db: DbService) {}

  /** The door: a signed-in caller with the `ai` view right, a mode that is not off and the kind's `ai_read.<scope>` scope (`ai_can_read`, 9592). */
  private async gate(kind: AiRecordKind): Promise<void> {
    const scope = AI_RECORD_SCOPES[kind];
    const rows = await this.db.tx.$queryRaw<GateRow[]>(
      Prisma.sql`SELECT ai_cfg() ->> 'access' AS access, public.ai_can_read(${scope}) AS scoped`,
    );
    const g = rows[0];
    if (!g || g.access === "off") throw problems.forbidden("action_forbidden", "AI access is off.");
    // ai_can_read(scope) already requires the mode on, the ai view right and the scope (9592), on the
    // caller's own assignment (a region-scoped assignment counts; row security decides the rows).
    if (!g.scoped) throw problems.forbidden("action_forbidden", "No AI read scope for this kind of data.");
  }

  /** The field codes the AI side omits (privacy.masked_fields, scope ai or both; migration 1843). */
  private async maskedAiFields(): Promise<Set<string>> {
    const rows = await this.db.tx.$queryRaw<{ r: string[] }[]>(Prisma.sql`SELECT masked_fields_for('ai') AS r`);
    return new Set(rows[0]?.r ?? []);
  }

  /** Reads one record of the given kind as the caller. A hidden or missing record is a 404. */
  async readRecord(kind: AiRecordKind, id: string): Promise<AiRecordView> {
    if (!z.string().uuid().safeParse(id).success) throw problems.notFound();
    await this.gate(kind);
    const masked = await this.maskedAiFields();
    const view =
      kind === "register-record" ? await this.readRegisterRecord(id, masked)
      : kind === "task" ? await this.readTask(id, masked)
      : kind === "document" ? await this.readDocument(id, masked)
      : kind === "company" ? await this.readCompany(id, masked)
      : await this.readWarehouseItem(id, masked);
    if (!view) throw problems.notFound();
    return view;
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
      LEFT JOIN regions rg ON rg.id = r.region_id
      WHERE r.id = ${id}::uuid AND app_region_read(r.is_global, r.region_id)`);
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
      LEFT JOIN regions rg ON rg.id = t.region_id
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
    const fields = this.fixed(masked, [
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
}
