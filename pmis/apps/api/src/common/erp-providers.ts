const stripTrailingSlashes = (s: string): string => { let e = s.length; while (e > 0 && s[e - 1] === '/') e -= 1; return s.slice(0, e); };
import { createHash } from "node:crypto";

/** FT-34 (0.15.12316): the ERP REST read and the one shape the mirror stores. Pure functions, no I/O, so the tests need no network.
 * The one central ERP provider catalogue (packages 19/20/21/22/47): SAP/Oracle/Dynamics/Odoo/
 * NetSuite/QuickBooks/Xero/generic presets, auth presentation (incl. OAuth2), pagination
 * offset parameters, the Test Connection fingerprint gate, retry and idempotency helpers. */

export interface ErpItem {
  item_code: string;
  name: string;
  unit: string | null;
  quantity_on_hand: number | null;
  erp_updated_at: string;
}

export type ErpDirection = "two_way" | "inbound" | "outbound";
export type ErpConflictPolicy = "manual" | "external_wins" | "local_wins";
/** How the sealed secret is presented to the ERP. `none` sends no credential (the admin chose it). */
export type ErpAuthType = "bearer" | "api_key" | "basic" | "none" | "oauth2_client_credentials" | "oauth2_refresh_token";
export type ErpReadMethod = "GET" | "POST";

/**
 * The admin-entered field mapping (Settings > External integrations, kind `erp`): the ERP's own
 * response field names (dotted paths for nested objects, e.g. `stock.qty`) for each system field,
 * plus `items_path`, the dotted path of the items array inside the response envelope. A null entry
 * keeps the legacy alias reading (item_code/code, name, unit/uom, quantity_on_hand/quantity,
 * updated_at/modified, bare array or `{ items: [...] }`), so an ERP that already matches the
 * original contract needs no mapping; any other ERP is mapped from the screen, with no code change.
 */
export interface ErpFieldMapping {
  items_path: string | null;
  item_code: string | null;
  name: string | null;
  unit: string | null;
  quantity_on_hand: string | null;
  erp_updated_at: string | null;
}

export interface ErpAuth {
  type: ErpAuthType;
  /** Header name for `api_key` (default `X-Api-Key`); unused by the other types. */
  header: string;
  /** Scheme/prefix before the secret (default `Bearer` for bearer, none for api_key). */
  prefix: string | null;
}

const FIELD_PATH = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){0,7}$/;
const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);
const HEADER_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,64}$/;
const FORBIDDEN_HEADERS = new Set([
  "host", "content-length", "content-type", "connection", "transfer-encoding", "cookie",
  "authorization", "accept", "user-agent", "expect", "te", "trailer", "upgrade",
]);

/** One mapped field name: a plain dotted path of identifier segments, never a prototype walk. */
export function erpFieldPath(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!FIELD_PATH.test(s)) return null;
  return s.split(".").some((seg) => FORBIDDEN_SEGMENTS.has(seg)) ? null : s;
}

/** The mapping the admin saved in the `erp` config; unset or invalid entries stay null (legacy aliases). */
export function erpMappingFromConfig(config: Record<string, unknown>): ErpFieldMapping {
  return {
    items_path: erpFieldPath(config.items_path),
    item_code: erpFieldPath(config.field_item_code),
    name: erpFieldPath(config.field_name),
    unit: erpFieldPath(config.field_unit),
    quantity_on_hand: erpFieldPath(config.field_quantity_on_hand),
    erp_updated_at: erpFieldPath(config.field_erp_updated_at),
  };
}

function erpAuthType(v: unknown): ErpAuthType {
  return v === "api_key" || v === "basic" || v === "none" ||
    v === "oauth2_client_credentials" || v === "oauth2_refresh_token" ? v : "bearer";
}

/** OAuth2 auth types: the sealed secret is the client credential, the service
 * exchanges it for a short-lived access token and presents that as Bearer. */
export function erpIsOAuth(t: ErpAuthType): boolean {
  return t === "oauth2_client_credentials" || t === "oauth2_refresh_token";
}

export function erpReadMethod(v: unknown): ErpReadMethod {
  return v === "POST" ? "POST" : "GET";
}

