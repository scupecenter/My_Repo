/** #3336 ERP/EDI complete entities: one generic, settings-driven entity engine beside the legacy
 * item mirror. Every entity is activation-only (disabled until an admin enables it in
 * Settings > External integrations), every path/format/field name is admin-mappable from the
 * screen (custom field mapping, including arbitrary custom fields), and the same mapping reads
 * and writes JSON, CSV, XML, EDIFACT and X12. Pure functions, no I/O, no secret ever carried. */
import { erpFieldPath, erpProviderFromConfig, type ErpProvider } from "../common/erp-providers";
import { erpLocalApplyFromConfig, type ErpLocalApplyConfig } from "./erp-sync.framework";

export const ERP_ENTITIES = [
  "items", "vendors", "customers", "purchase_requisitions", "purchase_orders", "goods_receipts",
  "invoices", "payments", "contracts", "assets", "warehouses", "cost_centers",
] as const;
export type ErpEntity = (typeof ERP_ENTITIES)[number];
export type ErpEdiFormat = "json" | "csv" | "xml" | "edifact" | "x12";

export const ERP_ENTITY_FIELDS = [
  "external_id", "name", "status", "amount", "currency", "quantity", "unit", "reference",
  "document_date", "due_date", "erp_updated_at", "company_code",
] as const;
export type ErpEntityField = (typeof ERP_ENTITY_FIELDS)[number];

export interface ErpEntityRecord {
  entity: ErpEntity;
  external_id: string;
  name: string;
  status: string | null;
  amount: number | null;
  currency: string | null;
  quantity: number | null;
  unit: string | null;
  reference: string | null;
  document_date: string | null;
  due_date: string | null;
  erp_updated_at: string;
  company_code: string | null;
  custom_fields: Record<string, string | number | boolean | null>;
}

export interface ErpEntityConfig {
  entity: ErpEntity;
  enabled: boolean;
  read_path: string;
  push_path: string;
  format: ErpEdiFormat;
  records_path: string | null;
  record_segment: string | null;
  field_map: Partial<Record<ErpEntityField, string>>;
  custom_fields: Record<string, string>;
  /** Inbound to the local entity (register): off by default, admin-mapped. */
  local: ErpLocalApplyConfig;
}

