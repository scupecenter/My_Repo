/** #3336 packages 19/20/21/22/31/47: the central-framework face of the ERP sync.
 * Pure functions, no I/O, no secret ever returned: OAuth2 token request/response
 * shaping, provider-native protocol request shaping (SAP/Oracle/Dynamics OData,
 * Odoo JSON-RPC, NetSuite SuiteTalk REST, QuickBooks query, Xero), the local
 * entity apply configuration, DLQ resend rules, and the Mobile/Report/relations
 * surface descriptors. The service executes these through the pinned-https
 * door and the central integration engine (integration_links/connectors,
 * automation_event_outbox, sync_events dead letters, integration_conflicts). */
import type { ErpProvider } from "../common/erp-providers";
import type { ErpEntity } from "./erp-sync.entities";

// ------------------------------------------------------------ central frame
/** The one central registration of this connector (migration 999503 seeds it). */
export const ERP_FRAMEWORK = {
  connector_kind: "erp",
  link_code: "erp-sync",
  owner_engine: "erp-sync",
  outbox_register_prefix: "erp:",
  capabilities: ["sync", "outbox", "ingest", "recon", "edi", "oauth2", "dlq_resend", "local_apply"],
} as const;

export function erpOutboxRegister(entity: string): string {
  return `${ERP_FRAMEWORK.outbox_register_prefix}${entity}`;
}

// ------------------------------------------------------------------- OAuth2
export type ErpOAuthGrant = "client_credentials" | "refresh_token";
export interface ErpOAuthConfig {
  grant: ErpOAuthGrant;
  tokenUrl: string | null;
  scope: string | null;
  clientId: string | null;
}
export interface ErpOAuthSecret {
  clientId: string | null;
  clientSecret: string | null;
  refreshToken: string | null;
}

const SAFE_SCOPE = /^[A-Za-z0-9][A-Za-z0-9 .:_/-]{0,300}$/;

/** OAuth config from the saved `erp` config; null unless an OAuth auth type is chosen. */
export function erpOAuthFromConfig(config: Record<string, unknown>): ErpOAuthConfig | null {
  const t = config.auth_type;
  if (t !== "oauth2_client_credentials" && t !== "oauth2_refresh_token") return null;
  const url = typeof config.oauth_token_url === "string" ? config.oauth_token_url.trim() : "";
  let tokenUrl: string | null = null;
  try {
    const u = new URL(url);
    if (u.protocol === "https:" && !u.username && !u.password) tokenUrl = u.toString();
  } catch { tokenUrl = null; }
  const scope = typeof config.oauth_scope === "string" && SAFE_SCOPE.test(config.oauth_scope.trim())
    ? config.oauth_scope.trim() : null;
  const clientId = typeof config.oauth_client_id === "string" && config.oauth_client_id.trim() !== ""
    ? config.oauth_client_id.trim().slice(0, 200) : null;
  return { grant: t === "oauth2_refresh_token" ? "refresh_token" : "client_credentials", tokenUrl, scope, clientId };
}

/** The sealed secret for OAuth: JSON {client_id, client_secret, refresh_token}
 * or `client_id:client_secret` (refresh token then rides after a second `:`).
 * Parsed server-side only; never returned by any door. */
export function parseErpOAuthSecret(secret: string | null): ErpOAuthSecret {
  const empty: ErpOAuthSecret = { clientId: null, clientSecret: null, refreshToken: null };
  if (!secret) return empty;
  const s = secret.trim();
  if (s.startsWith("{")) {
    try {
      const j = JSON.parse(s) as Record<string, unknown>;
      const pick = (k: string) => (typeof j[k] === "string" && (j[k] as string).trim() !== "" ? (j[k] as string).trim() : null);
      return { clientId: pick("client_id"), clientSecret: pick("client_secret"), refreshToken: pick("refresh_token") };
    } catch { return empty; }
  }
  const parts = s.split(":");
  if (parts.length < 2) return { clientId: null, clientSecret: s || null, refreshToken: null };
  return {
    clientId: parts[0]!.trim() || null,
    clientSecret: parts.slice(1, parts.length > 2 ? -1 : undefined).join(":").trim() || null,
    refreshToken: parts.length > 2 ? parts[parts.length - 1]!.trim() || null : null,
  };
}