/** The saved read path, applied: only a plain absolute path is honoured, anything else keeps /api/v1/items. */
export function erpReadPath(v: unknown): string {
  return typeof v === "string" && /^\/[A-Za-z0-9/_-]{0,200}$/.test(v.trim()) ? v.trim() : "/api/v1/items";
}

/** The query parameter that carries the page size on the read (default `limit`). */
export function erpLimitParam(v: unknown): string {
  return typeof v === "string" && /^\$?[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(v.trim()) ? v.trim() : "limit";
}

/** The api-key header name, applied: a plain header token, never a framing or identity header. */
function erpAuthHeaderName(v: unknown): string {
  if (typeof v !== "string") return "X-Api-Key";
  const s = v.trim();
  return HEADER_TOKEN.test(s) && !FORBIDDEN_HEADERS.has(s.toLowerCase()) ? s : "X-Api-Key";
}

/** The saved auth prefix/scheme, applied: short plain text only, so it can never smuggle a header line. */
function erpAuthPrefix(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,29}$/.test(s) ? s : null;
}

/** The auth the admin saved in the `erp` config; unset keeps the original Bearer reading. */
export function erpAuthFromConfig(config: Record<string, unknown>): ErpAuth {
  return {
    type: erpAuthType(config.auth_type),
    header: erpAuthHeaderName(config.auth_header),
    prefix: erpAuthPrefix(config.auth_prefix),
  };
}

/**
 * The credential headers of one ERP call, from the saved auth type and the sealed secret (which is
 * decrypted server-side only and never returned by any door). `basic` reads the secret as
 * `user:password`; `none` sends nothing because the admin chose it.
 */
export function erpAuthHeaders(auth: ErpAuth, secret: string | null): Record<string, string> {
  if (auth.type === "none" || !secret) return {};
  if (auth.type === "basic") return { authorization: `Basic ${Buffer.from(secret, "utf8").toString("base64")}` };
  if (auth.type === "api_key") return { [auth.header.toLowerCase()]: auth.prefix ? `${auth.prefix} ${secret}` : secret };
  // bearer and OAuth2 (secret here is the resolved access token) present the same way.
  return { authorization: `${auth.prefix ?? "Bearer"} ${secret}` };
}

/** The Bearer header of the ERP REST read (the original reading, kept for the legacy callers). */
export function erpAuthHeader(token: string): string {
  return `Bearer ${token}`;
}

