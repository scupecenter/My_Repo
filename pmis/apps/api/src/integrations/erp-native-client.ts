/**
 * The native ERP HTTP client (SAP S/4HANA OData, Oracle Fusion REST).
 * Every call is pinned to the validated addresses of the admin-entered
 * base URL (resolveWebhookUrl + requestPinnedHttpsBody; a LAN address only
 * through the admin allowlist, mTLS when sealed and enabled), https only, redirects
 * never followed, exactly like the generic ERP read/push. The sealed secret is
 * presented through the saved auth headers and never returned or logged.
 * SAP writes fetch a CSRF token first (X-CSRF-Token: Fetch + session cookie)
 * and send If-Match with the ETag read from the entity; Oracle writes resolve
 * the ItemId through a q=ItemNumber lookup and PATCH it, or POST to create.
 */
import {
  classifyErpProbe, oracleCollectionUrl, oracleCreatePayload, oracleItemIdOf, oracleItemLookupUrl, oracleItemUrl,
  oracleItemsUrl, oracleUpdatePayload, parseOracleItems, parseSapItems, sapCreatePayload,
  sapDescriptionPayload, sapDescriptionUrl, sapItemUrl, sapItemsUrl, sapMetadataUrl,
  sapDescriptionSetUrl, sapEntitySetUrl, sapServiceUrl, sapUpdatePayload, type ErpNativeConfig,
} from "../common/erp-native-adapters";
import type { ErpItem } from "../common/erp-providers";
import { requestPinnedHttpsBody, resolveWebhookUrl, type PinnedTransportOptions } from "./pinned-https";

const TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const PAGE_SIZE = 100;

interface NativeResponse {
  status: number;
  body: string;
  headers: Record<string, string | string[] | undefined>;
}

