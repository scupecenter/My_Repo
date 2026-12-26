import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { problems } from "../common/problem";
import { DbService } from "../db/db.service";
import { parse } from "../common/zod";
import {
  buildCitation, buildQueryPlan, driftReport, incidentResponse, normalizePlatform, planOrchestration,
  platformGate, platformStatus, semanticRefusal, validatePlatform,
  type AiIncidentKind, type AiNumberCitation, type AiPlatformSettings, type AiQueryPlan,
} from "./ai-platform";
import { aiCostSnapshot, aiCostSpentThisMonth, aiCostSpentToday, aiPlatformCallerContext } from "./ai-platform-context";

/**
 * AI record reader (BUILD-AI-01 lane B, contract 0.15.9586, citations spec docs/spec/ai-answer-citations.md).
 * One read path for the five record kinds an AI feature may quote: register record, task, document, company,
 * warehouse item. Every read runs in the request transaction, so the caller's own row security is the only gate:
 * a row the caller may not see comes back empty and the endpoint answers 404, the same shape as a record that does
 * not exist. No definer function and no bypass reads the row. Field codes listed in `privacy.masked_fields`
 * (scope ai or both, migration 1843) are omitted from the answer entirely - masked means omitted, never a placeholder.
 * The endpoint needs the `ai` view right and a mode that is not off (the kill switch closes every AI surface).
 * On top of the ai_read scope, every record also needs the caller's own module
 * permission for that record (999695): a register record needs view on its
 * register_definitions.module_key, a task sites view, a document library view,
 * a company contractors view and a warehouse item warehouse view, each inside
 * the caller's regions where the record carries one. An ai_read scope alone
 * never opens a record whose module the caller cannot use; the record simply
 * does not exist for them (404 / absent from lists and counts).
 *
 * Item 38 (inside #4416, sequenced after the O&M carriers): the O&M kinds
 * (handover batch, custody transfer, O&M ticket, NOC event, asset) read
 * through the one database door of migration 999697, never the tables
 * directly (the app role holds no SELECT on them). The door re-checks, in
 * the database, the ai_read.om scope, the caller's own unit view right,
 * region and project visibility, break-glass refusal and, once the O&M
 * custody scope exists, Delivery-vs-O&M custody visibility; a row outside
 * that scope is absent, exactly like a missing id. While an O&M table does
 * not exist yet the door answers absent/empty, so this carrier is safe to
 * merge in its sequence after O&M and invents no row before then. Masked
 * fields are omitted here as for every kind; citations and mandatory HITL
 * are unchanged, and can_execute stays false.
 */

export const AI_RECORD_KINDS = [
  "register-record", "task", "document", "company", "warehouse-item",
  "om-handover-batch", "om-custody-transfer", "om-ticket", "om-noc-event", "om-asset",
] as const;

/** The O&M kinds of item 38; each reads only through the 999697 door. */
export const AI_OM_RECORD_KINDS = [
  "om-handover-batch", "om-custody-transfer", "om-ticket", "om-noc-event", "om-asset",
] as const;
export type AiOmRecordKind = (typeof AI_OM_RECORD_KINDS)[number];
export const isOmKind = (kind: AiRecordKind): kind is AiOmRecordKind =>
  (AI_OM_RECORD_KINDS as readonly string[]).includes(kind);
export type AiRecordKind = (typeof AI_RECORD_KINDS)[number];

export const kindParam = z.enum(AI_RECORD_KINDS);

/** The `ai_read.<scope>` scope each record kind needs (migration 9592); one scope per kind of data. */
const AI_RECORD_SCOPES: Record<AiRecordKind, string> = {
  "register-record": "registers",
  task: "tasks",
  document: "documents",
  company: "companies",
  "warehouse-item": "warehouse",
  "om-handover-batch": "om",
  "om-custody-transfer": "om",
  "om-ticket": "om",
  "om-noc-event": "om",
  "om-asset": "om",
};

/**
 * The owning unit/module whose view right the caller must also hold
 * (folded from #4447): an ai_read scope alone never widens past the unit
 * permission. Register records are dynamic: the unit is the record's own
 * register_definitions.module_key, checked per record and in list/count
 * filters below, so canRead has no fixed unit for them.
 */
