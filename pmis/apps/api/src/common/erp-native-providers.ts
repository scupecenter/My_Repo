/**
 * CON-12: Dynamics 365, Odoo and NetSuite are real native ERP adapters,
 * not labels over the generic client; SAP/Oracle gain OAuth too.
 * - Shared OAuth client-credentials helper (token URL, client id, sealed
 *   secret, scope, cache, exactly one renewal on refusal).
 * - dynamicsAdapter: OData v4, scope `<resource>/.default`.
 * - odooAdapter: JSON-RPC authenticate + execute_kw (db, user, API key).
 * - netsuiteAdapter: SuiteTalk REST with token-based auth (OAuth 1.0
 *   HMAC-SHA256 signature, account realm).
 * - Eight mapped objects, one map screen section per object.
 * Pure builders/parsers only; HTTP lives in integrations/erp-native-client.
 */
import { createHmac, randomBytes } from 'node:crypto';

export type ErpObjectKey =
  | 'purchase_order' | 'goods_receipt' | 'invoice' | 'payment'
  | 'cost_centre' | 'project_code' | 'vendor' | 'employee';

export const ERP_OBJECT_KEYS: ErpObjectKey[] = [
  'purchase_order', 'goods_receipt', 'invoice', 'payment',
  'cost_centre', 'project_code', 'vendor', 'employee',
];

export interface ErpObjectMap {
  /** Provider entity/model/record type for this object. */
  entity: string;
  codeField: string;
  nameField: string;
}

/** Default object maps per provider; the admin overrides each on its map section. */
export const ERP_OBJECT_MAPS: Record<'dynamics' | 'odoo' | 'netsuite', Record<ErpObjectKey, ErpObjectMap>> = {
  dynamics: {
    purchase_order: { entity: 'PurchaseOrderHeadersV2', codeField: 'PurchaseOrderNumber', nameField: 'PurchaseOrderName' },
    goods_receipt: { entity: 'ProductReceiptHeaders', codeField: 'ProductReceiptNumber', nameField: 'ProductReceiptName' },
    invoice: { entity: 'VendorInvoiceHeaders', codeField: 'InvoiceNumber', nameField: 'InvoiceDescription' },
    payment: { entity: 'VendorPaymentJournalLines', codeField: 'PaymentReference', nameField: 'PaymentDescription' },
    cost_centre: { entity: 'CostCenters', codeField: 'CostCenterId', nameField: 'Name' },
    project_code: { entity: 'Projects', codeField: 'ProjectId', nameField: 'ProjectName' },
    vendor: { entity: 'VendorsV2', codeField: 'VendorAccountNumber', nameField: 'VendorName' },
    employee: { entity: 'Employees', codeField: 'PersonnelNumber', nameField: 'Name' },
  },
  odoo: {
    purchase_order: { entity: 'purchase.order', codeField: 'name', nameField: 'partner_id' },
    goods_receipt: { entity: 'stock.picking', codeField: 'name', nameField: 'origin' },
    invoice: { entity: 'account.move', codeField: 'name', nameField: 'partner_id' },
    payment: { entity: 'account.payment', codeField: 'name', nameField: 'partner_id' },
    cost_centre: { entity: 'account.analytic.account', codeField: 'code', nameField: 'name' },
    project_code: { entity: 'project.project', codeField: 'name', nameField: 'name' },
    vendor: { entity: 'res.partner', codeField: 'ref', nameField: 'name' },
    employee: { entity: 'hr.employee', codeField: 'barcode', nameField: 'name' },
  },
  netsuite: {
    purchase_order: { entity: 'purchaseOrder', codeField: 'tranId', nameField: 'memo' },
    goods_receipt: { entity: 'itemReceipt', codeField: 'tranId', nameField: 'memo' },
    invoice: { entity: 'vendorBill', codeField: 'tranId', nameField: 'memo' },
    payment: { entity: 'vendorPayment', codeField: 'tranId', nameField: 'memo' },
    cost_centre: { entity: 'department', codeField: 'externalId', nameField: 'name' },
    project_code: { entity: 'job', codeField: 'entityId', nameField: 'companyName' },
    vendor: { entity: 'vendor', codeField: 'entityId', nameField: 'companyName' },
    employee: { entity: 'employee', codeField: 'entityId', nameField: 'entityId' },
  },
};