/** The token request: form body + Basic client auth (RFC 6749), scope when saved. */
export function erpOAuthTokenRequest(
  cfg: ErpOAuthConfig, secret: ErpOAuthSecret,
): { url: string; headers: Record<string, string>; body: string } | null {
  if (!cfg.tokenUrl) return null;
  const clientId = cfg.clientId ?? secret.clientId;
  if (!clientId || !secret.clientSecret) return null;
  if (cfg.grant === "refresh_token" && !secret.refreshToken) return null;
  const form = new URLSearchParams({ grant_type: cfg.grant });
  if (cfg.grant === "refresh_token") form.set("refresh_token", secret.refreshToken!);
  if (cfg.scope) form.set("scope", cfg.scope);
  return {
    url: cfg.tokenUrl,
    headers: {
      accept: "application/json",
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${Buffer.from(`${clientId}:${secret.clientSecret}`, "utf8").toString("base64")}`,
    },
    body: form.toString(),
  };
}

export interface ErpOAuthToken { accessToken: string; expiresAtMs: number; refreshToken: string | null }

/** A token endpoint answer to the cached token; null on anything unusable.
 * Expiry is clamped (60s..24h) and shaved by 30s so a call never rides a dead token. */
export function parseErpOAuthToken(payload: unknown, nowMs: number): ErpOAuthToken | null {
  if (typeof payload !== "object" || payload === null) return null;
  const j = payload as Record<string, unknown>;
  const access = typeof j.access_token === "string" && j.access_token.trim() !== "" ? j.access_token.trim() : null;
  if (!access) return null;
  const raw = typeof j.expires_in === "number" ? j.expires_in
    : typeof j.expires_in === "string" ? Number(j.expires_in) : NaN;
  const seconds = Number.isFinite(raw) ? Math.min(86_400, Math.max(60, raw)) : 3600;
  return {
    accessToken: access,
    expiresAtMs: nowMs + Math.max(30, seconds - 30) * 1000,
    refreshToken: typeof j.refresh_token === "string" && j.refresh_token.trim() !== "" ? j.refresh_token.trim() : null,
  };
}

export function erpOAuthTokenUsable(token: ErpOAuthToken | null, nowMs: number): boolean {
  return token !== null && token.expiresAtMs > nowMs;
}

// ------------------------------------------------------- native protocols
export interface ErpNativeProtocol {
  protocol: string;
  /** Extra headers every native call carries (company/tenant filled by the service). */
  headers: Record<string, string>;
  /** How the read body is shaped when the provider is not plain REST. */
  bodyKind: "rest" | "odoo_jsonrpc" | "quickbooks_query" | "netsuite_suiteql";
}
export const ERP_NATIVE_PROTOCOLS: Record<ErpProvider, ErpNativeProtocol> = {
  sap: { protocol: "sap_odata_v4", headers: { accept: "application/json", "odata-version": "4.0" }, bodyKind: "rest" },
  oracle: { protocol: "oracle_fusion_rest", headers: { accept: "application/json", "rest-framework-version": "9" }, bodyKind: "rest" },
  dynamics: { protocol: "dynamics_odata_v4", headers: { accept: "application/json", "odata-maxversion": "4.0", "odata-version": "4.0" }, bodyKind: "rest" },
  odoo: { protocol: "odoo_jsonrpc", headers: { accept: "application/json", "content-type": "application/json" }, bodyKind: "odoo_jsonrpc" },
  netsuite: { protocol: "netsuite_suiteql", headers: { accept: "application/json", prefer: "transient" }, bodyKind: "netsuite_suiteql" },
  quickbooks: { protocol: "quickbooks_query", headers: { accept: "application/json" }, bodyKind: "quickbooks_query" },
  xero: { protocol: "xero_rest", headers: { accept: "application/json" }, bodyKind: "rest" },
  generic: { protocol: "generic_rest_json", headers: { accept: "application/json" }, bodyKind: "rest" },
};

/** Company/tenant headers of the native protocol (SAP client, Xero tenant, NetSuite account). */
export function erpNativeHeaders(provider: ErpProvider, companyCode: string | null): Record<string, string> {
  const out = { ...ERP_NATIVE_PROTOCOLS[provider].headers };
  if (companyCode) {
    if (provider === "sap") out["sap-client"] = companyCode;
    else if (provider === "xero") out["xero-tenant-id"] = companyCode;
    else if (provider === "netsuite") out["netsuite-account"] = companyCode;
  }
  return out;
}

const ODOO_MODEL: Partial<Record<ErpEntity | "items", string>> = {
  items: "product.product", vendors: "res.partner", customers: "res.partner",
  purchase_orders: "purchase.order", purchase_requisitions: "purchase.requisition",
  invoices: "account.move", payments: "account.payment", contracts: "contract.contract",
  assets: "account.asset", warehouses: "stock.warehouse", cost_centers: "account.analytic.account",
  goods_receipts: "stock.picking",
};

/** Odoo JSON-RPC `search_read` body for one entity page (native protocol, not REST). */
export function erpOdooReadBody(
  entity: ErpEntity | "items", fields: string[], limit: number, offset: number,
  domain: [string, string, unknown][] = [],
): string {
  const model = ODOO_MODEL[entity] ?? "res.partner";
  const safeFields = [...new Set(fields.filter((f) => /^[A-Za-z0-9_]+$/.test(f)))].slice(0, 60);
  const safeDomain = domain.filter((d) => /^[A-Za-z0-9_.]+$/.test(d[0]) && ["=", "!=", "in"].includes(d[1]));
  return JSON.stringify({
    jsonrpc: "2.0", method: "call",
    params: { model, method: "search_read", args: [safeDomain], kwargs: { fields: safeFields, limit, offset } },
  });
}

/** QuickBooks native query for one entity page (STARTPOSITION is 1-based). */
export function erpQuickBooksQuery(entity: ErpEntity | "items", limit: number, offset: number): string {
  const table: Partial<Record<ErpEntity | "items", string>> = {
    items: "Item", vendors: "Vendor", customers: "Customer", purchase_orders: "PurchaseOrder",
    invoices: "Invoice", payments: "Payment", contracts: "Attachable", assets: "FixedAsset",
    warehouses: "Department", cost_centers: "Class", goods_receipts: "PurchaseOrder",
    purchase_requisitions: "PurchaseOrder",
  };
  const start = Math.max(1, offset + 1);
  const max = Math.min(1000, Math.max(1, limit));
  return `SELECT * FROM ${table[entity] ?? "Item"} STARTPOSITION ${start} MAXRESULTS ${max}`;
}

// ----------------------------------------------------- local entity apply
export type ErpLocalApplyMode = "off" | "draft" | "conflict";
export interface ErpLocalApplyConfig {
  mode: ErpLocalApplyMode;
  register: string | null;
  recordType: string | null;
  matchField: string;
  siteId: string | null;
  /** local register field -> ERP entity field (external_id/name/status/amount/... or custom:<key>) */
  fieldMap: Record<string, string>;
}
const REGISTER_KEY = /^[a-z][a-z0-9_]{1,60}$/;
const FIELD_KEY = /^[a-z][a-z0-9_]{0,60}$/;

/** The per-entity local apply config the admin saved; anything unsafe stays off.
 * A draft lands in the register's own approval chain; an existing differing
 * record queues central integration conflicts — never a direct approved write. */
export function erpLocalApplyFromConfig(raw: unknown): ErpLocalApplyConfig {
  const off: ErpLocalApplyConfig = { mode: "off", register: null, recordType: null, matchField: "external_id", siteId: null, fieldMap: {} };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return off;
  const r = raw as Record<string, unknown>;
  const mode = r.local_apply === "draft" || r.local_apply === "conflict" ? r.local_apply : "off";
  const register = typeof r.local_register === "string" && REGISTER_KEY.test(r.local_register.trim())
    ? r.local_register.trim() : null;
  if (mode === "off" || !register) return { ...off, register };
  const fieldMap: Record<string, string> = {};
  if (typeof r.local_field_map === "object" && r.local_field_map !== null && !Array.isArray(r.local_field_map)) {
    for (const [k, v] of Object.entries(r.local_field_map as Record<string, unknown>)) {
      if (Object.keys(fieldMap).length >= 40) break;
      if (FIELD_KEY.test(k) && typeof v === "string" && /^[a-z][a-z0-9_]{0,60}(:[a-z][a-z0-9_]{0,40})?$/.test(v.trim())) {
        fieldMap[k] = v.trim();
      }
    }
  }
  return {
    mode, register,
    recordType: typeof r.local_record_type === "string" && REGISTER_KEY.test(r.local_record_type.trim())
      ? r.local_record_type.trim() : null,
    matchField: typeof r.local_match_field === "string" && FIELD_KEY.test(r.local_match_field.trim())
      ? r.local_match_field.trim() : "external_id",
    siteId: typeof r.local_site_id === "string" && /^[0-9a-f-]{36}$/i.test(r.local_site_id.trim())
      ? r.local_site_id.trim() : null,
    fieldMap,
  };
}

// ---------------------------------------------------------------- DLQ resend
/** A dead letter may be resent while it is failed and under the resend cap. */
export const ERP_DLQ_MAX_RESENDS = 10;
export function erpDlqCanResend(status: string, resends: number): boolean {
  return status === "failed" && Number.isFinite(resends) && resends < ERP_DLQ_MAX_RESENDS;
}

// ---------------------------------------------- Mobile / Report / relations
/** The Report Center source this sync publishes (read through the report door,
 * same admin.settings gate; no second report store). */
export const ERP_REPORT_SOURCE = {
  key: "erp_sync_overview", group: "finance", source_kind: "erp_mirror",
  title_en: "ERP sync overview", title_ar: "نظرة عامة على مزامنة ERP",
} as const;

/** Relation descriptors: every ERP entity relates to its local register (when
 * mapped) and to its sync links; the relations door answers the live rows. */
export function erpRelationDescriptors(
  entities: { entity: ErpEntity; local: ErpLocalApplyConfig }[],
): { entity: ErpEntity; local_register: string | null; relation: string; direction: string }[] {
  return entities.map((e) => ({
    entity: e.entity,
    local_register: e.local.register,
    relation: e.local.register ? "erp_record_to_local_record" : "erp_record_mirror_only",
    direction: "inbound",
  }));
}

/** The compact Mobile summary shape (counts only, no record payload, no secret). */
export function erpMobileSummary(input: {
  enabled: boolean; provider: string; items: number;
  entities: { entity: string; count: number }[]; deadLetters: number; outboxPending: number;
}): Record<string, unknown> {
  return {
    kind: "erp", enabled: input.enabled, provider: input.provider,
    items: input.items,
    entities: input.entities.map((e) => ({ entity: e.entity, count: e.count })),
    entity_records: input.entities.reduce((n, e) => n + e.count, 0),
    dead_letters: input.deadLetters, outbox_pending: input.outboxPending,
  };
}

/** Odoo JSON-RPC write body (create/write/unlink, native protocol). */
export function erpOdooWriteBody(
  entity: ErpEntity | "items", op: "create" | "write" | "unlink",
  values: Record<string, unknown>, ids: number[] = [],
): string {
  const model = ODOO_MODEL[entity] ?? "res.partner";
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    if (/^[A-Za-z0-9_]+$/.test(k)) safe[k] = v;
  }
  const args = op === "create" ? [safe] : op === "write" ? [ids, safe] : [ids];
  return JSON.stringify({
    jsonrpc: "2.0", method: "call",
    params: { model, method: op, args, kwargs: {} },
  });
}

/** NetSuite SuiteQL query body for one entity page (native REST record API). */
export function erpNetSuiteSuiteQl(
  entity: ErpEntity | "items", limit: number, offset: number,
): { q: string; limit: number; offset: number } {
  const table: Partial<Record<ErpEntity | "items", string>> = {
    items: "item", vendors: "vendor", customers: "customer",
    purchase_orders: "purchaseOrder", purchase_requisitions: "purchaseRequisition",
    invoices: "invoice", payments: "vendorPayment", contracts: "contract",
    assets: "fixedAsset", warehouses: "location", cost_centers: "department",
    goods_receipts: "itemReceipt",
  };
  const t = table[entity] ?? "item";
  return {
    q: `SELECT * FROM ${t} ORDER BY id`,
    limit: Math.min(1000, Math.max(1, limit)), offset: Math.max(0, offset),
  };
}

/** EDI channel descriptor: format is a first-class channel (EDIFACT and X12
 *  are distinct), with its native content type and segment separators. */
export function erpEdiChannel(format: string): {
  format: string; contentType: string; segmentSeparator: string; elementSeparator: string;
} | null {
  if (format === "edifact") return { format, contentType: "application/edifact", segmentSeparator: "'", elementSeparator: "+" };
  if (format === "x12") return { format, contentType: "application/edi-x12", segmentSeparator: "~", elementSeparator: "*" };
  if (format === "json") return { format, contentType: "application/json", segmentSeparator: "", elementSeparator: "" };
  if (format === "csv") return { format, contentType: "text/csv", segmentSeparator: "\n", elementSeparator: "," };
  if (format === "xml") return { format, contentType: "application/xml", segmentSeparator: "", elementSeparator: "" };
  return null;
}