const SLUG: Record<ErpEntity, string> = {
  items: "items", vendors: "vendors", customers: "customers",
  purchase_requisitions: "purchase-requisitions", purchase_orders: "purchase-orders",
  goods_receipts: "goods-receipts", invoices: "invoices", payments: "payments",
  contracts: "contracts", assets: "assets", warehouses: "warehouses", cost_centers: "cost-centers",
};
const COMPANY_FIELD: Record<ErpProvider, string> = {
  sap: "CompanyCode", oracle: "BusinessUnitId", dynamics: "dataAreaId", odoo: "company_id",
  netsuite: "subsidiary", quickbooks: "RealmId", xero: "OrganisationID", generic: "company_code",
};
const ENVELOPE: Record<ErpProvider, string | null> = {
  sap: "value", oracle: "items", dynamics: "value", odoo: "result",
  netsuite: "items", quickbooks: "QueryResponse", xero: "Items", generic: null,
};
/** Provider-native id/name fields where they are stable and well known; the admin mapping always wins. */
const NATIVE: Partial<Record<ErpProvider, Partial<Record<ErpEntity, [string, string]>>>> = {
  sap: {
    items: ["Product", "ProductDescription"], vendors: ["Supplier", "SupplierName"],
    customers: ["Customer", "CustomerName"], purchase_orders: ["PurchaseOrder", "PurchaseOrderType"],
    invoices: ["SupplierInvoice", "DocumentHeaderText"], assets: ["FixedAsset", "FixedAssetDescription"],
    cost_centers: ["CostCenter", "CostCenterName"],
  },
  oracle: {
    items: ["ItemNumber", "ItemDescription"], vendors: ["SupplierNumber", "Supplier"],
    purchase_orders: ["OrderNumber", "Description"], invoices: ["InvoiceNumber", "Description"],
  },
  dynamics: {
    items: ["ItemNumber", "ProductName"], vendors: ["VendorAccountNumber", "VendorOrganizationName"],
    customers: ["CustomerAccount", "OrganizationName"], purchase_orders: ["PurchaseOrderNumber", "PurchaseOrderName"],
    invoices: ["InvoiceNumber", "InvoiceDescription"],
  },
  odoo: {
    items: ["default_code", "name"], vendors: ["ref", "name"], customers: ["ref", "name"],
    purchase_orders: ["name", "partner_ref"], invoices: ["name", "partner_id"],
  },
  netsuite: {
    items: ["itemId", "displayName"], vendors: ["entityId", "companyName"],
    customers: ["entityId", "companyName"], purchase_orders: ["tranId", "memo"],
    invoices: ["tranId", "memo"], payments: ["tranId", "memo"], assets: ["assetId", "assetName"],
  },
  quickbooks: {
    items: ["Sku", "Name"], vendors: ["Id", "DisplayName"], customers: ["Id", "DisplayName"],
    purchase_orders: ["DocNumber", "PrivateNote"], invoices: ["DocNumber", "PrivateNote"],
    payments: ["Id", "PrivateNote"], cost_centers: ["Id", "Name"],
  },
  xero: {
    items: ["Code", "Name"], vendors: ["ContactID", "Name"], customers: ["ContactID", "Name"],
    purchase_orders: ["PurchaseOrderNumber", "Reference"], invoices: ["InvoiceNumber", "Reference"],
    payments: ["PaymentID", "Reference"], assets: ["AssetNumber", "AssetName"],
  },
};
/** X12 transaction set + functional group per entity: an invoice is 810/IN,
 *  never the purchase-order 850/PO; payments 820/RA, receiving 861/RC. */
const X12_TRANSACTION: Record<ErpEntity, { set: string; group: string }> = {
  items: { set: "832", group: "SC" }, vendors: { set: "816", group: "OR" },
  customers: { set: "816", group: "OR" }, purchase_requisitions: { set: "840", group: "RQ" },
  purchase_orders: { set: "850", group: "PO" }, goods_receipts: { set: "861", group: "RC" },
  invoices: { set: "810", group: "IN" }, payments: { set: "820", group: "RA" },
  contracts: { set: "855", group: "PR" }, assets: { set: "832", group: "SC" },
  warehouses: { set: "816", group: "OR" }, cost_centers: { set: "816", group: "OR" },
};
/** EDIFACT message type per entity (INVOIC for invoices, ORDERS for POs). */
const EDIFACT_MESSAGE: Record<ErpEntity, string> = {
  items: "PRICAT", vendors: "PARTIN", customers: "PARTIN",
  purchase_requisitions: "REQOTE", purchase_orders: "ORDERS", goods_receipts: "RECADV",
  invoices: "INVOIC", payments: "PAYORD", contracts: "ORDRSP", assets: "PRICAT",
  warehouses: "PARTIN", cost_centers: "PARTIN",
};
const RECORD_SEGMENT: Record<ErpEntity, { edifact: string; x12: string }> = {
  items: { edifact: "LIN", x12: "PO1" }, vendors: { edifact: "NAD", x12: "N1" },
  customers: { edifact: "NAD", x12: "N1" }, purchase_requisitions: { edifact: "BGM", x12: "BEG" },
  purchase_orders: { edifact: "BGM", x12: "BEG" }, goods_receipts: { edifact: "BGM", x12: "BSN" },
  invoices: { edifact: "BGM", x12: "BIG" }, payments: { edifact: "BGM", x12: "BPR" },
  contracts: { edifact: "BGM", x12: "BEG" }, assets: { edifact: "LIN", x12: "PO1" },
  warehouses: { edifact: "NAD", x12: "N1" }, cost_centers: { edifact: "NAD", x12: "N1" },
};