const IDENT = /^[A-Za-z][A-Za-z0-9_.]{0,80}$/;

/** One object map from Settings text `entity:codeField:nameField`, else the provider default. */
export function erpObjectMap(
  provider: 'dynamics' | 'odoo' | 'netsuite',
  key: ErpObjectKey,
  config: Record<string, unknown>,
): ErpObjectMap {
  const raw = config[`erp_object_${key}`];
  if (typeof raw === 'string') {
    const [entity, codeField, nameField] = raw.split(':').map((s) => s.trim());
    if (entity && codeField && nameField && IDENT.test(entity) && IDENT.test(codeField) && IDENT.test(nameField)) {
      return { entity, codeField, nameField };
    }
  }
  return ERP_OBJECT_MAPS[provider][key];
}

/* ---------------- shared OAuth client-credentials ---------------- */

export interface OAuthClientConfig {
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  scope: string;
}

export function oauthTokenRequest(cfg: OAuthClientConfig): { url: string; body: string } {
  return {
    url: cfg.tokenUrl,
    body: new URLSearchParams({
      grant_type: 'client_credentials', client_id: cfg.clientId,
      client_secret: cfg.clientSecret, scope: cfg.scope,
    }).toString(),
  };
}

/** Dynamics scope is always `<resource>/.default`; SAP/Oracle take the saved scope. */
export function dynamicsOAuth(tenantId: string, clientId: string, clientSecret: string, resource: string): OAuthClientConfig {
  const res = resource.replace(/\/+$/, '');
  return {
    tokenUrl: `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
    clientId, clientSecret, scope: `${res}/.default`,
  };
}

export class OAuthTokenCache {
  private token: string | null = null;
  private expiresAt = 0;
  private renewals = 0;
  private fetchFn: (cfg: OAuthClientConfig) => Promise<{ access_token: string; expires_in?: number }>;
  constructor(fetchFn: (cfg: OAuthClientConfig) => Promise<{ access_token: string; expires_in?: number }>) {
    this.fetchFn = fetchFn;
  }
  async get(cfg: OAuthClientConfig, forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.token && Date.now() < this.expiresAt - 30_000) return this.token;
    if (forceRefresh) {
      this.renewals += 1;
      if (this.renewals > 1) throw new Error('oauth token renewal already used once');
    }
    const r = await this.fetchFn(cfg);
    if (!r.access_token) throw new Error('oauth: no access token in the answer');
    this.token = r.access_token;
    this.expiresAt = Date.now() + Math.max(60, r.expires_in ?? 3600) * 1000;
    return this.token;
  }
}

/** Sealed secret: plain text, or a JSON envelope of named parts. */
export function parseErpSecret(secret: string): Record<string, string> {
  const s = secret.trim();
  if (s.startsWith('{')) {
    try {
      const j = JSON.parse(s) as Record<string, unknown>;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(j)) if (typeof v === 'string') out[k] = v;
      return out;
    } catch { return { secret: s }; }
  }
  return { secret: s };
}

/* ---------------- Dynamics OData ---------------- */

export function dynamicsItemsUrl(baseUrl: string, entity: string, top: number, company?: string | null): string {
  const base = baseUrl.replace(/\/+$/, '');
  const q = new URLSearchParams({ $top: String(top), $count: 'true' });
  if (company) q.set('$filter', `dataAreaId eq '${company.replace(/'/g, "''")}'`);
  return `${base}/data/${entity}?${q.toString()}`;
}

export function dynamicsCreatePayload(map: ErpObjectMap, code: string, name: string, company?: string | null): Record<string, unknown> {
  return { [map.codeField]: code, [map.nameField]: name, ...(company ? { dataAreaId: company } : {}) };
}

export function parseDynamicsRows(json: unknown): Record<string, unknown>[] {
  const v = (json as { value?: unknown } | null)?.value;
  return Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null) : [];
}

