/**
 * Native ERP adapters: SAP S/4HANA OData and Oracle Fusion REST.
 *
 * These are real provider protocols, not the generic POST /sync contract:
 * - SAP: OData v2 (API_PRODUCT_SRV / A_Product by default) or OData v4 service
 *   paths, $metadata probe, $top/$skip paging, $filter delta reads,
 *   to_Description expansion, sap-client/sap-language, CSRF-token fetch with
 *   the session cookie, ETag/If-Match writes (PATCH existing, POST create).
 * - Oracle Fusion: /fscmRestApi/resources/<version>/itemsV2 by default,
 *   limit/offset paging, q= finder expressions, onlyData, fields selection,
 *   PATCH by ItemId (resolved through a q=ItemNumber lookup), POST create.
 *
 * Pure functions only (no I/O): the HTTP client lives in
 * integrations/erp-native-client.ts and is pinned like every other outbound
 * call. The sealed secret is presented by the caller through the saved auth
 * type and never appears in any URL, payload or result built here.
 */
import type { ErpItem, ErpProvider } from "./erp-providers";
const stripTrailingSlashes = (s: string): string => { let e = s.length; while (e > 0 && s[e - 1] === '/') e -= 1; return s.slice(0, e); };

type ErpSyncMode = "full" | "delta";
type SapOdataVersion = "v2" | "v4";

export interface ErpNativeConfig {
  provider: ErpProvider;
  /** Wire protocol actually used; only generic keeps the generic REST contract. */
  protocol: "sap_odata_v2" | "sap_odata_v4" | "oracle_fusion_rest" | "dynamics_odata" | "odoo_jsonrpc" | "netsuite_rest" | "quickbooks_online" | "xero_accounting" | "generic_rest";
  dynamicsTenantId: string | null;
  dynamicsClientId: string | null;
  dynamicsResource: string | null;
  odooDb: string | null;
  odooUser: string | null;
  netsuiteAccountId: string | null;
  netsuiteConsumerKey: string | null;
  quickbooksRealmId: string | null;
  xeroTenantId: string | null;
  accountingClientId: string | null;
  oauthTokenUrl: string | null;
  oauthClientId: string | null;
  oauthScope: string | null;
  companyCode: string | null;
  rawConfig: Record<string, unknown>;
  syncMode: ErpSyncMode;
  sapClient: string | null;
  sapLanguage: string;
  sapOdataVersion: SapOdataVersion;
  sapServicePath: string;
  sapEntitySet: string;
  oracleApiVersion: string;
  oracleOrganizationCode: string | null;
  oracleResource: string;
}

const PATH = /^\/[A-Za-z0-9/_.-]{0,300}$/;
const IDENT = /^[A-Za-z][A-Za-z0-9_]{0,80}$/;