function preset(provider: ErpProvider, entity: ErpEntity): ErpEntityConfig {
  const native = NATIVE[provider]?.[entity];
  const base = provider === "generic" ? `/api/v1/${SLUG[entity]}` : `/${provider}/${SLUG[entity]}`;
  return {
    entity, enabled: false, read_path: base, push_path: `${base}/sync`, format: "json",
    records_path: ENVELOPE[provider], record_segment: null,
    field_map: {
      external_id: native?.[0] ?? "external_id", name: native?.[1] ?? "name",
      status: "status", amount: "amount", currency: "currency", quantity: "quantity", unit: "unit",
      reference: "reference", document_date: "document_date", due_date: "due_date",
      erp_updated_at: "updated_at", company_code: COMPANY_FIELD[provider],
    },
    custom_fields: {},
    local: erpLocalApplyFromConfig(null),
  };
}

/** The complete catalogue for one provider: every entity, preset paths and field names, all off. */
export function erpEntityCatalogue(provider: ErpProvider): ErpEntityConfig[] {
  return ERP_ENTITIES.map((e) => preset(provider, e));
}

const SAFE_PATH = /^\/[A-Za-z0-9/_-]{0,200}$/;
const CUSTOM_KEY = /^[a-z][a-z0-9_]{0,40}$/;
const SEGMENT_REF = /^[A-Z][A-Z0-9]{1,5}\.\d{1,2}(\.\d{1,2})?$/;

function mappedPath(v: unknown): string | null {
  if (typeof v === "string" && SEGMENT_REF.test(v.trim())) return v.trim();
  return erpFieldPath(v);
}
function cleanCustom(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof v !== "object" || v === null || Array.isArray(v)) return out;
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (Object.keys(out).length >= 40) break;
    if (!CUSTOM_KEY.test(k)) continue;
    const p = mappedPath(val);
    if (p) out[k] = p;
  }
  return out;
}

/**
 * The effective per-entity configuration: provider preset, overridden by the admin's saved
 * `erp_entity_mappings` (array, or the JSON text the Settings screen stores). Unknown entities,
 * duplicate rows, unsafe paths, unknown formats and prototype-walking field paths are dropped,
 * never honoured. Entities stay disabled unless the admin enabled them (or listed them in
 * `erp_entities_enabled`); the legacy item mirror is unaffected.
 */
export function erpEntityConfigsFromConfig(config: Record<string, unknown>): ErpEntityConfig[] {
  const provider = erpProviderFromConfig(config);
  const byEntity = new Map<ErpEntity, ErpEntityConfig>(erpEntityCatalogue(provider).map((c) => [c.entity, c]));
  let raw: unknown = config.erp_entity_mappings;
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { raw = null; }
  }
  const seen = new Set<string>();
  if (Array.isArray(raw)) {
    for (const row of raw.slice(0, 50)) {
      if (typeof row !== "object" || row === null || Array.isArray(row)) continue;
      const r = row as Record<string, unknown>;
      const entity = r.entity as ErpEntity;
      if (!ERP_ENTITIES.includes(entity) || seen.has(entity)) continue;
      seen.add(entity);
      const cfg = byEntity.get(entity)!;
      if (typeof r.enabled === "boolean") cfg.enabled = r.enabled;
      if (typeof r.read_path === "string" && SAFE_PATH.test(r.read_path.trim())) cfg.read_path = r.read_path.trim();
      if (typeof r.push_path === "string" && SAFE_PATH.test(r.push_path.trim())) cfg.push_path = r.push_path.trim();
      if (r.format === "json" || r.format === "csv" || r.format === "xml" || r.format === "edifact" || r.format === "x12") cfg.format = r.format;
      const rp = erpFieldPath(r.records_path);
      if (rp) cfg.records_path = rp;
      if (typeof r.record_segment === "string" && /^[A-Z][A-Z0-9]{1,5}$/.test(r.record_segment.trim())) cfg.record_segment = r.record_segment.trim();
      if (typeof r.field_map === "object" && r.field_map !== null && !Array.isArray(r.field_map)) {
        for (const f of ERP_ENTITY_FIELDS) {
          const p = mappedPath((r.field_map as Record<string, unknown>)[f]);
          if (p) cfg.field_map[f] = p;
        }
      }
      cfg.custom_fields = cleanCustom(r.custom_fields);
      cfg.local = erpLocalApplyFromConfig(r);
    }
  }
  if (Array.isArray(config.erp_entities_enabled)) {
    for (const e of config.erp_entities_enabled) {
      const cfg = byEntity.get(e as ErpEntity);
      if (cfg) cfg.enabled = true;
    }
  }
  return ERP_ENTITIES.map((e) => byEntity.get(e)!);
}