/* ---------------- Odoo JSON-RPC ---------------- */

export function odooAuthenticateCall(db: string, user: string, apiKey: string): Record<string, unknown> {
  return {
    jsonrpc: '2.0', method: 'call', id: 1,
    params: { service: 'common', method: 'authenticate', args: [db, user, apiKey, {}] },
  };
}

export function odooExecuteKwCall(
  db: string, uid: number, apiKey: string, model: string, method: string,
  args: unknown[], kwargs: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    jsonrpc: '2.0', method: 'call', id: 2,
    params: { service: 'object', method: 'execute_kw', args: [db, uid, apiKey, model, method, args, kwargs] },
  };
}

export function odooSearchReadCall(
  db: string, uid: number, apiKey: string, map: ErpObjectMap, limit: number,
): Record<string, unknown> {
  return odooExecuteKwCall(db, uid, apiKey, map.entity, 'search_read', [[]], {
    fields: [...new Set([map.codeField, map.nameField, 'write_date'])], limit,
  });
}

export function odooCreateCall(
  db: string, uid: number, apiKey: string, map: ErpObjectMap, code: string, name: string,
): Record<string, unknown> {
  return odooExecuteKwCall(db, uid, apiKey, map.entity, 'create', [{ [map.codeField]: code, [map.nameField]: name }]);
}

export function parseOdooResult(json: unknown): unknown {
  const j = json as { result?: unknown; error?: { message?: string; data?: { message?: string } } } | null;
  if (j?.error) throw new Error(`odoo: ${j.error.data?.message ?? j.error.message ?? 'json-rpc error'}`);
  return j?.result;
}

/* ---------------- NetSuite SuiteTalk REST + token auth ---------------- */

export interface NetSuiteTokenAuth {
  accountId: string;
  consumerKey: string;
  consumerSecret: string;
  tokenId: string;
  tokenSecret: string;
}

const pct = (s: string): string => encodeURIComponent(s).replace(/[!*'()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** OAuth 1.0 HMAC-SHA256 Authorization header for SuiteTalk token-based auth. */
export function netsuiteAuthHeader(
  auth: NetSuiteTokenAuth, method: string, url: string,
  nonce = randomBytes(16).toString('hex'), timestamp = Math.floor(Date.now() / 1000),
): string {
  const u = new URL(url);
  const params: Record<string, string> = {
    oauth_consumer_key: auth.consumerKey,
    oauth_nonce: nonce,
    oauth_signature_method: 'HMAC-SHA256',
    oauth_timestamp: String(timestamp),
    oauth_token: auth.tokenId,
    oauth_version: '1.0',
  };
  for (const [k, v] of u.searchParams) params[k] = v;
  const paramString = Object.keys(params).sort().map((k) => `${pct(k)}=${pct(params[k]!)}`).join('&');
  const base = `${method.toUpperCase()}&${pct(`${u.origin}${u.pathname}`)}&${pct(paramString)}`;
  const key = `${pct(auth.consumerSecret)}&${pct(auth.tokenSecret)}`;
  const signature = createHmac('sha256', key).update(base).digest('base64');
  const realm = auth.accountId.replace(/-/g, '_').toUpperCase();
  const parts = [
    `realm="${realm}"`,
    ...Object.entries({ ...params, oauth_signature: signature })
      .filter(([k]) => k.startsWith('oauth_'))
      .map(([k, v]) => `${k}="${pct(v)}"`),
  ];
  return `OAuth ${parts.join(', ')}`;
}

export function netsuiteRecordUrl(baseUrl: string, accountId: string, entity: string, limit: number): string {
  const host = baseUrl.replace(/\/+$/, '');
  const root = host.includes('suitetalk') ? host : `https://${accountId.toLowerCase().replace(/_/g, '-')}.suitetalk.api.netsuite.com`;
  return `${root}/services/rest/record/v1/${entity}?limit=${limit}`;
}

export function parseNetSuiteRows(json: unknown): Record<string, unknown>[] {
  const items = (json as { items?: unknown } | null)?.items;
  return Array.isArray(items) ? items.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null) : [];
}