function text(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

/** The native adapter settings the admin saved; every value is validated, unset keeps the provider default. */
export function erpNativeConfig(config: Record<string, unknown>, provider: ErpProvider): ErpNativeConfig {
  const sapOdataVersion: SapOdataVersion = config.sap_odata_version === "v4" ? "v4" : "v2";
  const sapServicePathRaw = text(config.sap_service_path);
  const sapEntitySetRaw = text(config.sap_entity_set);
  const oracleVersionRaw = text(config.oracle_api_version);
  const oracleResourceRaw = text(config.oracle_resource);
  const sapClientRaw = text(config.sap_client);
  const sapLanguageRaw = text(config.sap_language);
  return {
    provider,
    protocol: provider === "sap" ? (sapOdataVersion === "v4" ? "sap_odata_v4" : "sap_odata_v2")
      : provider === "oracle" ? "oracle_fusion_rest"
      : provider === "dynamics" ? "dynamics_odata"
      : provider === "odoo" ? "odoo_jsonrpc"
      : provider === "netsuite" ? "netsuite_rest"
      : provider === "quickbooks" ? "quickbooks_online"
      : provider === "xero" ? "xero_accounting" : "generic_rest",
    dynamicsTenantId: text(config.dynamics_tenant_id) ?? text(config.tenant_id),
    dynamicsClientId: text(config.dynamics_client_id) ?? text(config.client_id),
    dynamicsResource: text(config.dynamics_resource),
    odooDb: text(config.odoo_db),
    odooUser: text(config.odoo_user),
    netsuiteAccountId: text(config.netsuite_account_id) ?? text(config.account_id),
    netsuiteConsumerKey: text(config.netsuite_consumer_key),
    quickbooksRealmId: text(config.quickbooks_realm_id) ?? text(config.realm_id),
    xeroTenantId: text(config.xero_tenant_id) ?? text(config.tenant_id),
    accountingClientId: text(config.accounting_client_id) ?? text(config.oauth_client_id) ?? text(config.client_id),
    oauthTokenUrl: text(config.oauth_token_url),
    oauthClientId: text(config.oauth_client_id) ?? text(config.client_id),
    oauthScope: text(config.oauth_scope),
    companyCode: text(config.company_code),
    rawConfig: config,
    syncMode: config.sync_mode === "delta" ? "delta" : "full",
    sapClient: sapClientRaw && /^[0-9]{3}$/.test(sapClientRaw) ? sapClientRaw : null,
    sapLanguage: sapLanguageRaw && /^[A-Za-z]{2}(-[A-Za-z]{2})?$/.test(sapLanguageRaw) ? sapLanguageRaw.toUpperCase() : "EN",
    sapOdataVersion,
    sapServicePath: sapServicePathRaw && PATH.test(sapServicePathRaw)
      ? stripTrailingSlashes(sapServicePathRaw)
      : sapOdataVersion === "v4" ? "/sap/opu/odata4/sap/api_product/srvd_a2x/sap/product/0001" : "/sap/opu/odata/sap/API_PRODUCT_SRV",
    sapEntitySet: sapEntitySetRaw && IDENT.test(sapEntitySetRaw) ? sapEntitySetRaw : "A_Product",
    oracleApiVersion: oracleVersionRaw && /^[0-9]+(\.[0-9]+){1,4}$/.test(oracleVersionRaw) ? oracleVersionRaw : "11.13.18.05",
    oracleOrganizationCode: text(config.oracle_organization_code)?.slice(0, 60) ?? null,
    oracleResource: oracleResourceRaw && IDENT.test(oracleResourceRaw) ? oracleResourceRaw : "itemsV2",
  };
}

export function isNativeErpProvider(
  provider: ErpProvider,
): provider is "sap" | "oracle" | "dynamics" | "odoo" | "netsuite" | "quickbooks" | "xero" {
  return provider === "sap" || provider === "oracle" || provider === "dynamics"
    || provider === "odoo" || provider === "netsuite"
    || provider === "quickbooks" || provider === "xero";
}

function httpsBase(baseUrl: string): string | null {
  let u: URL;
  try { u = new URL(baseUrl); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  return `https://${u.host}${stripTrailingSlashes(u.pathname)}`;
}

function sapQuery(cfg: ErpNativeConfig, params: Record<string, string>): string {
  const q = new URLSearchParams(params);
  if (cfg.sapClient) q.set("sap-client", cfg.sapClient);
  q.set("sap-language", cfg.sapLanguage);
  return q.toString();
}

/** SAP service root: the CSRF-token fetch target (X-CSRF-Token: Fetch). */
export function sapServiceUrl(baseUrl: string, cfg: ErpNativeConfig): string | null {
  const b = httpsBase(baseUrl);
  return b ? `${b}${cfg.sapServicePath}?${sapQuery(cfg, {})}` : null;
}

/** SAP $metadata: the authenticated probe; wrong credentials answer 401/403 here. */
export function sapMetadataUrl(baseUrl: string, cfg: ErpNativeConfig): string | null {
  const b = httpsBase(baseUrl);
  return b ? `${b}${cfg.sapServicePath}/$metadata?${sapQuery(cfg, {})}` : null;
}

/**
 * One SAP product page. v2 answers { d: { results: [...] } }, v4 { value: [...] };
 * both are parsed by parseSapItems. Delta mode filters on LastChangeDateTime.
 */
export function sapItemsUrl(baseUrl: string, cfg: ErpNativeConfig, top: number, skip: number, sinceIso?: string | null): string | null {
  const b = httpsBase(baseUrl);
  if (!b) return null;
  const params: Record<string, string> = {
    $top: String(Math.max(1, Math.min(top, 500))),
    $skip: String(Math.max(0, skip)),
    $orderby: "Product",
    $select: "Product,BaseUnit,LastChangeDateTime,CreationDate",
    $expand: "to_Description",
  };
  if (cfg.sapOdataVersion === "v2") params.$format = "json";
  if (cfg.syncMode === "delta" && sinceIso) {
    params.$filter = cfg.sapOdataVersion === "v2"
      ? `LastChangeDateTime gt datetimeoffset'${sinceIso}'`
      : `LastChangeDateTime gt ${sinceIso}`;
  }
  return `${b}${cfg.sapServicePath}/${cfg.sapEntitySet}?${sapQuery(cfg, params)}`;
}

/** SAP single product: A_Product('CODE') with OData string escaping ('' doubles a quote). */
export function sapItemUrl(baseUrl: string, cfg: ErpNativeConfig, itemCode: string): string | null {
  const b = httpsBase(baseUrl);
  if (!b) return null;
  const key = encodeURIComponent(itemCode.replace(/'/g, "''"));
  return `${b}${cfg.sapServicePath}/${cfg.sapEntitySet}('${key}')?${sapQuery(cfg, cfg.sapOdataVersion === "v2" ? { $format: "json" } : {})}`;
}

/** SAP create payload (POST entity set): product plus its description in the saved language. */
export function sapCreatePayload(item: ErpItem, cfg: ErpNativeConfig): Record<string, unknown> {
  return {
    Product: item.item_code,
    BaseUnit: item.unit ?? "EA",
    to_Description: cfg.sapOdataVersion === "v2"
      ? { results: [{ Product: item.item_code, Language: cfg.sapLanguage, ProductDescription: item.name }] }
      : [{ Product: item.item_code, Language: cfg.sapLanguage, ProductDescription: item.name }],
  };
}

/** SAP update payload (PATCH entity, If-Match ETag): mutable fields only, never the key. */
export function sapUpdatePayload(item: ErpItem): Record<string, unknown> {
  return { BaseUnit: item.unit ?? "EA" };
}

/** SAP description entity URL: A_ProductDescription(Product='CODE',Language='EN'). */
export function sapDescriptionUrl(baseUrl: string, cfg: ErpNativeConfig, itemCode: string): string | null {
  const b = httpsBase(baseUrl);
  if (!b) return null;
  const key = encodeURIComponent(itemCode.replace(/'/g, "''"));
  return `${b}${cfg.sapServicePath}/A_ProductDescription(Product='${key}',Language='${cfg.sapLanguage}')?${sapQuery(cfg, cfg.sapOdataVersion === "v2" ? { $format: "json" } : {})}`;
}

/** SAP entity-set URL: the POST create target. */
export function sapEntitySetUrl(baseUrl: string, cfg: ErpNativeConfig): string | null {
  const b = httpsBase(baseUrl);
  return b ? `${b}${cfg.sapServicePath}/${cfg.sapEntitySet}?${sapQuery(cfg, {})}` : null;
}

/** SAP description entity-set URL: the POST create target when no description exists yet. */
export function sapDescriptionSetUrl(baseUrl: string, cfg: ErpNativeConfig): string | null {
  const b = httpsBase(baseUrl);
  return b ? `${b}${cfg.sapServicePath}/A_ProductDescription?${sapQuery(cfg, {})}` : null;
}

export function sapDescriptionPayload(item: ErpItem, cfg: ErpNativeConfig): Record<string, unknown> {
  return { Product: item.item_code, Language: cfg.sapLanguage, ProductDescription: item.name };
}

function rowsOf(payload: unknown): Record<string, unknown>[] {
  if (typeof payload !== "object" || payload === null) return [];
  const p = payload as Record<string, unknown>;
  const d = p.d as Record<string, unknown> | undefined;
  const list = Array.isArray(p.value) ? p.value
    : d && Array.isArray(d.results) ? d.results
    : Array.isArray(p.items) ? p.items
    : d && typeof d === "object" ? [d]
    : [];
  return list.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x));
}

function str(v: unknown): string | null {
  if (typeof v === "string") return v.trim() === "" ? null : v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

function isoOf(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  // OData v2 JSON dates arrive as /Date(1699999999000)/.
  const m = /^\/Date\((-?[0-9]+)(?:[+-][0-9]{4})?\)\/$/.exec(s);
  const d = m ? new Date(Number(m[1])) : new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** SAP product page (v2 d.results or v4 value) to mirror rows; description from to_Description. */
export function parseSapItems(payload: unknown, cfg: ErpNativeConfig): ErpItem[] {
  const out: ErpItem[] = [];
  for (const row of rowsOf(payload)) {
    const code = str(row.Product);
    if (!code) continue;
    const descRows = rowsOf({ value: Array.isArray(row.to_Description) ? row.to_Description : undefined, d: row.to_Description });
    const desc = descRows.find((r) => str(r.Language)?.toUpperCase() === cfg.sapLanguage) ?? descRows[0];
    const name = str(row.ProductDescription) ?? (desc ? str(desc.ProductDescription) : null) ?? code;
    const updated = isoOf(row.LastChangeDateTime) ?? isoOf(row.CreationDate) ?? new Date(0).toISOString();
    out.push({
      item_code: code.slice(0, 60),
      name: name.slice(0, 500),
      unit: (str(row.BaseUnit) ?? "").slice(0, 40) || null,
      quantity_on_hand: null,
      erp_updated_at: updated,
    });
  }
  return out;
}

/** Oracle Fusion REST collection root for the saved resource. */
export function oracleCollectionUrl(baseUrl: string, cfg: ErpNativeConfig): string | null {
  const b = httpsBase(baseUrl);
  return b ? `${b}/fscmRestApi/resources/${cfg.oracleApiVersion}/${cfg.oracleResource}` : null;
}

function oracleQ(cfg: ErpNativeConfig, sinceIso?: string | null, itemNumber?: string): string | null {
  const parts: string[] = [];
  if (cfg.oracleOrganizationCode) parts.push(`OrganizationCode='${cfg.oracleOrganizationCode.replace(/'/g, "''")}'`);
  if (itemNumber) parts.push(`ItemNumber='${itemNumber.replace(/'/g, "''")}'`);
  if (cfg.syncMode === "delta" && sinceIso) parts.push(`LastUpdateDate>${sinceIso}`);
  return parts.length ? parts.join(" AND ") : null;
}

/** One Oracle items page: limit/offset paging, q= finder, onlyData, field selection. */
export function oracleItemsUrl(baseUrl: string, cfg: ErpNativeConfig, limit: number, offset: number, sinceIso?: string | null): string | null {
  const root = oracleCollectionUrl(baseUrl, cfg);
  if (!root) return null;
  const q = new URLSearchParams({
    limit: String(Math.max(1, Math.min(limit, 500))),
    offset: String(Math.max(0, offset)),
    onlyData: "true",
    fields: "ItemId,ItemNumber,ItemDescription,PrimaryUOMValue,PrimaryUOMCode,OrganizationCode,BusinessUnitId,LastUpdateDate",
    orderBy: "ItemNumber:asc",
  });
  const finder = oracleQ(cfg, sinceIso);
  if (finder) q.set("q", finder);
  return `${root}?${q.toString()}`;
}

/** Oracle lookup of one item by number (resolves the ItemId a PATCH needs). */
export function oracleItemLookupUrl(baseUrl: string, cfg: ErpNativeConfig, itemCode: string): string | null {
  const root = oracleCollectionUrl(baseUrl, cfg);
  if (!root) return null;
  const q = new URLSearchParams({ limit: "1", onlyData: "true", fields: "ItemId,ItemNumber,OrganizationCode" });
  const finder = oracleQ(cfg, null, itemCode);
  if (finder) q.set("q", finder);
  return `${root}?${q.toString()}`;
}

/** Oracle single item: PATCH target /itemsV2/{ItemId}. */
export function oracleItemUrl(baseUrl: string, cfg: ErpNativeConfig, itemId: string): string | null {
  const root = oracleCollectionUrl(baseUrl, cfg);
  if (!root || !/^[A-Za-z0-9_-]{1,80}$/.test(itemId)) return null;
  return `${root}/${encodeURIComponent(itemId)}`;
}

/** Oracle create payload (POST collection). */
export function oracleCreatePayload(item: ErpItem, cfg: ErpNativeConfig): Record<string, unknown> {
  return {
    ItemNumber: item.item_code,
    ItemDescription: item.name,
    PrimaryUOMValue: item.unit ?? "Each",
    ...(cfg.oracleOrganizationCode ? { OrganizationCode: cfg.oracleOrganizationCode } : {}),
  };
}

/** Oracle update payload (PATCH item): mutable fields only. */
export function oracleUpdatePayload(item: ErpItem): Record<string, unknown> {
  return { ItemDescription: item.name, PrimaryUOMValue: item.unit ?? "Each" };
}

/** Oracle items page ({ items: [...] }) to mirror rows. */
export function parseOracleItems(payload: unknown): ErpItem[] {
  const out: ErpItem[] = [];
  for (const row of rowsOf(payload)) {
    const code = str(row.ItemNumber);
    if (!code) continue;
    out.push({
      item_code: code.slice(0, 60),
      name: (str(row.ItemDescription) ?? code).slice(0, 500),
      unit: (str(row.PrimaryUOMValue) ?? str(row.PrimaryUOMCode) ?? "").slice(0, 40) || null,
      quantity_on_hand: null,
      erp_updated_at: isoOf(row.LastUpdateDate) ?? new Date(0).toISOString(),
    });
  }
  return out;
}

/** The ItemId of the first row of an Oracle lookup answer, or null when the item does not exist yet. */
export function oracleItemIdOf(payload: unknown): string | null {
  const row = rowsOf(payload)[0];
  return row ? str(row.ItemId) : null;
}

export type ErpTestStatus = "ok" | "auth_failed" | "not_configured" | "unreachable" | "provider_error";

/** Classify a native probe answer: 401/403 is a rejected credential, never a pass. */
export function classifyErpProbe(httpStatus: number | null): { status: ErpTestStatus; ok: boolean; detail: string } {
  if (httpStatus === null) return { status: "unreachable", ok: false, detail: "The ERP could not be reached (DNS, TLS or timeout)." };
  if (httpStatus >= 200 && httpStatus < 300) return { status: "ok", ok: true, detail: "The ERP accepted the stored credential." };
  if (httpStatus === 401 || httpStatus === 403) return { status: "auth_failed", ok: false, detail: "The ERP rejected the stored credential. Check the secret, then test again." };
  return { status: "provider_error", ok: false, detail: `The ERP answered ${httpStatus}.` };
}

export interface ErpHealthInput {
  enabled: boolean;
  configured: boolean;
  lastRunOutcome: string | null;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
}

/** Connector health from the recorded runs: off / not_configured / healthy / degraded / failing / unknown. */
export function erpHealth(h: ErpHealthInput): { state: string; last_sync_at: string | null; last_success_at: string | null; last_error: string | null; consecutive_failures: number } {
  const state = !h.configured ? "not_configured"
    : !h.enabled ? "off"
    : h.lastRunOutcome === "ok" ? "healthy"
    : h.lastRunOutcome === "failed" ? (h.consecutiveFailures >= 3 ? "failing" : "degraded")
    : "unknown";
  return {
    state,
    last_sync_at: h.lastRunAt,
    last_success_at: h.lastSuccessAt,
    last_error: h.lastRunOutcome === "failed" ? h.lastError : null,
    consecutive_failures: h.consecutiveFailures,
  };
}