export function erpEntityUrl(baseUrl: string, cfg: ErpEntityConfig, maxRecords: number, limitParam: unknown,
  offsetParam?: string | null, offset = 0): string | null {
  let u: URL;
  try { u = new URL(baseUrl); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  const param = typeof limitParam === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(limitParam.trim()) ? limitParam.trim() : "limit";
  const path = SAFE_PATH.test(cfg.read_path) ? cfg.read_path : `/api/v1/${SLUG[cfg.entity]}`;
  const page = offsetParam && offset > 0 ? `&${offsetParam}=${offset}` : "";
  return `https://${u.host}${u.pathname.replace(/\/+$/, "")}${path}?${param}=${maxRecords}${page}`;
}

/** A foreign-company record refuses the whole read before anything is applied. */
export function erpEntityCompanyMismatch(records: ErpEntityRecord[], companyCode: string | null): boolean {
  if (!companyCode) return false;
  return records.some((r) => r.company_code !== null && r.company_code.trim() !== "" && r.company_code.trim() !== companyCode);
}

export function classifyErpEntityPreview(
  records: ErpEntityRecord[],
  existing: { entity: string; external_id: string; name: string; status?: string | null; amount?: number | string | null }[],
): { previewed: number; duplicates: number; conflicts: number; records: { entity: string; external_id: string; status: string }[] } {
  const stored = new Map(existing.map((e) => [`${e.entity}:${e.external_id}`, e]));
  const seen = new Set<string>();
  const out: { entity: string; external_id: string; status: string }[] = [];
  let previewed = 0, duplicates = 0, conflicts = 0;
  for (const r of records) {
    const key = `${r.entity}:${r.external_id}`;
    if (seen.has(key)) { duplicates += 1; out.push({ entity: r.entity, external_id: r.external_id, status: "duplicate" }); continue; }
    seen.add(key);
    const prior = stored.get(key);
    if (!prior) { previewed += 1; out.push({ entity: r.entity, external_id: r.external_id, status: "new" }); }
    else if (prior.name === r.name && (prior.status ?? null) === r.status &&
      (prior.amount === null || prior.amount === undefined ? null : Number(prior.amount)) === r.amount) {
      duplicates += 1; out.push({ entity: r.entity, external_id: r.external_id, status: "duplicate" });
    } else { conflicts += 1; out.push({ entity: r.entity, external_id: r.external_id, status: "conflict" }); }
  }
  return { previewed, duplicates, conflicts, records: out };
}

// ------------------------------------------------------------------ value coercion
function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const seg of path.split(".")) {
    if (typeof cur !== "object" || cur === null) return undefined;
    if (seg === "__proto__" || seg === "constructor" || seg === "prototype") return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}