async function nativeRequest(
  url: string | null, method: string, authHeaders: Record<string, string>,
  extraHeaders: Record<string, string> = {}, body?: unknown,
  transport?: PinnedTransportOptions,
): Promise<NativeResponse | null> {
  if (!url) return null;
  const resolved = await resolveWebhookUrl(url, transport);
  if ("error" in resolved) return null;
  try {
    const res = await requestPinnedHttpsBody(resolved.target, {
      method,
      mtls: transport?.mtls ?? null,
      timeoutMs: TIMEOUT_MS,
      maxResponseBytes: MAX_BODY_BYTES,
      headers: {
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...authHeaders,
        ...extraHeaders,
        "user-agent": "workspace-erp-sync/1.0 (native adapter; non-personal)",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: res.body.toString("utf8"), headers: res.headers };
  } catch {
    return null;
  }
}

function jsonOf(res: NativeResponse | null): unknown {
  if (!res || res.status !== 200) return null;
  try { return JSON.parse(res.body) as unknown; } catch { return null; }
}

/**
 * The provider-protocol connection probe: SAP reads the OData $metadata
 * document, Oracle reads one item page (limit=1). Wrong credentials answer
 * 401/403 and classify as auth_failed; nothing is stored.
 */
export async function probeNativeErp(
  cfg: ErpNativeConfig, baseUrl: string, authHeaders: Record<string, string>,
  transport?: PinnedTransportOptions,
): Promise<{ ok: boolean; status: string; http_status: number | null; detail: string; protocol: string }> {
  const url = cfg.provider === "sap" ? sapMetadataUrl(baseUrl, cfg) : oracleItemsUrl(baseUrl, cfg, 1, 0);
  const res = await nativeRequest(url, "GET", authHeaders,
    cfg.provider === "sap" ? { accept: "application/xml" } : {}, undefined, transport);
  const classified = classifyErpProbe(res?.status ?? null);
  return { ok: classified.ok, status: classified.status, http_status: res?.status ?? null, detail: classified.detail, protocol: cfg.protocol };
}

/** Paged native read of the whole item master (SAP $top/$skip, Oracle limit/offset),
 *  delta-filtered in delta mode. No per-run cap: pagination follows to the short page,
 *  exactly like the generic read; a runaway page list fails closed. */
export async function fetchNativeErpItems(
  cfg: ErpNativeConfig, baseUrl: string, authHeaders: Record<string, string>,
  sinceIso?: string | null, transport?: PinnedTransportOptions,
): Promise<ErpItem[] | null> {
  const out: ErpItem[] = [];
  for (let offset = 0, pages = 0; ; offset += PAGE_SIZE, pages += 1) {
    if (pages >= 10000) return null;
    const pageSize = PAGE_SIZE;
    const url = cfg.provider === "sap"
      ? sapItemsUrl(baseUrl, cfg, pageSize, offset, sinceIso)
      : oracleItemsUrl(baseUrl, cfg, pageSize, offset, sinceIso);
    const payload = jsonOf(await nativeRequest(url, "GET", authHeaders, {}, undefined, transport));
    // Any failed page fails the whole read: a partial item master must never
    // be stored as a successful sync (it would advance the delta watermark
    // past items that were never read). The caller dead-letters and retries.
    if (payload === null) return null;
    const page = cfg.provider === "sap" ? parseSapItems(payload, cfg) : parseOracleItems(payload);
    out.push(...page);
    if (page.length < pageSize) break;
  }
  return out;
}

interface SapSession { csrf: string | null; cookie: string | null }

/** SAP CSRF fetch: GET the service root with X-CSRF-Token: Fetch, keep token + session cookie for writes. */
async function sapSession(cfg: ErpNativeConfig, baseUrl: string, authHeaders: Record<string, string>, transport?: PinnedTransportOptions): Promise<SapSession> {
  const res = await nativeRequest(sapServiceUrl(baseUrl, cfg), "GET", authHeaders, { "x-csrf-token": "Fetch" }, undefined, transport);
  if (!res) return { csrf: null, cookie: null };
  const token = res.headers["x-csrf-token"];
  const cookies = res.headers["set-cookie"];
  const cookie = Array.isArray(cookies)
    ? cookies.map((c) => c.split(";")[0]).join("; ")
    : typeof cookies === "string" ? cookies.split(";")[0]! : null;
  return { csrf: typeof token === "string" && token !== "Required" ? token : null, cookie };
}

const ok2xx = (s: number) => s >= 200 && s < 300;

async function pushSapItem(
  cfg: ErpNativeConfig, baseUrl: string, authHeaders: Record<string, string>,
  session: SapSession, item: ErpItem, transport?: PinnedTransportOptions,
): Promise<string | null> {
  const writeHeaders: Record<string, string> = {
    ...(session.csrf ? { "x-csrf-token": session.csrf } : {}),
    ...(session.cookie ? { cookie: session.cookie } : {}),
  };
  const existing = await nativeRequest(sapItemUrl(baseUrl, cfg, item.item_code), "GET", authHeaders, writeHeaders, undefined, transport);
  if (!existing) return `SAP unreachable for ${item.item_code}`;
  if (existing.status === 404) {
    const created = await nativeRequest(
      sapEntitySetUrl(baseUrl, cfg), "POST", authHeaders, writeHeaders, sapCreatePayload(item, cfg), transport);
    return created && ok2xx(created.status) ? null : `SAP create ${item.item_code} answered ${created?.status ?? "unreachable"}`;
  }
  if (existing.status !== 200) return `SAP read ${item.item_code} answered ${existing.status}`;
  const etag = existing.headers.etag;
  const patched = await nativeRequest(sapItemUrl(baseUrl, cfg, item.item_code), "PATCH", authHeaders,
    { ...writeHeaders, ...(typeof etag === "string" ? { "if-match": etag } : {}) }, sapUpdatePayload(item), transport);
  if (!patched || !ok2xx(patched.status)) return `SAP update ${item.item_code} answered ${patched?.status ?? "unreachable"}`;
  const descRead = await nativeRequest(sapDescriptionUrl(baseUrl, cfg, item.item_code), "GET", authHeaders, writeHeaders, undefined, transport);
  if (!descRead) return `SAP description ${item.item_code} unreachable`;
  if (descRead.status === 404) {
    const made = await nativeRequest(
      sapDescriptionSetUrl(baseUrl, cfg),
      "POST", authHeaders, writeHeaders, sapDescriptionPayload(item, cfg), transport);
    if (!made || !ok2xx(made.status)) return `SAP description ${item.item_code} answered ${made?.status ?? "unreachable"}`;
  } else if (descRead.status === 200) {
    const descEtag = descRead.headers.etag;
    const desc = await nativeRequest(sapDescriptionUrl(baseUrl, cfg, item.item_code), "PATCH", authHeaders,
      { ...writeHeaders, ...(typeof descEtag === "string" ? { "if-match": descEtag } : {}) },
      { ProductDescription: item.name }, transport);
    if (!desc || !ok2xx(desc.status)) return `SAP description ${item.item_code} answered ${desc?.status ?? "unreachable"}`;
  } else {
    return `SAP description ${item.item_code} answered ${descRead.status}`;
  }
  return null;
}

async function pushOracleItem(
  cfg: ErpNativeConfig, baseUrl: string, authHeaders: Record<string, string>, item: ErpItem,
  transport?: PinnedTransportOptions,
): Promise<string | null> {
  const lookup = await nativeRequest(oracleItemLookupUrl(baseUrl, cfg, item.item_code), "GET", authHeaders, {}, undefined, transport);
  if (!lookup) return `Oracle unreachable for ${item.item_code}`;
  if (lookup.status !== 200) return `Oracle lookup ${item.item_code} answered ${lookup.status}`;
  const itemId = oracleItemIdOf(jsonOf(lookup));
  if (itemId) {
    const patched = await nativeRequest(oracleItemUrl(baseUrl, cfg, itemId), "PATCH", authHeaders, {}, oracleUpdatePayload(item), transport);
    return patched && ok2xx(patched.status) ? null : `Oracle update ${item.item_code} answered ${patched?.status ?? "unreachable"}`;
  }
  const created = await nativeRequest(
    oracleCollectionUrl(baseUrl, cfg),
    "POST", authHeaders, {}, oracleCreatePayload(item, cfg), transport);
  return created && ok2xx(created.status) ? null : `Oracle create ${item.item_code} answered ${created?.status ?? "unreachable"}`;
}

export interface NativePushResult { pushed: number; failed: number; errors: string[] }

/** Native upsert of mirror items, one entity call per item; failures are named, never swallowed. */
export async function pushNativeErpItems(
  cfg: ErpNativeConfig, baseUrl: string, authHeaders: Record<string, string>, items: ErpItem[],
  transport?: PinnedTransportOptions,
): Promise<NativePushResult> {
  const out: NativePushResult = { pushed: 0, failed: 0, errors: [] };
  const session = cfg.provider === "sap" ? await sapSession(cfg, baseUrl, authHeaders, transport) : null;
  for (const item of items) {
    const error = cfg.provider === "sap"
      ? await pushSapItem(cfg, baseUrl, authHeaders, session!, item, transport)
      : await pushOracleItem(cfg, baseUrl, authHeaders, item, transport);
    if (error) { out.failed += 1; out.errors.push(error); }
    else out.pushed += 1;
  }
  return out;
}

/**
 * One sync-link payload through the native adapter: an item-shaped payload
 * (or { items: [...] }) upserts natively; anything else is refused with a
 * named error instead of falling back to the generic POST /sync contract.
 */
export async function pushNativeErpPayload(
  cfg: ErpNativeConfig, baseUrl: string, authHeaders: Record<string, string>,
  payload: Record<string, unknown>, transport?: PinnedTransportOptions,
): Promise<string | null> {
  const raw = Array.isArray(payload.items) ? payload.items : [payload];
  const items: ErpItem[] = [];
  for (const r of raw) {
    if (typeof r !== "object" || r === null) continue;
    const o = r as Record<string, unknown>;
    const code = typeof o.item_code === "string" ? o.item_code : typeof o.code === "string" ? o.code
      : typeof o.Product === "string" ? o.Product : typeof o.ItemNumber === "string" ? o.ItemNumber : null;
    if (!code) continue;
    items.push({
      item_code: code.slice(0, 60),
      name: (typeof o.name === "string" ? o.name : typeof o.ProductDescription === "string" ? o.ProductDescription
        : typeof o.ItemDescription === "string" ? o.ItemDescription : code).slice(0, 500),
      unit: typeof o.unit === "string" ? o.unit.slice(0, 40) : typeof o.BaseUnit === "string" ? o.BaseUnit
        : typeof o.PrimaryUOMValue === "string" ? o.PrimaryUOMValue : null,
      quantity_on_hand: typeof o.quantity_on_hand === "number" ? o.quantity_on_hand : null,
      erp_updated_at: typeof o.erp_updated_at === "string" ? o.erp_updated_at : new Date().toISOString(),
    });
  }
  if (!items.length) {
    return `The ${cfg.provider === "sap" ? "SAP OData" : "Oracle Fusion REST"} adapter syncs the item master; this link payload carries no item_code.`;
  }
  const r = await pushNativeErpItems(cfg, baseUrl, authHeaders, items, transport);
  return r.failed ? r.errors[0]! : null;
}