const AI_RECORD_UNITS: Record<AiRecordKind, string | null> = {
  "register-record": null,
  task: "sites",
  document: "library",
  company: "contractors",
  "warehouse-item": "warehouse",
  "om-handover-batch": "sites",
  "om-custody-transfer": "sites",
  "om-ticket": "corrective_work_orders",
  "om-noc-event": "corrective_work_orders",
  "om-asset": "sites",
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

interface AiRecordListItem {
  id: string;
  display: string;
}

export interface AiRecordList {
  kind: AiRecordKind;
  items: AiRecordListItem[];
  total: number;
  next_cursor: number | null;
  max_records: number;
  citation: AiNumberCitation;
  query_plan: AiQueryPlan;
}

export interface AiRecordOpenResult {
  records: AiRecordView[];
  max_records: number;
  citation: AiNumberCitation;
  query_plan: AiQueryPlan;
}

export interface AiRecordAggregate {
  kind: AiRecordKind;
  total: number;
  max_records: number;
  citation: AiNumberCitation;
  query_plan: AiQueryPlan;
}

interface GateRow {
  access: string;
  scoped: boolean;
}

@Injectable()
export class AiReaderService {
  constructor(private readonly db: DbService) {}

  /** Whether the caller holds the kind's ai_read scope (9592) and its unit view right, without refusing: the unanchored ask search skips kinds the caller cannot use. */
  private async canRead(kind: AiRecordKind): Promise<boolean> {
    const unit = AI_RECORD_UNITS[kind];
    const rows = await this.db.tx.$queryRaw<{ scoped: boolean; unit_ok: boolean }[]>(
      Prisma.sql`SELECT public.ai_can_read(${AI_RECORD_SCOPES[kind]}) AS scoped,
        (${unit}::text IS NULL OR public.app_has_permission(public.app_actor(), ${unit}, 'view'::"PermissionAction")) AS unit_ok`,
    );
    return rows[0]?.scoped === true && rows[0]?.unit_ok === true;
  }

  /** The door: a signed-in caller with the `ai` view right, a mode that is not off and the kind's `ai_read.<scope>` scope (`ai_can_read`, 9592). */
  private async gate(kind: AiRecordKind): Promise<void> {
    const scope = AI_RECORD_SCOPES[kind];
    const rows = await this.db.tx.$queryRaw<GateRow[]>(
      Prisma.sql`SELECT ai_cfg() ->> 'access' AS access, public.ai_can_read(${scope}) AS scoped`,
    );
    const g = rows[0];
    if (!g || g.access === "off") throw problems.forbidden("action_forbidden", "AI access is off.");
    if (!g.scoped) throw problems.forbidden("action_forbidden", "No AI read scope for this kind of data.");
    // AI platform gate (AI-01/SYS-12): hierarchy + multi-level kill switch + tool contract, off by default.
    const platform = await this.platformSettings();
    const ctx = platform.enabled ? await aiPlatformCallerContext(this.db) : {};
    const spent = platform.limits.max_cost_per_day > 0 ? (await aiCostSpentToday(this.db)).spent : 0;
    const spentMonth = platform.limits.max_cost_per_month > 0 ? (await aiCostSpentThisMonth(this.db)).spent : 0;
    const gate = platformGate(platform, { ...ctx, capability: "reader", tool: "ai.records.read", spent_today: spent, spent_this_month: spentMonth });
    if (!gate.allowed) throw problems.forbidden("action_forbidden", gate.reason ?? "AI platform gate refused the read.");
  }

  /** The AI platform settings in force (ai.reader.platform, 9587), read on every call; off by default. */
  async platformSettings(): Promise<AiPlatformSettings> {
    const rows = await this.db.tx.$queryRaw<{ r: { platform?: unknown } | null }[]>(Prisma.sql`SELECT ai_reader_cfg() AS r`);
    return normalizePlatform(rows[0]?.r?.platform);
  }

  /** Platform state for Settings > AI (admin door in the database): settings, tools, metrics, OWASP map. */
  async platformState(): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(Prisma.sql`SELECT ai_reader_state() AS r`);
    const state = rows[0]!.r;
    const p = normalizePlatform(state.platform);
    return { ...state, status: { ...platformStatus(p), cost: await aiCostSnapshot(this.db, p, p.limits.max_cost_per_day) } };
  }

  /** Save platform settings through the audited door (admin, reason, If-Match version). */
  async setPlatform(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({
      platform: z.record(z.string(), z.unknown()),
      reason: z.string().trim().min(3).max(1000),
      version: z.number().int().min(0).optional(),
    }).strict(), raw);
    const platform = normalizePlatform(b.platform);
    const errs = validatePlatform(platform);
    if (errs.length) throw problems.validation(errs.map((m) => ({ path: "/platform", code: "invalid", message: m })));
    const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(
      Prisma.sql`SELECT admin_set_ai_platform(${JSON.stringify(platform)}::jsonb, ${b.reason}::text, ${b.version ?? null}::int) AS r`);
    const state = rows[0]!.r;
    return { ...state, status: platformStatus(normalizePlatform(state.platform)) };
  }

  /**
   * Platform simulation (admin): the gate, orchestrator plan, semantic check, drift and incident
   * response a request would get, without calling a model or touching data.
   */
  async platformSimulate(raw: unknown): Promise<Record<string, unknown>> {
    await this.platformState();
    const b = parse(z.object({
      capability: z.string().max(60).optional(), tool: z.string().max(80).optional(),
      text: z.string().max(4000).optional(), provider_kind: z.enum(["local", "external"]).optional(),
      region: z.string().max(60).optional(), metric: z.string().max(80).optional(),
      tenant: z.string().max(120).optional(), project: z.string().max(120).optional(),
      user: z.string().max(120).optional(), roles: z.array(z.string().max(120)).max(50).optional(),
      steps: z.array(z.object({ tool: z.string().min(1).max(80), records: z.number().int().min(0).optional(),
        depends_on: z.array(z.number().int().min(0)).max(20).optional(),
        origin: z.enum(["user", "system", "retrieved", "tool_output"]).optional() }).strict()).max(50).optional(),
      baseline: z.object({ pass_rate: z.number().min(0).max(1), citation_rate: z.number().min(0).max(1),
        latency_p95_ms: z.number().min(0), cost_per_request: z.number().min(0) }).strict().optional(),
      current: z.object({ pass_rate: z.number().min(0).max(1), citation_rate: z.number().min(0).max(1),
        latency_p95_ms: z.number().min(0), cost_per_request: z.number().min(0) }).strict().optional(),
      incident: z.enum(["restricted_leak", "wrong_number_published", "unauthorized_change", "prompt_injection", "cost_runaway", "provider_outage"]).optional(),
    }).strict(), raw);
    const p = await this.platformSettings();
    // Default: the real caller context; an admin may name another scope to preview it.
    const caller = await aiPlatformCallerContext(this.db);
    const ctx = { tenant: b.tenant ?? caller.tenant, project: b.project ?? caller.project,
      user: b.user ?? caller.user, roles: b.roles ?? caller.roles };
    const spent = p.limits.max_cost_per_day > 0 ? (await aiCostSpentToday(this.db)).spent : 0;
    const spentMonth = p.limits.max_cost_per_month > 0 ? (await aiCostSpentThisMonth(this.db)).spent : 0;
    return {
      context: ctx,
      cost: await aiCostSnapshot(this.db, p, p.limits.max_cost_per_day),
      gate: platformGate(p, { ...ctx, capability: b.capability ?? "ask", tool: b.tool, text: b.text, provider_kind: b.provider_kind, region: b.region, spent_today: spent, spent_this_month: spentMonth }),
      plan: b.steps ? planOrchestration(p, b.steps, { ...ctx, capability: b.capability ?? "ask" }) : null,
      semantic_refusal: b.metric ? semanticRefusal(p, b.metric) : null,
      drift: b.baseline && b.current ? driftReport(p, b.baseline, b.current) : null,
      incident: b.incident ? incidentResponse(p, b.incident as AiIncidentKind) : null,
      status: platformStatus(p),
    };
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
    await this.gate(kind);
    const masked = await this.maskedAiFields();
    if (isOmKind(kind)) return await this.readOmRecord(kind, id, masked);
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
    await this.gate(kind);
    const cap = await this.maxRecords();
    const take = Math.max(1, Math.min(limit ?? cap, cap));
    const skip = Math.max(0, cursor);
    const pat = q && q.trim() ? `%${q.trim().replace(/[%_\\]/g, (c) => "\\" + c)}%` : null;
    const { items, total } = isOmKind(kind) ? await this.listOmRecords(kind, pat, take, skip)
      : kind === "register-record" ? await this.listRegisterRecords(pat, take, skip)
      : kind === "task" ? await this.listTasks(pat, take, skip)
      : kind === "document" ? await this.listDocuments(pat, take, skip)
      : kind === "company" ? await this.listCompanies(pat, take, skip)
      : await this.listWarehouseItems(pat, take, skip);
    const next = skip + items.length < total ? skip + items.length : null;
    const platform = await this.platformSettings();
    const filters = { kind, q: q ?? null, cursor: skip, limit: take };
    return {
      kind, items, total, next_cursor: next, max_records: cap,
      citation: buildCitation({ metric: "ai.record_list_total", value: total, filters, record_count: total, drilldown: "/ai/records/list" }),
      query_plan: buildQueryPlan(platform, { intent: `list ${kind}`, metric: "ai.record_list_total", entities: [kind], filters, limit: take, estimated_rows: total }),
    };
  }

  /** Opens several records at once (at most the cap): hidden or missing ids are silently omitted, never revealed. */
  async openRecords(items: { kind: AiRecordKind; id: string }[]): Promise<AiRecordOpenResult> {
    for (const kind of new Set(items.map((it) => it.kind))) await this.gate(kind);
    const cap = await this.maxRecords();
    if (items.length > cap) {
      throw problems.validation([{ path: "/items", code: "too_long", message: `At most ${cap} records per call.` }], `One call opens at most ${cap} records.`);
    }
    const records: AiRecordView[] = [];
    for (const it of items) {
      const view = await this.tryReadRecord(it.kind, it.id);
      if (view) records.push(view);
    }
    const platform = await this.platformSettings();
    const filters = { requested: items.length };
    return {
      records, max_records: cap,
      citation: buildCitation({ metric: "ai.record_open_count", value: records.length, filters, record_count: records.length, drilldown: "/ai/records/open" }),
      query_plan: buildQueryPlan(platform, { intent: "open records", metric: "ai.record_open_count", entities: [...new Set(items.map((it) => it.kind))], filters, limit: cap, estimated_rows: items.length }),
    };
  }

  /** Re-reads candidate ids as the caller and returns only the visible ones (context/selection verification,
   *  QAL-03): a hidden, forged or missing id is silently omitted, so existence is never leaked and a forged
   *  context can never widen what the ask may read. Scope gates still refuse per kind. */
  async visibleRecords(items: { kind: AiRecordKind; id: string }[]): Promise<AiRecordView[]> {
    const out: AiRecordView[] = [];
    const seen = new Set<string>();
    for (const it of items) {
      const key = `${it.kind}:${it.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const view = await this.tryReadRecord(it.kind, it.id);
      if (view) out.push(view);
    }
    return out;
  }

  /** The records one free-form ask may read: the anchor records, or a word search across the kinds - at most the cap in all. */
  async askRecords(anchors: { kind: AiRecordKind; id: string }[] | undefined, q: string | undefined, capOverride?: number): Promise<{ records: AiRecordView[]; max_records: number }> {
    // ISO-DEEP-E-PROB-11: one effective cap (the smaller of reader and ask caps), computed once by the caller.
    const readerCap = await this.maxRecords();
    const cap = capOverride && capOverride > 0 ? Math.min(readerCap, capOverride) : readerCap;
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
    const words = (q ?? "").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3).slice(0, 5);
    if (words.length) {
      const share = Math.max(1, Math.floor(cap / AI_RECORD_KINDS.length));
      const seen = new Set<string>();
      for (const kind of AI_RECORD_KINDS) {
        if (records.length >= cap) break;
        if (!(await this.canRead(kind))) continue;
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
    await this.gate(kind);
    const cap = await this.maxRecords();
    const pat = q && q.trim() ? `%${q.trim().replace(/[%_\\]/g, (c) => "\\" + c)}%` : null;
    const total = isOmKind(kind) ? await this.countOmRecords(kind, pat)
      : kind === "register-record" ? await this.countRegisterRecords(pat)
      : kind === "task" ? await this.countTasks(pat)
      : kind === "document" ? await this.countDocuments(pat)
      : kind === "company" ? await this.countCompanies(pat)
      : await this.countWarehouseItems(pat);
    const platform = await this.platformSettings();
    const filters = { kind, q: q ?? null };
    return {
      kind, total, max_records: cap,
      citation: buildCitation({ metric: "ai.record_count", value: total, filters, record_count: total, drilldown: "/ai/records/aggregate" }),
      query_plan: buildQueryPlan(platform, { intent: `count ${kind}`, metric: "ai.record_count", entities: [kind], filters, limit: cap, estimated_rows: total }),
    };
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
      JOIN register_definitions d ON d.register_key = r.register_key
      LEFT JOIN sites s ON s.id = r.site_id
      LEFT JOIN regions rg ON rg.id = r.region_id
      WHERE r.id = ${id}::uuid
        AND app_region_read(r.is_global, r.region_id)
        AND public.app_has_permission(public.app_actor(), d.module_key, 'view'::"PermissionAction")`);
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
      WHERE t.id = ${id}::uuid
        AND public.app_has_permission(public.app_actor(), 'sites', 'view'::"PermissionAction")`);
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
      WHERE f.id = ${id}::uuid AND f.is_current AND f.withdrawn_at IS NULL
        AND public.app_has_permission(public.app_actor(), 'library', 'view'::"PermissionAction")`);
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
      WHERE p.id = ${id}::uuid
        AND public.app_has_permission(public.app_actor(), 'contractors', 'view'::"PermissionAction")`);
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
      WHERE i.id = ${id}::uuid
        AND public.app_has_permission(public.app_actor(), 'warehouse', 'view'::"PermissionAction")`);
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
      JOIN register_definitions d ON d.register_key = r.register_key
      WHERE app_region_read(r.is_global, r.region_id)
        AND public.app_has_permission(public.app_actor(), d.module_key, 'view'::"PermissionAction")
        AND (${pat}::text IS NULL OR r.register_key ILIKE ${pat} OR coalesce(r.record_type, '') ILIKE ${pat})
      ORDER BY r.register_key, r.id
      LIMIT ${take} OFFSET ${skip}`);
    return { items, total: await this.countRegisterRecords(pat) };
  }

  private async countRegisterRecords(pat: string | null): Promise<number> {
    const rows = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`
      SELECT count(*) AS n FROM register_records r
      JOIN register_definitions d ON d.register_key = r.register_key
      WHERE app_region_read(r.is_global, r.region_id)
        AND public.app_has_permission(public.app_actor(), d.module_key, 'view'::"PermissionAction")
        AND (${pat}::text IS NULL OR r.register_key ILIKE ${pat} OR coalesce(r.record_type, '') ILIKE ${pat})`);
    return Number(rows[0]?.n ?? 0);
  }

  private async listTasks(pat: string | null, take: number, skip: number): Promise<{ items: { id: string; display: string }[]; total: number }> {
    const items = await this.db.tx.$queryRaw<{ id: string; display: string }[]>(Prisma.sql`
      SELECT t.id::text AS id, (d.name_en || ' (' || s.site_code || ')') AS display
      FROM task_instances t
      JOIN task_definitions d ON d.id = t.task_def_id
      JOIN sites s ON s.id = t.site_id
      WHERE public.app_has_permission(public.app_actor(), 'sites', 'view'::"PermissionAction")
        AND (${pat}::text IS NULL OR d.name_en ILIKE ${pat} OR d.name_ar ILIKE ${pat} OR s.site_code ILIKE ${pat})
      ORDER BY d.name_en, t.id
      LIMIT ${take} OFFSET ${skip}`);
    return { items, total: await this.countTasks(pat) };
  }

  private async countTasks(pat: string | null): Promise<number> {
    const rows = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`
      SELECT count(*) AS n FROM task_instances t
      JOIN task_definitions d ON d.id = t.task_def_id
      JOIN sites s ON s.id = t.site_id
      WHERE public.app_has_permission(public.app_actor(), 'sites', 'view'::"PermissionAction")
        AND (${pat}::text IS NULL OR d.name_en ILIKE ${pat} OR d.name_ar ILIKE ${pat} OR s.site_code ILIKE ${pat})`);
    return Number(rows[0]?.n ?? 0);
  }

  private async listDocuments(pat: string | null, take: number, skip: number): Promise<{ items: { id: string; display: string }[]; total: number }> {
    const items = await this.db.tx.$queryRaw<{ id: string; display: string }[]>(Prisma.sql`
      SELECT f.id::text AS id, f.original_name AS display
      FROM document_files f
      JOIN document_slots sl ON sl.id = f.slot_id
      JOIN document_types dt ON dt.id = sl.doc_type_id
      WHERE f.is_current AND f.withdrawn_at IS NULL
        AND public.app_has_permission(public.app_actor(), 'library', 'view'::"PermissionAction")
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
        AND public.app_has_permission(public.app_actor(), 'library', 'view'::"PermissionAction")
        AND (${pat}::text IS NULL OR f.original_name ILIKE ${pat} OR dt.name_en ILIKE ${pat} OR dt.code ILIKE ${pat})`);
    return Number(rows[0]?.n ?? 0);
  }

  private async listCompanies(pat: string | null, take: number, skip: number): Promise<{ items: { id: string; display: string }[]; total: number }> {
    const items = await this.db.tx.$queryRaw<{ id: string; display: string }[]>(Prisma.sql`
      SELECT p.id::text AS id, p.name AS display
      FROM external_parties p
      WHERE public.app_has_permission(public.app_actor(), 'contractors', 'view'::"PermissionAction")
        AND (${pat}::text IS NULL OR p.name ILIKE ${pat} OR coalesce(p.contract_ref, '') ILIKE ${pat})
      ORDER BY p.name, p.id
      LIMIT ${take} OFFSET ${skip}`);
    return { items, total: await this.countCompanies(pat) };
  }

  private async countCompanies(pat: string | null): Promise<number> {
    const rows = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`
      SELECT count(*) AS n FROM external_parties p
      WHERE public.app_has_permission(public.app_actor(), 'contractors', 'view'::"PermissionAction")
        AND (${pat}::text IS NULL OR p.name ILIKE ${pat} OR coalesce(p.contract_ref, '') ILIKE ${pat})`);
    return Number(rows[0]?.n ?? 0);
  }

  private async listWarehouseItems(pat: string | null, take: number, skip: number): Promise<{ items: { id: string; display: string }[]; total: number }> {
    const items = await this.db.tx.$queryRaw<{ id: string; display: string }[]>(Prisma.sql`
      SELECT i.id::text AS id, (i.item_code || ' ' || i.name) AS display
      FROM warehouse_items i
      WHERE public.app_has_permission(public.app_actor(), 'warehouse', 'view'::"PermissionAction")
        AND (${pat}::text IS NULL OR i.item_code ILIKE ${pat} OR i.name ILIKE ${pat})
      ORDER BY i.item_code, i.id
      LIMIT ${take} OFFSET ${skip}`);
    return { items, total: await this.countWarehouseItems(pat) };
  }

  private async countWarehouseItems(pat: string | null): Promise<number> {
    const rows = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`
      SELECT count(*) AS n FROM warehouse_items i
      WHERE public.app_has_permission(public.app_actor(), 'warehouse', 'view'::"PermissionAction")
        AND (${pat}::text IS NULL OR i.item_code ILIKE ${pat} OR i.name ILIKE ${pat})`);
    return Number(rows[0]?.n ?? 0);
  }

  /**
   * Item 38: one O&M record through the 999697 door. The door returns
   * {id, display, fields} or null (hidden, missing, or the O&M table not
   * merged yet); masked codes are omitted here, never placeholdered.
   */
  private async readOmRecord(kind: AiOmRecordKind, id: string, masked: Set<string>): Promise<AiRecordView | null> {
    const rows = await this.db.tx.$queryRaw<{ r: { id: string; display: string; fields: Record<string, unknown> } | null }[]>(
      Prisma.sql`SELECT public.ai_om_record(${kind}::text, ${id}::uuid) AS r`);
    const r = rows[0]?.r;
    if (!r) return null;
    const fields = Object.entries(r.fields ?? {})
      .filter(([code]) => !masked.has(code))
      .map(([code, value]) => ({
        code,
        value: (value === null || ["string", "number", "boolean"].includes(typeof value)
          ? value
          : JSON.stringify(value)) as AiRecordField["value"],
      }));
    return { kind, id: r.id, display: r.display, fields };
  }

  private async listOmRecords(kind: AiOmRecordKind, pat: string | null, take: number, skip: number): Promise<{ items: { id: string; display: string }[]; total: number }> {
    const rows = await this.db.tx.$queryRaw<{ r: { items: { id: string; display: string }[]; total: number } | null }[]>(
      Prisma.sql`SELECT public.ai_om_list(${kind}::text, ${pat}::text, ${take}::int, ${skip}::int) AS r`);
    const r = rows[0]?.r;
    return { items: r?.items ?? [], total: Number(r?.total ?? 0) };
  }

  private async countOmRecords(kind: AiOmRecordKind, pat: string | null): Promise<number> {
    const rows = await this.db.tx.$queryRaw<{ r: number | null }[]>(
      Prisma.sql`SELECT public.ai_om_count(${kind}::text, ${pat}::text) AS r`);
    return Number(rows[0]?.r ?? 0);
  }
}