function asText(v: unknown): string | null {
  if (typeof v === "string") return v.trim() === "" ? null : v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "boolean") return String(v);
  return null;
}
function asNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.trim().replace(/,/g, ""));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}
function asDate(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) {
    const d = new Date(v < 1e12 ? v * 1000 : v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof v !== "string" || v.trim() === "") return null;
  const s = v.trim();
  const compact = /^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?$/.exec(s);
  if (compact) {
    const d = new Date(Date.UTC(+compact[1]!, +compact[2]! - 1, +compact[3]!, +(compact[4] ?? 0), +(compact[5] ?? 0)));
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
function scalar(v: unknown): string | number | boolean | null {
  if (typeof v === "string") return v.slice(0, 500);
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "boolean" || v === null) return v;
  return null;
}

type RawRow = Record<string, unknown>;
function toRecord(entity: ErpEntity, row: RawRow, cfg: ErpEntityConfig): ErpEntityRecord | null {
  const pick = (f: ErpEntityField): unknown => {
    const p = cfg.field_map[f];
    return p ? getPath(row, p) : undefined;
  };
  const externalId = asText(pick("external_id"));
  if (!externalId) return null;
  const documentDate = asDate(pick("document_date"));
  const custom: ErpEntityRecord["custom_fields"] = {};
  for (const [k, p] of Object.entries(cfg.custom_fields)) custom[k] = scalar(getPath(row, p));
  return {
    entity, external_id: externalId.slice(0, 120),
    name: (asText(pick("name")) ?? externalId).slice(0, 500),
    status: asText(pick("status"))?.slice(0, 80) ?? null,
    amount: asNumber(pick("amount")),
    currency: asText(pick("currency"))?.slice(0, 12) ?? null,
    quantity: asNumber(pick("quantity")),
    unit: asText(pick("unit"))?.slice(0, 40) ?? null,
    reference: asText(pick("reference"))?.slice(0, 200) ?? null,
    document_date: documentDate,
    due_date: asDate(pick("due_date")),
    erp_updated_at: asDate(pick("erp_updated_at")) ?? documentDate ?? "1970-01-01T00:00:00.000Z",
    company_code: asText(pick("company_code"))?.slice(0, 60) ?? null,
    custom_fields: custom,
  };
}
function rowsFromPayload(payload: unknown, cfg: ErpEntityConfig): RawRow[] {
  const list = cfg.records_path ? getPath(payload, cfg.records_path)
    : Array.isArray(payload) ? payload
    : typeof payload === "object" && payload !== null && Array.isArray((payload as { items?: unknown }).items)
      ? (payload as { items: unknown[] }).items : null;
  const arr = Array.isArray(list) ? list : list && typeof list === "object" ? [list] : [];
  return arr.filter((x): x is RawRow => typeof x === "object" && x !== null && !Array.isArray(x));
}

/** One JSON page of one entity to mirror records, through the admin's custom mapping. */
export function parseErpEntityRecords(entity: ErpEntity, payload: unknown, cfg: ErpEntityConfig): ErpEntityRecord[] {
  return rowsFromPayload(payload, cfg)
    .map((r) => toRecord(entity, r, cfg))
    .filter((r): r is ErpEntityRecord => r !== null);
}

// ------------------------------------------------------------------ EDI formats
function parseCsv(body: string): RawRow[] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!;
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && body[i + 1] === "\n") i += 1;
      row.push(cell); cell = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  if (rows.length < 2) return [];
  const headers = rows[0]!.map((h) => h.trim());
  return rows.slice(1).map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ""])));
}