function basePath(baseUrl: string): { host: string; path: string } | null {
  let u: URL;
  try {
    u = new URL(baseUrl);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  return { host: u.host, path: stripTrailingSlashes(u.pathname) };
}

/**
 * The items URL of one fetch: the admin-entered base URL plus the saved read path and limit
 * parameter. Only https, never embedded credentials.
 */
export function erpItemsUrl(baseUrl: string, maxItems: number, readPath?: unknown, limitParam?: unknown,
  offsetParam?: string | null, offset = 0): string | null {
  const b = basePath(baseUrl);
  if (!b) return null;
  const page = offsetParam && offset > 0 ? `&${offsetParam}=${offset}` : "";
  return `https://${b.host}${b.path}${erpReadPath(readPath)}?${erpLimitParam(limitParam)}=${maxItems}${page}`;
}

/** The saved direction, applied: an unset or unknown value keeps the original one-way inbound mirror. */
export function erpDirection(v: unknown): ErpDirection {
  return v === "two_way" || v === "outbound" ? v : "inbound";
}

/** The saved conflict policy, applied: an unset or unknown value keeps the original overwrite (external wins). */
export function erpConflictPolicy(v: unknown): ErpConflictPolicy {
  return v === "manual" || v === "local_wins" ? v : "external_wins";
}

/** The saved push path, applied: only a plain absolute path is honoured, anything else falls back to /sync. */
export function erpPushPath(v: unknown): string {
  return typeof v === "string" && /^\/[A-Za-z0-9/_-]{0,200}$/.test(v.trim()) ? v.trim() : "/sync";
}

/**
 * Whether one sync run may touch the ERP at all. Deactivation stops sync for real: a manual run
 * while the integration is off fails closed exactly like the scheduled tick, and a missing base
 * URL (or a missing secret, unless the admin chose auth `none`) never runs. The connection test
 * is separate and stays available while off, so an admin can prove the entered values, the read
 * path and the field mapping before enabling.
 */
export function erpRunAllowed(enabled: boolean, baseUrl: string | null, secret: string | null, authType: ErpAuthType = "bearer"): boolean {
  return enabled && Boolean(baseUrl) && (authType === "none" || Boolean(secret));
}

export function erpAllowsInbound(d: ErpDirection): boolean {
  return d !== "outbound";
}

export function erpAllowsOutbound(d: ErpDirection): boolean {
  return d !== "inbound";
}

/** The outbound push URL: the admin-entered base plus the saved push path. Https only, like the read. */
export function erpPushUrl(baseUrl: string, pushPath: unknown): string | null {
  const b = basePath(baseUrl);
  if (!b) return null;
  return `https://${b.host}${b.path}${erpPushPath(pushPath)}`;
}

function setPath(obj: Record<string, unknown>, path: string, value: unknown): void {
  const segs = path.split(".");
  let cur: Record<string, unknown> = obj;
  for (const seg of segs.slice(0, -1)) {
    if (typeof cur[seg] !== "object" || cur[seg] === null) cur[seg] = {};
    cur = cur[seg] as Record<string, unknown>;
  }
  cur[segs[segs.length - 1]!] = value;
}

/**
 * The outbound push body: the mirror state after the conflict policy was applied, never the raw
 * fetch. With a field mapping the items carry the ERP's own field names (the reverse of the read
 * mapping); without one they keep the system names.
 */
export function erpPushPayload(items: ErpItem[], companyCode: string | null, mapping?: ErpFieldMapping): Record<string, unknown> {
  if (!mapping || (!mapping.item_code && !mapping.name && !mapping.unit && !mapping.quantity_on_hand && !mapping.erp_updated_at)) {
    return { system: "erp", company_code: companyCode, items };
  }
  const mapped = items.map((it) => {
    const o: Record<string, unknown> = {};
    setPath(o, mapping.item_code ?? "item_code", it.item_code);
    setPath(o, mapping.name ?? "name", it.name);
    setPath(o, mapping.unit ?? "unit", it.unit);
    setPath(o, mapping.quantity_on_hand ?? "quantity_on_hand", it.quantity_on_hand);
    setPath(o, mapping.erp_updated_at ?? "erp_updated_at", it.erp_updated_at);
    return o;
  });
  return { system: "erp", company_code: companyCode, items: mapped };
}

function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const seg of path.split(".")) {
    if (typeof cur !== "object" || cur === null || FORBIDDEN_SEGMENTS.has(seg)) return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

function asText(v: unknown): string | null {
  if (typeof v === "string") return v.trim() === "" ? null : v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

function asQuantity(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** One updated-at value to an ISO timestamp: a date string, or epoch seconds/milliseconds. Anything else is not an item. */
function asUpdatedAt(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) {
    const ms = v < 1e12 ? v * 1000 : v;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof v === "string" && v.trim() !== "") {
    const d = new Date(v.trim());
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

/**
 * One ERP items page to the mirror rows, through the admin's field mapping. With `items_path` the
 * array is read from that envelope path; without it a bare array or `{ items: [...] }` is read.
 * A mapped field is read only from its mapped name; an unmapped field keeps the legacy aliases.
 * Anything not an item with a code, a name and a readable updated-at is skipped.
 */
export function parseErpItems(j: unknown, mapping?: ErpFieldMapping): ErpItem[] {
  const list = mapping?.items_path
    ? getPath(j, mapping.items_path)
    : Array.isArray(j)
      ? j
      : typeof j === "object" && j !== null && Array.isArray((j as { items?: unknown }).items)
        ? (j as { items: unknown[] }).items
        : null;
  if (!Array.isArray(list)) return [];
  const pick = (it: Record<string, unknown>, mapped: string | null | undefined, aliases: string[]): unknown => {
    if (mapped) return getPath(it, mapped);
    for (const a of aliases) if (it[a] !== undefined) return it[a];
    return undefined;
  };
  const out: ErpItem[] = [];
  for (const it of list) {
    if (typeof it !== "object" || it === null || Array.isArray(it)) continue;
    const f = it as Record<string, unknown>;
    const code = asText(pick(f, mapping?.item_code, ["item_code", "code"]));
    const name = asText(pick(f, mapping?.name, ["name"]));
    const updated = asUpdatedAt(pick(f, mapping?.erp_updated_at, ["updated_at", "modified"]));
    if (!code || !name || !updated) continue;
    out.push({
      item_code: code.slice(0, 60),
      name: name.slice(0, 500),
      unit: (asText(pick(f, mapping?.unit, ["unit", "uom"])) ?? "").slice(0, 40) || null,
      quantity_on_hand: asQuantity(pick(f, mapping?.quantity_on_hand, ["quantity_on_hand", "quantity"])),
      erp_updated_at: updated,
    });
  }
  return out;
}

/** Named ERP providers: same packs 9616 seeds (sap_s4hana/oracle_fusion/dynamics365_fno/odoo/
 *  generic) as read-mapping defaults + company identity; admin mapping overrides preset. */
export type ErpProvider = "sap" | "oracle" | "dynamics" | "odoo" | "netsuite" | "quickbooks" | "xero" | "generic";
export interface ErpProviderPreset { pack: string; companyField: string; offsetParam: string; mapping: ErpFieldMapping }
export const ERP_PROVIDER_PRESETS: Record<ErpProvider, ErpProviderPreset> = {
  sap: { pack: "sap_s4hana", companyField: "CompanyCode", offsetParam: "$skip", mapping: { items_path: "value", item_code: "Product", name: "ProductDescription", unit: "BaseUnit", quantity_on_hand: "QuantityInBaseUnit", erp_updated_at: "LastChangeDateTime" } },
  oracle: { pack: "oracle_fusion", companyField: "BusinessUnitId", offsetParam: "offset", mapping: { items_path: "items", item_code: "ItemNumber", name: "ItemDescription", unit: "PrimaryUOMValue", quantity_on_hand: "OnHandQuantity", erp_updated_at: "LastUpdateDate" } },
  dynamics: { pack: "dynamics365_fno", companyField: "dataAreaId", offsetParam: "$skip", mapping: { items_path: "value", item_code: "ItemNumber", name: "ProductName", unit: "UnitSymbol", quantity_on_hand: "AvailableOnHandQuantity", erp_updated_at: "ModifiedDateTime" } },
  odoo: { pack: "odoo", companyField: "company_id", offsetParam: "offset", mapping: { items_path: "result", item_code: "default_code", name: "name", unit: "uom_id", quantity_on_hand: "qty_available", erp_updated_at: "write_date" } },
  netsuite: { pack: "netsuite_suitetalk", companyField: "subsidiary", offsetParam: "offset", mapping: { items_path: "items", item_code: "itemId", name: "displayName", unit: "unitsType", quantity_on_hand: "quantityOnHand", erp_updated_at: "lastModifiedDate" } },
  quickbooks: { pack: "quickbooks_online", companyField: "RealmId", offsetParam: "startposition", mapping: { items_path: "QueryResponse.Item", item_code: "Sku", name: "Name", unit: "Unit", quantity_on_hand: "QtyOnHand", erp_updated_at: "MetaData.LastUpdatedTime" } },
  xero: { pack: "xero", companyField: "OrganisationID", offsetParam: "page", mapping: { items_path: "Items", item_code: "Code", name: "Name", unit: "Unit", quantity_on_hand: "QuantityOnHand", erp_updated_at: "UpdatedDateUTC" } },
  generic: { pack: "generic_rest_json", companyField: "company_code", offsetParam: "offset", mapping: { items_path: "items", item_code: "item_code", name: "name", unit: "unit", quantity_on_hand: "quantity_on_hand", erp_updated_at: "erp_updated_at" } },
};
export function erpProviderFromConfig(config: Record<string, unknown>): ErpProvider {
  const v = config.erp_provider;
  return v === "sap" || v === "oracle" || v === "dynamics" || v === "odoo" || v === "netsuite" || v === "quickbooks" || v === "xero" ? v : "generic";
}
export function erpEffectiveMapping(config: Record<string, unknown>): ErpFieldMapping {
  const preset = ERP_PROVIDER_PRESETS[erpProviderFromConfig(config)].mapping;
  const admin = erpMappingFromConfig(config);
  return { items_path: admin.items_path ?? preset.items_path, item_code: admin.item_code ?? preset.item_code,
    name: admin.name ?? preset.name, unit: admin.unit ?? preset.unit,
    quantity_on_hand: admin.quantity_on_hand ?? preset.quantity_on_hand, erp_updated_at: admin.erp_updated_at ?? preset.erp_updated_at };
}
function rawErpRows(j: unknown, mapping: ErpFieldMapping): Record<string, unknown>[] {
  const list = mapping.items_path ? getPath(j, mapping.items_path)
    : Array.isArray(j) ? j
    : typeof j === "object" && j !== null && Array.isArray((j as { items?: unknown }).items) ? (j as { items: unknown[] }).items : null;
  return Array.isArray(list) ? list.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x)) : [];
}
/** Foreign company row refuses whole read before apply. */
export function erpCompanyMismatch(j: unknown, provider: ErpProvider, companyCode: string | null, mapping: ErpFieldMapping): boolean {
  if (!companyCode) return false;
  const field = ERP_PROVIDER_PRESETS[provider].companyField;
  return rawErpRows(j, mapping).some((row) => { const v = getPath(row, field);
    return v !== undefined && v !== null && String(v).trim() !== "" && String(v).trim() !== companyCode; });
}
export function classifyErpPreview(items: ErpItem[], existing: { item_code: string; name: string; unit?: string | null; quantity_on_hand?: number | string | null }[]):
  { previewed: number; duplicates: number; conflicts: number; items: { item_code: string; status: string }[] } {
  const stored = new Map(existing.map((e) => [e.item_code, e])); const seen = new Set<string>();
  const sameQty = (a: number | string | null | undefined, b: number | null): boolean =>
    (a === null || a === undefined ? null : Number(a)) === b;
  const out: { item_code: string; status: string }[] = []; let previewed = 0; let duplicates = 0; let conflicts = 0;
  for (const it of items) {
    if (seen.has(it.item_code)) { duplicates += 1; out.push({ item_code: it.item_code, status: "duplicate" }); continue; }
    seen.add(it.item_code); const prior = stored.get(it.item_code);
    if (prior === undefined) { previewed += 1; out.push({ item_code: it.item_code, status: "new" }); }
    else if (prior.name === it.name && (prior.unit ?? null) === it.unit && sameQty(prior.quantity_on_hand, it.quantity_on_hand)) { duplicates += 1; out.push({ item_code: it.item_code, status: "duplicate" }); }
    else { conflicts += 1; out.push({ item_code: it.item_code, status: "conflict" }); }
  }
  return { previewed, duplicates, conflicts, items: out };
}

/** Canonical JSON (sorted keys) so a configuration fingerprint is order-independent. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (typeof v === "object" && v !== null) {
    return `{${Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
      .map(([k, val]) => `${JSON.stringify(k)}:${canonical(val)}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}
/**
 * The configuration fingerprint the Test Connection gate binds to: every saved config value
 * (provider, paths, mapping, entities, direction, company) plus a hash of the sealed secret.
 * The test-record fields themselves are excluded; the secret never appears, only its hash
 * inside a hash. Any later edit or secret change changes the fingerprint and invalidates
 * the previous test at every save/activation/run door.
 */
export function erpConfigFingerprint(config: Record<string, unknown>, secret: string | null): string {
  const { last_test_fingerprint: _f, last_test_at: _a, last_test_ok: _o, ...rest } = config;
  const secretHash = createHash("sha256").update(secret ?? "", "utf8").digest("hex");
  return createHash("sha256").update(`${canonical(rest)}|${secretHash}`, "utf8").digest("hex");
}
export const ERP_TEST_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** The activation gate: a recent successful Test Connection for exactly this configuration. */
export function erpTestGate(config: Record<string, unknown>, secret: string | null, now = Date.now()):
  { ok: boolean; reason: string; fingerprint: string; tested_at: string | null } {
  const fingerprint = erpConfigFingerprint(config, secret);
  const testedAt = typeof config.last_test_at === "string" ? config.last_test_at : null;
  if (config.last_test_ok !== true || typeof config.last_test_fingerprint !== "string") {
    return { ok: false, reason: "Run Test Connection successfully before enabling or running this ERP connection.", fingerprint, tested_at: testedAt };
  }
  if (config.last_test_fingerprint !== fingerprint) {
    return { ok: false, reason: "The ERP configuration or secret changed after the last successful Test Connection; test again.", fingerprint, tested_at: testedAt };
  }
  const at = testedAt ? Date.parse(testedAt) : NaN;
  if (!Number.isFinite(at) || now - at > ERP_TEST_MAX_AGE_MS || at > now + 60_000) {
    return { ok: false, reason: "The last successful Test Connection is stale; test again.", fingerprint, tested_at: testedAt };
  }
  return { ok: true, reason: "Recent successful Test Connection for the current configuration.", fingerprint, tested_at: testedAt };
}
/** Bounded retry backoff for one ERP call (attempt 1 is the first retry). */
export function erpRetryDelayMs(attempt: number): number {
  return Math.min(4000, 250 * 2 ** Math.max(0, attempt - 1));
}
export const ERP_MAX_ATTEMPTS = 3;
/** Stable idempotency/dedupe key of one outbound delivery; carries no secret and no payload. */
export function erpIdempotencyKey(parts: (string | number)[]): string {
  return `erp-${createHash("sha256").update(parts.join("|"), "utf8").digest("hex")}`;
}

/**
 * On-premise transport (SAP/Oracle on the LAN, mTLS): the admin-entered
 * `lan_allowlist` config (exact hostname/IP/CIDR entries, array or comma text)
 * plus the client certificate sealed in the secret envelope
 * ({secret, mtls_cert, mtls_key, mtls_ca}); a legacy plain secret stays the
 * credential itself. `mtls_enabled` config turns presentation on; the
 * certificate material never sits in config and is never returned. Pure
 * parsing here; the pinned transport enforces the allowlist per resolved
 * address and presents the certificate.
 */
export interface ErpTransport {
  allowPrivateHosts: string[];
  mtls: { cert: string; key: string; ca?: string } | null;
  mtlsEnabled: boolean;
  mtlsConfigured: boolean;
}
export interface ErpSecretEnvelope {
  secret: string | null;
  mtlsCert: string | null;
  mtlsKey: string | null;
  mtlsCa: string | null;
}
export function parseErpSecretEnvelope(raw: string | null): ErpSecretEnvelope {
  const empty: ErpSecretEnvelope = { secret: null, mtlsCert: null, mtlsKey: null, mtlsCa: null };
  if (!raw) return empty;
  try {
    const v = JSON.parse(raw) as unknown;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const o = v as Record<string, unknown>;
      const keys = Object.keys(o);
      if (keys.length > 0 && keys.every((k) => ["secret", "mtls_cert", "mtls_key", "mtls_ca"].includes(k))) {
        const str = (k: string) => (typeof o[k] === "string" && (o[k] as string).trim() ? (o[k] as string).trim() : null);
        return { secret: str("secret"), mtlsCert: str("mtls_cert"), mtlsKey: str("mtls_key"), mtlsCa: str("mtls_ca") };
      }
    }
  } catch { /* a legacy plain secret is not JSON */ }
  return { ...empty, secret: raw };
}
export function erpLanAllowlist(config: Record<string, unknown>): string[] {
  const v = config.lan_allowlist;
  const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,\n]/) : [];
  const out: string[] = [];
  for (const e of list) {
    if (typeof e !== "string") continue;
    const t = e.trim().toLowerCase();
    if (t && t.length <= 253 && !out.includes(t)) out.push(t);
    if (out.length >= 20) break;
  }
  return out;
}
export function erpTransportFromConfig(config: Record<string, unknown>, rawSecret: string | null): ErpTransport {
  const env = parseErpSecretEnvelope(rawSecret);
  const mtlsEnabled = config.mtls_enabled === true;
  const mtlsConfigured = Boolean(env.mtlsCert && env.mtlsKey);
  return {
    allowPrivateHosts: erpLanAllowlist(config),
    mtls: mtlsEnabled && mtlsConfigured
      ? { cert: env.mtlsCert!, key: env.mtlsKey!, ...(env.mtlsCa ? { ca: env.mtlsCa } : {}) }
      : null,
    mtlsEnabled,
    mtlsConfigured,
  };
}
