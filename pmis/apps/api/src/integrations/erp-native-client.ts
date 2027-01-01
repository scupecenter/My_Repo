/**
 * The native ERP HTTP client (SAP S/4HANA OData, Oracle Fusion REST).
 * Every call is pinned to the validated public addresses of the admin-entered
 * base URL (resolveWebhookUrl + requestPinnedHttpsBody), https only, redirects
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
import {
  OAuthTokenCache, dynamicsCreatePayload, dynamicsItemsUrl, dynamicsOAuth, erpObjectMap,
  netsuiteAuthHeader, netsuiteRecordUrl, oauthTokenRequest, odooAuthenticateCall,
  odooCreateCall, odooSearchReadCall, parseDynamicsRows, parseErpSecret,
  parseNetSuiteRows, parseOdooResult, parseQuickbooksRows, parseXeroRows,
  quickbooksCompanyUrl, quickbooksCreateUrl, quickbooksInvoicePayload,
  quickbooksItemPayload, quickbooksQueryUrl, refreshTokenRequest,
  xeroEntityUrl, xeroInvoicePayload, xeroItemPayload, xeroOrganisationUrl,
  type AccountingEntity,
} from "../common/erp-native-providers";
import type { ErpItem } from "../common/erp-providers";
import { Logger } from "@nestjs/common";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "./pinned-https";

const log = new Logger("erp-native-client");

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
): Promise<NativeResponse | null> {
  if (!url) return null;
  const resolved = await resolveWebhookUrl(url);
  if ("error" in resolved) return null;
  try {
    const res = await requestPinnedHttpsBody(resolved.target, {
      method,
      timeoutMs: TIMEOUT_MS,
      maxResponseBytes: MAX_BODY_BYTES,
      headers: {
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...authHeaders,
        ...extraHeaders,
        "user-agent": "workspace-erp-sync/1.0 (native adapter; non-personal)",
      },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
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
  cfg: ErpNativeConfig, baseUrl: string, authHeaders: Record<string, string>, cred?: ErpCredential,
): Promise<{ ok: boolean; status: string; http_status: number | null; detail: string; protocol: string }> {
  if (cfg.provider === "dynamics" || cfg.provider === "odoo" || cfg.provider === "netsuite" || cfg.provider === "quickbooks" || cfg.provider === "xero") {
    return probeNewProvider(cfg, baseUrl, cred);
  }
  if (cred?.authType === "oauth2") authHeaders = await oauthHeaders(cfg, baseUrl, cred);
  const url = cfg.provider === "sap" ? sapMetadataUrl(baseUrl, cfg) : oracleItemsUrl(baseUrl, cfg, 1, 0);
  const res = await nativeRequest(url, "GET", authHeaders,
    cfg.provider === "sap" ? { accept: "application/xml" } : {});
  const classified = classifyErpProbe(res?.status ?? null);
  return { ok: classified.ok, status: classified.status, http_status: res?.status ?? null, detail: classified.detail, protocol: cfg.protocol };
}

/** Paged native read of the item master (SAP $top/$skip, Oracle limit/offset), delta-filtered in delta mode. */
export async function fetchNativeErpItems(
  cfg: ErpNativeConfig, baseUrl: string, authHeaders: Record<string, string>,
  maxItems: number, sinceIso?: string | null, cred?: ErpCredential,
): Promise<ErpItem[] | null> {
  if (cfg.provider === "dynamics" || cfg.provider === "odoo" || cfg.provider === "netsuite" || cfg.provider === "quickbooks" || cfg.provider === "xero") {
    return fetchNewProvider(cfg, baseUrl, maxItems, cred);
  }
  if (cred?.authType === "oauth2") authHeaders = await oauthHeaders(cfg, baseUrl, cred);
  const out: ErpItem[] = [];
  for (let offset = 0; offset < maxItems; offset += PAGE_SIZE) {
    const pageSize = Math.min(PAGE_SIZE, maxItems - offset);
    const url = cfg.provider === "sap"
      ? sapItemsUrl(baseUrl, cfg, pageSize, offset, sinceIso)
      : oracleItemsUrl(baseUrl, cfg, pageSize, offset, sinceIso);
    const payload = jsonOf(await nativeRequest(url, "GET", authHeaders));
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
async function sapSession(cfg: ErpNativeConfig, baseUrl: string, authHeaders: Record<string, string>): Promise<SapSession> {
  const res = await nativeRequest(sapServiceUrl(baseUrl, cfg), "GET", authHeaders, { "x-csrf-token": "Fetch" });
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
  session: SapSession, item: ErpItem,
): Promise<string | null> {
  const writeHeaders: Record<string, string> = {
    ...(session.csrf ? { "x-csrf-token": session.csrf } : {}),
    ...(session.cookie ? { cookie: session.cookie } : {}),
  };
  const existing = await nativeRequest(sapItemUrl(baseUrl, cfg, item.item_code), "GET", authHeaders, writeHeaders);
  if (!existing) return `SAP unreachable for ${item.item_code}`;
  if (existing.status === 404) {
    const created = await nativeRequest(
      sapEntitySetUrl(baseUrl, cfg), "POST", authHeaders, writeHeaders, sapCreatePayload(item, cfg));
    return created && ok2xx(created.status) ? null : `SAP create ${item.item_code} answered ${created?.status ?? "unreachable"}`;
  }
  if (existing.status !== 200) return `SAP read ${item.item_code} answered ${existing.status}`;
  const etag = existing.headers.etag;
  const patched = await nativeRequest(sapItemUrl(baseUrl, cfg, item.item_code), "PATCH", authHeaders,
    { ...writeHeaders, ...(typeof etag === "string" ? { "if-match": etag } : {}) }, sapUpdatePayload(item));
  if (!patched || !ok2xx(patched.status)) return `SAP update ${item.item_code} answered ${patched?.status ?? "unreachable"}`;
  const descRead = await nativeRequest(sapDescriptionUrl(baseUrl, cfg, item.item_code), "GET", authHeaders, writeHeaders);
  if (!descRead) return `SAP description ${item.item_code} unreachable`;
  if (descRead.status === 404) {
    const made = await nativeRequest(
      sapDescriptionSetUrl(baseUrl, cfg),
      "POST", authHeaders, writeHeaders, sapDescriptionPayload(item, cfg));
    if (!made || !ok2xx(made.status)) return `SAP description ${item.item_code} answered ${made?.status ?? "unreachable"}`;
  } else if (descRead.status === 200) {
    const descEtag = descRead.headers.etag;
    const desc = await nativeRequest(sapDescriptionUrl(baseUrl, cfg, item.item_code), "PATCH", authHeaders,
      { ...writeHeaders, ...(typeof descEtag === "string" ? { "if-match": descEtag } : {}) },
      { ProductDescription: item.name });
    if (!desc || !ok2xx(desc.status)) return `SAP description ${item.item_code} answered ${desc?.status ?? "unreachable"}`;
  } else {
    return `SAP description ${item.item_code} answered ${descRead.status}`;
  }
  return null;
}

async function pushOracleItem(
  cfg: ErpNativeConfig, baseUrl: string, authHeaders: Record<string, string>, item: ErpItem,
): Promise<string | null> {
  const lookup = await nativeRequest(oracleItemLookupUrl(baseUrl, cfg, item.item_code), "GET", authHeaders);
  if (!lookup) return `Oracle unreachable for ${item.item_code}`;
  if (lookup.status !== 200) return `Oracle lookup ${item.item_code} answered ${lookup.status}`;
  const itemId = oracleItemIdOf(jsonOf(lookup));
  if (itemId) {
    const patched = await nativeRequest(oracleItemUrl(baseUrl, cfg, itemId), "PATCH", authHeaders, {}, oracleUpdatePayload(item));
    return patched && ok2xx(patched.status) ? null : `Oracle update ${item.item_code} answered ${patched?.status ?? "unreachable"}`;
  }
  const created = await nativeRequest(
    oracleCollectionUrl(baseUrl, cfg),
    "POST", authHeaders, {}, oracleCreatePayload(item, cfg));
  return created && ok2xx(created.status) ? null : `Oracle create ${item.item_code} answered ${created?.status ?? "unreachable"}`;
}

export interface NativePushResult { pushed: number; failed: number; errors: string[] }

/* ---- CON-12: Dynamics OData, Odoo JSON-RPC, NetSuite SuiteTalk ---- */
export interface ErpCredential { secret: string | null; authType?: string }

const oauthCache = new OAuthTokenCache(async (cfg) => {
  const req = oauthTokenRequest(cfg);
  const res = await nativeRequest(req.url, "POST", {}, { "content-type": "application/x-www-form-urlencoded" }, req.body);
  const j = jsonOf(res) as { access_token?: string; expires_in?: number } | null;
  if (!j?.access_token) throw new Error(`oauth token endpoint answered ${res?.status ?? "unreachable"}`);
  return { access_token: j.access_token, expires_in: j.expires_in };
});

async function oauthHeaders(cfg: ErpNativeConfig, baseUrl: string, cred?: ErpCredential, force = false): Promise<Record<string, string>> {
  const parts = parseErpSecret(cred?.secret ?? "");
  const secret = parts.client_secret ?? parts.secret ?? "";
  const oauth = cfg.provider === "dynamics"
    ? dynamicsOAuth(cfg.dynamicsTenantId ?? "", cfg.dynamicsClientId ?? "", secret, cfg.dynamicsResource ?? baseUrl)
    : {
        tokenUrl: cfg.oauthTokenUrl ?? "", clientId: cfg.oauthClientId ?? "",
        clientSecret: secret, scope: cfg.oauthScope ?? "",
      };
  if (!oauth.tokenUrl || !oauth.clientId || !secret) throw new Error("oauth2 needs token URL, client id and sealed client secret");
  return { authorization: `Bearer ${await oauthCache.get(oauth, force)}` };
}

function rowToItem(row: Record<string, unknown>, codeField: string, nameField: string): ErpItem | null {
  const code = row[codeField];
  if (typeof code !== "string" && typeof code !== "number") return null;
  const name = row[nameField];
  return {
    item_code: String(code).slice(0, 60),
    name: (typeof name === "string" ? name : String(code)).slice(0, 500),
    unit: null, quantity_on_hand: null,
    erp_updated_at: new Date().toISOString(),
  };
}

async function odooUid(cfg: ErpNativeConfig, baseUrl: string, cred?: ErpCredential): Promise<{ uid: number; apiKey: string }> {
  const parts = parseErpSecret(cred?.secret ?? "");
  const apiKey = parts.api_key ?? parts.secret ?? "";
  if (!cfg.odooDb || !cfg.odooUser || !apiKey) throw new Error("odoo needs db, user and sealed API key");
  const res = await nativeRequest(`${baseUrl.replace(/\/+$/, "")}/jsonrpc`, "POST", {}, {},
    odooAuthenticateCall(cfg.odooDb, cfg.odooUser, apiKey));
  const uid = parseOdooResult(jsonOf(res));
  if (typeof uid !== "number" || uid <= 0) throw new Error("odoo authenticate refused");
  return { uid, apiKey };
}

async function probeNewProvider(cfg: ErpNativeConfig, baseUrl: string, cred?: ErpCredential): Promise<{ ok: boolean; status: string; http_status: number | null; detail: string; protocol: string }> {
  if (cfg.provider === "quickbooks" || cfg.provider === "xero") return probeAccounting(cfg, cred);
  try {
    if (cfg.provider === "odoo") {
      await odooUid(cfg, baseUrl, cred);
      return { ok: true, status: "ok", http_status: 200, detail: "Odoo JSON-RPC authenticate accepted", protocol: cfg.protocol };
    }
    if (cfg.provider === "dynamics") {
      const headers = await oauthHeaders(cfg, baseUrl, cred);
      const res = await nativeRequest(dynamicsItemsUrl(baseUrl, "ReleasedProductsV2", 1, cfg.companyCode), "GET", headers);
      const c = classifyErpProbe(res?.status ?? null);
      return { ok: c.ok, status: c.status, http_status: res?.status ?? null, detail: c.detail, protocol: cfg.protocol };
    }
    const parts = parseErpSecret(cred?.secret ?? "");
    const url = netsuiteRecordUrl(baseUrl, cfg.netsuiteAccountId ?? "", "vendor", 1);
    const header = netsuiteAuthHeader({
      accountId: cfg.netsuiteAccountId ?? "", consumerKey: cfg.netsuiteConsumerKey ?? parts.consumer_key ?? "",
      consumerSecret: parts.consumer_secret ?? "", tokenId: parts.token_id ?? "", tokenSecret: parts.token_secret ?? "",
    }, "GET", url);
    const res = await nativeRequest(url, "GET", { authorization: header });
    const c = classifyErpProbe(res?.status ?? null);
    return { ok: c.ok, status: c.status, http_status: res?.status ?? null, detail: c.detail, protocol: cfg.protocol };
  } catch (e) {
    return { ok: false, status: "auth_failed", http_status: null, detail: e instanceof Error ? e.message : "probe failed", protocol: cfg.protocol };
  }
}

async function fetchNewProvider(cfg: ErpNativeConfig, baseUrl: string, maxItems: number, cred?: ErpCredential): Promise<ErpItem[] | null> {
  if (cfg.provider === "quickbooks" || cfg.provider === "xero") {
    let rows: Awaited<ReturnType<typeof readAccountingEntity>>;
    try {
      rows = await readAccountingEntity(cfg, "item", maxItems, cred);
    } catch (e) {
      log.warn(`erp item read failed for ${cfg.provider}: ${e instanceof Error ? e.message : "read failed"}`);
      return null;
    }
    if (!rows) return null;
    return rows.map((r) => cfg.provider === "quickbooks"
      ? rowToItem({ code: r.Sku ?? r.Name, name: r.Name }, "code", "name")
      : rowToItem({ code: r.Code, name: r.Name }, "code", "name"))
      .filter((x): x is ErpItem => x !== null);
  }
  try {
    if (cfg.provider === "dynamics") {
      let headers = await oauthHeaders(cfg, baseUrl, cred);
      let res = await nativeRequest(dynamicsItemsUrl(baseUrl, "ReleasedProductsV2", maxItems, cfg.companyCode), "GET", headers);
      if (res?.status === 401) {
        headers = await oauthHeaders(cfg, baseUrl, cred, true);
        res = await nativeRequest(dynamicsItemsUrl(baseUrl, "ReleasedProductsV2", maxItems, cfg.companyCode), "GET", headers);
      }
      if (!res || res.status !== 200) {
        log.warn(`erp item read failed for dynamics: items page answered ${res?.status ?? "unreachable"}`);
        return null;
      }
      return parseDynamicsRows(jsonOf(res))
        .map((r) => rowToItem(r, "ItemNumber", "ProductName")).filter((x): x is ErpItem => x !== null);
    }
    if (cfg.provider === "odoo") {
      const { uid, apiKey } = await odooUid(cfg, baseUrl, cred);
      const map = { entity: "product.product", codeField: "default_code", nameField: "name" };
      const res = await nativeRequest(`${baseUrl.replace(/\/+$/, "")}/jsonrpc`, "POST", {}, {},
        odooSearchReadCall(cfg.odooDb!, uid, apiKey, map, maxItems));
      const rows = parseOdooResult(jsonOf(res));
      if (!Array.isArray(rows)) {
        log.warn(`erp item read failed for odoo: search_read answered ${res?.status ?? "unreachable"} without a row list`);
        return null;
      }
      return rows.map((r) => rowToItem(r as Record<string, unknown>, "default_code", "name"))
        .filter((x): x is ErpItem => x !== null);
    }
    const parts = parseErpSecret(cred?.secret ?? "");
    const url = netsuiteRecordUrl(baseUrl, cfg.netsuiteAccountId ?? "", "inventoryItem", maxItems);
    const header = netsuiteAuthHeader({
      accountId: cfg.netsuiteAccountId ?? "", consumerKey: cfg.netsuiteConsumerKey ?? parts.consumer_key ?? "",
      consumerSecret: parts.consumer_secret ?? "", tokenId: parts.token_id ?? "", tokenSecret: parts.token_secret ?? "",
    }, "GET", url);
    const res = await nativeRequest(url, "GET", { authorization: header });
    if (!res || res.status !== 200) {
      log.warn(`erp item read failed for netsuite: inventoryItem page answered ${res?.status ?? "unreachable"}`);
      return null;
    }
    return parseNetSuiteRows(jsonOf(res))
      .map((r) => rowToItem(r, "itemId", "displayName")).filter((x): x is ErpItem => x !== null);
  } catch (e) {
    log.warn(`erp item read failed for ${cfg.provider}: ${e instanceof Error ? e.message : "read failed"}`);
    return null;
  }
}

async function pushNewProvider(cfg: ErpNativeConfig, baseUrl: string, items: ErpItem[], cred?: ErpCredential): Promise<NativePushResult> {
  if (cfg.provider === "quickbooks" || cfg.provider === "xero") return pushAccountingItems(cfg, items, cred);
  const out: NativePushResult = { pushed: 0, failed: 0, errors: [] };
  for (const item of items) {
    try {
      if (cfg.provider === "dynamics") {
        const map = erpObjectMap("dynamics", "vendor", cfg.rawConfig);
        let headers = await oauthHeaders(cfg, baseUrl, cred);
        const payload = dynamicsCreatePayload(
          { entity: "ReleasedProductsV2", codeField: "ItemNumber", nameField: "ProductName" },
          item.item_code, item.name, cfg.companyCode);
        void map;
        let res = await nativeRequest(`${baseUrl.replace(/\/+$/, "")}/data/ReleasedProductsV2`, "POST", headers, {}, payload);
        if (res?.status === 401) {
          headers = await oauthHeaders(cfg, baseUrl, cred, true);
          res = await nativeRequest(`${baseUrl.replace(/\/+$/, "")}/data/ReleasedProductsV2`, "POST", headers, {}, payload);
        }
        if (!res || !ok2xx(res.status)) throw new Error(`Dynamics create ${item.item_code} answered ${res?.status ?? "unreachable"}`);
      } else if (cfg.provider === "odoo") {
        const { uid, apiKey } = await odooUid(cfg, baseUrl, cred);
        const map = { entity: "product.product", codeField: "default_code", nameField: "name" };
        const res = await nativeRequest(`${baseUrl.replace(/\/+$/, "")}/jsonrpc`, "POST", {}, {},
          odooCreateCall(cfg.odooDb!, uid, apiKey, map, item.item_code, item.name));
        parseOdooResult(jsonOf(res));
      } else {
        const parts = parseErpSecret(cred?.secret ?? "");
        const url = netsuiteRecordUrl(baseUrl, cfg.netsuiteAccountId ?? "", "inventoryItem", 1).split("?")[0]!;
        const header = netsuiteAuthHeader({
          accountId: cfg.netsuiteAccountId ?? "", consumerKey: cfg.netsuiteConsumerKey ?? parts.consumer_key ?? "",
          consumerSecret: parts.consumer_secret ?? "", tokenId: parts.token_id ?? "", tokenSecret: parts.token_secret ?? "",
        }, "POST", url);
        const res = await nativeRequest(url, "POST", { authorization: header }, {},
          { itemId: item.item_code, displayName: item.name });
        if (!res || !ok2xx(res.status)) throw new Error(`NetSuite create ${item.item_code} answered ${res?.status ?? "unreachable"}`);
      }
      out.pushed += 1;
    } catch (e) {
      out.failed += 1;
      out.errors.push(e instanceof Error ? e.message : "push failed");
    }
  }
  return out;
}


/* ---- connectors69: QuickBooks Online + Xero accounting adapters ---- */

const accountingTokenCache = new Map<string, { token: string; expiresAt: number }>();

/** OAuth2 access token from the sealed {client_secret, refresh_token} envelope. */
async function accountingHeaders(
  cfg: ErpNativeConfig, cred?: ErpCredential, force = false,
): Promise<Record<string, string>> {
  const provider = cfg.provider as "quickbooks" | "xero";
  const parts = parseErpSecret(cred?.secret ?? "");
  const clientId = cfg.accountingClientId ?? parts.client_id ?? "";
  const clientSecret = parts.client_secret ?? "";
  const refreshToken = parts.refresh_token ?? "";
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(`${provider} needs client id and the sealed client_secret + refresh_token`);
  }
  if (provider === "quickbooks" && !cfg.quickbooksRealmId) {
    throw new Error("quickbooks needs the realm/company id from Settings");
  }
  if (provider === "xero" && !cfg.xeroTenantId) {
    throw new Error("xero needs the tenant id from Settings");
  }
  const cacheKey = `${provider}:${clientId}:${cfg.quickbooksRealmId ?? cfg.xeroTenantId ?? ""}`;
  const cached = accountingTokenCache.get(cacheKey);
  let token = !force && cached && Date.now() < cached.expiresAt - 30_000 ? cached.token : null;
  if (!token) {
    const req = refreshTokenRequest(provider, clientId, clientSecret, refreshToken);
    const res = await nativeRequest(req.url, "POST", {}, req.headers, req.body);
    const j = jsonOf(res) as { access_token?: string; expires_in?: number } | null;
    if (!j?.access_token) throw new Error(`${provider} token endpoint answered ${res?.status ?? "unreachable"}`);
    token = j.access_token;
    accountingTokenCache.set(cacheKey, {
      token, expiresAt: Date.now() + Math.max(60, j.expires_in ?? 3600) * 1000,
    });
  }
  return {
    authorization: `Bearer ${token}`,
    ...(provider === "xero" ? { "xero-tenant-id": cfg.xeroTenantId! } : {}),
  };
}

async function accountingRequest(
  cfg: ErpNativeConfig, cred: ErpCredential | undefined,
  url: string, method: string, body?: unknown,
): Promise<NativeResponse | null> {
  let headers = await accountingHeaders(cfg, cred);
  let res = await nativeRequest(url, method, headers, {}, body);
  if (res?.status === 401) {
    headers = await accountingHeaders(cfg, cred, true);
    res = await nativeRequest(url, method, headers, {}, body);
  }
  return res;
}

/** Probe: QuickBooks companyinfo / Xero Organisation, the provider identity entity. */
async function probeAccounting(
  cfg: ErpNativeConfig, cred?: ErpCredential,
): Promise<{ ok: boolean; status: string; http_status: number | null; detail: string; protocol: string }> {
  try {
    const url = cfg.provider === "quickbooks"
      ? quickbooksCompanyUrl(cfg.quickbooksRealmId ?? "") : xeroOrganisationUrl();
    const res = await accountingRequest(cfg, cred, url, "GET");
    const c = classifyErpProbe(res?.status ?? null);
    return { ok: c.ok, status: c.status, http_status: res?.status ?? null, detail: c.detail, protocol: cfg.protocol };
  } catch (e) {
    return {
      ok: false, status: "auth_failed", http_status: null,
      detail: e instanceof Error ? e.message : "probe failed", protocol: cfg.protocol,
    };
  }
}

/**
 * Read one accounting entity (invoice/account/item). Production callers:
 * the item-master fetch above (item) and the connection test path through
 * probe; invoice/account reads serve the same adapter contract.
 */
export async function readAccountingEntity(
  cfg: ErpNativeConfig, entity: AccountingEntity, max: number, cred?: ErpCredential,
): Promise<Record<string, unknown>[] | null> {
  const url = cfg.provider === "quickbooks"
    ? quickbooksQueryUrl(cfg.quickbooksRealmId ?? "", entity, max) : xeroEntityUrl(entity);
  const res = await accountingRequest(cfg, cred, url, "GET");
  if (!res || res.status !== 200) {
    throw new Error(`${cfg.provider} ${entity} read answered ${res?.status ?? "unreachable"}`);
  }
  const rows = cfg.provider === "quickbooks"
    ? parseQuickbooksRows(jsonOf(res), entity) : parseXeroRows(jsonOf(res), entity);
  return rows.slice(0, Math.max(1, max));
}

/** Create mirror items as QuickBooks/Xero Items; failures are named per item. */
async function pushAccountingItems(
  cfg: ErpNativeConfig, items: ErpItem[], cred?: ErpCredential,
): Promise<NativePushResult> {
  const out: NativePushResult = { pushed: 0, failed: 0, errors: [] };
  for (const item of items) {
    try {
      const url = cfg.provider === "quickbooks"
        ? quickbooksCreateUrl(cfg.quickbooksRealmId ?? "", "item") : xeroEntityUrl("item");
      const payload = cfg.provider === "quickbooks"
        ? quickbooksItemPayload(item.item_code, item.name) : xeroItemPayload(item.item_code, item.name);
      const res = await accountingRequest(cfg, cred, url, "POST", payload);
      if (!res || !ok2xx(res.status)) {
        throw new Error(`${cfg.provider} create ${item.item_code} answered ${res?.status ?? "unreachable"}`);
      }
      out.pushed += 1;
    } catch (e) {
      out.failed += 1;
      out.errors.push(e instanceof Error ? e.message : "push failed");
    }
  }
  return out;
}

/** Create one invoice from an invoice-shaped sync payload; null on success. */
export async function createAccountingInvoice(
  cfg: ErpNativeConfig, payload: Record<string, unknown>, cred?: ErpCredential,
): Promise<string | null> {
  const amount = typeof payload.amount === "number" && Number.isFinite(payload.amount) && payload.amount > 0
    ? payload.amount : null;
  const customerId = typeof payload.customer_id === "string" ? payload.customer_id
    : typeof payload.contact_id === "string" ? payload.contact_id : null;
  if (!amount || !customerId) {
    return `${cfg.provider} invoice sync needs customer_id/contact_id and a positive amount.`;
  }
  try {
    const url = cfg.provider === "quickbooks"
      ? quickbooksCreateUrl(cfg.quickbooksRealmId ?? "", "invoice") : xeroEntityUrl("invoice");
    const body = cfg.provider === "quickbooks"
      ? quickbooksInvoicePayload({
          customerId, amount,
          itemId: typeof payload.item_id === "string" ? payload.item_id : undefined,
          docNumber: typeof payload.doc_number === "string" ? payload.doc_number : undefined,
          description: typeof payload.description === "string" ? payload.description : undefined,
        })
      : xeroInvoicePayload({
          contactId: customerId, amount,
          accountCode: typeof payload.account_code === "string" ? payload.account_code : undefined,
          invoiceNumber: typeof payload.doc_number === "string" ? payload.doc_number : undefined,
          description: typeof payload.description === "string" ? payload.description : undefined,
        });
    const res = await accountingRequest(cfg, cred, url, "POST", body);
    return res && ok2xx(res.status) ? null
      : `${cfg.provider} invoice create answered ${res?.status ?? "unreachable"}`;
  } catch (e) {
    return e instanceof Error ? e.message : "invoice create failed";
  }
}

/** Native upsert of mirror items, one entity call per item; failures are named, never swallowed. */
export async function pushNativeErpItems(
  cfg: ErpNativeConfig, baseUrl: string, authHeaders: Record<string, string>, items: ErpItem[],
  cred?: ErpCredential,
): Promise<NativePushResult> {
  if (cfg.provider === "dynamics" || cfg.provider === "odoo" || cfg.provider === "netsuite" || cfg.provider === "quickbooks" || cfg.provider === "xero") {
    return pushNewProvider(cfg, baseUrl, items, cred);
  }
  if (cred?.authType === "oauth2") authHeaders = await oauthHeaders(cfg, baseUrl, cred);
  const out: NativePushResult = { pushed: 0, failed: 0, errors: [] };
  const session = cfg.provider === "sap" ? await sapSession(cfg, baseUrl, authHeaders) : null;
  for (const item of items) {
    const error = cfg.provider === "sap"
      ? await pushSapItem(cfg, baseUrl, authHeaders, session!, item)
      : await pushOracleItem(cfg, baseUrl, authHeaders, item);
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
  payload: Record<string, unknown>, cred?: ErpCredential,
): Promise<string | null> {
  // Accounting adapters also create invoices from an invoice-shaped sync
  // payload (customer/contact + amount are required, never guessed).
  if ((cfg.provider === "quickbooks" || cfg.provider === "xero")
    && (payload.entity === "invoice" || payload.kind === "invoice")) {
    return createAccountingInvoice(cfg, payload, cred);
  }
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
    return `The ${cfg.provider} native adapter syncs the item master; this link payload carries no item_code.`;
  }
  const r = await pushNativeErpItems(cfg, baseUrl, authHeaders, items, cred);
  return r.failed ? r.errors[0]! : null;
}