function parseXml(body: string): unknown {
  if (/<!DOCTYPE|<!ENTITY/i.test(body)) return null; // no DTD, no entities: XXE-safe by refusal
  const root: RawRow = {};
  const stack: { name: string; node: RawRow; text: string }[] = [{ name: "", node: root, text: "" }];
  const token = /<(\/?)([A-Za-z_][\w.-]*)((?:\s+[A-Za-z_][\w.-]*\s*=\s*"[^"]*")*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = token.exec(body)) !== null) {
    if (m[5] !== undefined) { stack[stack.length - 1]!.text += m[5]; continue; }
    const [, closing, name, attrs, selfClose] = m as unknown as [string, string, string, string, string];
    if (closing) {
      const done = stack.pop();
      if (!done || done.name !== name || stack.length === 0) return null;
      const parent = stack[stack.length - 1]!.node;
      const value: unknown = Object.keys(done.node).length === 0 ? done.text.trim() : done.node;
      const prior = parent[name];
      parent[name] = prior === undefined ? value : Array.isArray(prior) ? [...prior, value] : [prior, value];
    } else {
      const node: RawRow = {};
      for (const a of attrs.matchAll(/([A-Za-z_][\w.-]*)\s*=\s*"([^"]*)"/g)) node[`@${a[1]}`] = a[2];
      if (selfClose) {
        const parent = stack[stack.length - 1]!.node;
        const prior = parent[name];
        parent[name] = prior === undefined ? node : Array.isArray(prior) ? [...prior, node] : [prior, node];
      } else stack.push({ name, node, text: "" });
    }
  }
  return stack.length === 1 ? root : null;
}

interface Segment { tag: string; elements: string[] }
function parseSegments(body: string, format: "edifact" | "x12"): Segment[] {
  const segSep = format === "edifact" ? "'" : "~";
  const elSep = format === "edifact" ? "+" : "*";
  const out: Segment[] = [];
  for (const raw of body.split(segSep)) {
    const s = raw.replace(/[\r\n]+/g, "").trim();
    if (!s) continue;
    const parts = format === "edifact"
      ? s.split(/(?<!\?)\+/).map((p) => p.replace(/\?([+:'?])/g, "$1"))
      : s.split(elSep);
    out.push({ tag: parts[0]!.trim(), elements: parts.slice(1) });
  }
  return out;
}
function segmentRows(body: string, cfg: ErpEntityConfig): RawRow[] {
  const format = cfg.format as "edifact" | "x12";
  const start = cfg.record_segment ?? RECORD_SEGMENT[cfg.entity][format];
  const groups: Segment[][] = [];
  let current: Segment[] | null = null;
  for (const seg of parseSegments(body, format)) {
    if (["UNB", "UNH", "UNT", "UNZ", "ISA", "GS", "ST", "SE", "GE", "IEA"].includes(seg.tag)) continue;
    if (seg.tag === start) { current = [seg]; groups.push(current); }
    else if (current) current.push(seg);
  }
  const resolve = (group: Segment[], ref: string): unknown => {
    const [tag, idx, comp] = ref.split(".");
    const seg = group.find((s) => s.tag === tag);
    if (!seg) return undefined;
    const el = seg.elements[Number(idx) - 1];
    if (el === undefined) return undefined;
    return comp ? el.split(format === "edifact" ? ":" : "^")[Number(comp) - 1] : el;
  };
  return groups.map((group) => {
    const row: RawRow = {};
    const put = (path: string, value: unknown): void => {
      const segs = path.split(".");
      let cur: RawRow = row;
      for (const seg of segs.slice(0, -1)) {
        if (typeof cur[seg] !== "object" || cur[seg] === null) cur[seg] = {};
        cur = cur[seg] as RawRow;
      }
      cur[segs[segs.length - 1]!] = value;
    };
    for (const p of [...Object.values(cfg.field_map), ...Object.values(cfg.custom_fields)]) {
      if (p && SEGMENT_REF.test(p)) put(p, resolve(group, p));
    }
    return row;
  });
}

/** One EDI body (any configured format) to mirror records, through the same custom mapping. */
export function parseErpEdi(entity: ErpEntity, body: string, cfg: ErpEntityConfig): ErpEntityRecord[] {
  if (typeof body !== "string" || body.length > 8 * 1024 * 1024) return [];
  let rows: RawRow[];
  if (cfg.format === "json") {
    try { rows = rowsFromPayload(JSON.parse(body) as unknown, cfg); } catch { return []; }
  } else if (cfg.format === "csv") {
    const flat = parseCsv(body);
    rows = flat.map((r) => {
      const row: RawRow = {};
      for (const p of [...Object.values(cfg.field_map), ...Object.values(cfg.custom_fields)]) {
        if (!p) continue;
        const segs = p.split(".");
        let cur: RawRow = row;
        for (const seg of segs.slice(0, -1)) {
          if (typeof cur[seg] !== "object" || cur[seg] === null) cur[seg] = {};
          cur = cur[seg] as RawRow;
        }
        cur[segs[segs.length - 1]!] = r[p] ?? getPath(r, p);
      }
      return row;
    });
  } else if (cfg.format === "xml") {
    const doc = parseXml(body);
    if (doc === null) return [];
    rows = rowsFromPayload(doc, cfg);
  } else {
    rows = segmentRows(body, cfg);
  }
  return rows.map((r) => toRecord(entity, r, cfg)).filter((r): r is ErpEntityRecord => r !== null);
}

// ------------------------------------------------------------------ EDI generation
function setPath(obj: RawRow, path: string, value: unknown): void {
  const segs = path.split(".");
  let cur: RawRow = obj;
  for (const seg of segs.slice(0, -1)) {
    if (typeof cur[seg] !== "object" || cur[seg] === null) cur[seg] = {};
    cur = cur[seg] as RawRow;
  }
  cur[segs[segs.length - 1]!] = value;
}
function recordValues(r: ErpEntityRecord, cfg: ErpEntityConfig): [string, unknown][] {
  const out: [string, unknown][] = [];
  for (const f of ERP_ENTITY_FIELDS) {
    const p = cfg.field_map[f];
    if (p) out.push([p, r[f]]);
  }
  for (const [k, p] of Object.entries(cfg.custom_fields)) out.push([p, r.custom_fields[k] ?? null]);
  return out;
}
const xmlEscape = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function toXml(name: string, value: unknown): string {
  if (value === null || value === undefined) return `<${name}></${name}>`;
  if (typeof value !== "object") return `<${name}>${xmlEscape(String(value))}</${name}>`;
  const inner = Object.entries(value as RawRow).map(([k, v]) => toXml(k.replace(/^@/, ""), v)).join("");
  return `<${name}>${inner}</${name}>`;
}
function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // spreadsheet formula injection guard
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function segmentBody(records: ErpEntityRecord[], cfg: ErpEntityConfig, companyCode: string | null): string {
  const format = cfg.format as "edifact" | "x12";
  const elSep = format === "edifact" ? "+" : "*";
  const segSep = format === "edifact" ? "'" : "~";
  const compSep = format === "edifact" ? ":" : "^";
  const start = cfg.record_segment ?? RECORD_SEGMENT[cfg.entity][format];
  const bodySegs: string[] = [];
  for (const r of records) {
    const byTag = new Map<string, Map<number, Map<number, string>>>();
    const ensure = (tag: string): Map<number, Map<number, string>> => {
      if (!byTag.has(tag)) byTag.set(tag, new Map());
      return byTag.get(tag)!;
    };
    ensure(start);
    for (const [p, v] of recordValues(r, cfg)) {
      if (!SEGMENT_REF.test(p) || v === null || v === undefined) continue;
      const [tag, idx, comp] = p.split(".");
      let s = String(v);
      if (/^\d{4}-\d{2}-\d{2}T/.test(s) && (tag === "DTM" || tag === "BEG" || tag === "BIG")) {
        s = s.replace(/[-:T]/g, "").slice(0, 12);
      }
      const els = ensure(tag!);
      const i = Number(idx);
      if (!els.has(i)) els.set(i, new Map());
      els.get(i)!.set(comp ? Number(comp) : 1, format === "edifact" ? s.replace(/([+:'?])/g, "?$1") : s.replace(/[*~^]/g, " "));
    }
    const tags = [...byTag.keys()].sort((a, b) => (a === start ? -1 : b === start ? 1 : a.localeCompare(b)));
    for (const tag of tags) {
      const els = byTag.get(tag)!;
      const max = Math.max(0, ...els.keys());
      const parts: string[] = [];
      for (let i = 1; i <= max; i += 1) {
        const comps = els.get(i);
        if (!comps) { parts.push(""); continue; }
        const cmax = Math.max(...comps.keys());
        parts.push(Array.from({ length: cmax }, (_, j) => comps.get(j + 1) ?? "").join(compSep));
      }
      bodySegs.push([tag, ...parts].join(elSep));
    }
  }
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
  if (format === "edifact") {
    const inner = [`UNH+1+${EDIFACT_MESSAGE[cfg.entity]}:D:96A:UN`, ...bodySegs];
    return [`UNB+UNOC:3+SYS+${companyCode ?? "ERP"}+${stamp.slice(2, 8)}:${stamp.slice(8, 12)}+1`,
      ...inner, `UNT+${inner.length + 1}+1`, "UNZ+1+1"].join(segSep) + segSep;
  }
  const txn = X12_TRANSACTION[cfg.entity];
  const inner = [`ST*${txn.set}*0001`, ...bodySegs];
  return [`ISA*00*          *00*          *ZZ*SYS            *ZZ*${(companyCode ?? "ERP").padEnd(15).slice(0, 15)}*${stamp.slice(2, 8)}*${stamp.slice(8, 12)}*U*00401*000000001*0*P*>`,
    `GS*${txn.group}*SYS*${companyCode ?? "ERP"}*${stamp.slice(0, 8)}*${stamp.slice(8, 12)}*1*X*004010`,
    ...inner, `SE*${inner.length + 1}*0001`, "GE*1*1", "IEA*1*000000001"].join(segSep) + segSep;
}

/** The outbound body for one entity in its configured format, field names reversed through the mapping. */
export function serializeErpEdi(
  entity: ErpEntity, records: ErpEntityRecord[], cfg: ErpEntityConfig, companyCode: string | null,
): { body: string; contentType: string } {
  void entity;
  if (cfg.format === "csv") {
    const paths = [...new Set(records.flatMap((r) => recordValues(r, cfg).map(([p]) => p)))];
    const lines = [paths.map(csvCell).join(",")];
    for (const r of records) {
      const values = new Map(recordValues(r, cfg));
      lines.push(paths.map((p) => csvCell(values.get(p))).join(","));
    }
    return { body: lines.join("\n") + "\n", contentType: "text/csv" };
  }
  if (cfg.format === "xml") {
    const parts = (cfg.records_path ?? "records.record").split(".");
    const recordTag = parts[parts.length - 1]!;
    const rootTag = parts.length > 1 ? parts[parts.length - 2]! : "records";
    const inner = records.map((r) => {
      const obj: RawRow = {};
      for (const [p, v] of recordValues(r, cfg)) setPath(obj, p, v);
      return toXml(recordTag, obj);
    }).join("");
    return { body: `<?xml version="1.0" encoding="UTF-8"?><${rootTag}>${inner}</${rootTag}>`, contentType: "application/xml" };
  }
  if (cfg.format === "edifact") return { body: segmentBody(records, cfg, companyCode), contentType: "application/edifact" };
  if (cfg.format === "x12") return { body: segmentBody(records, cfg, companyCode), contentType: "application/edi-x12" };
  const rows = records.map((r) => {
    const obj: RawRow = {};
    for (const [p, v] of recordValues(r, cfg)) setPath(obj, p, v);
    return obj;
  });
  const doc: RawRow = { system: "erp", entity: cfg.entity, company_code: companyCode };
  setPath(doc, cfg.records_path ?? "items", rows);
  return { body: JSON.stringify(doc), contentType: "application/json" };
}
