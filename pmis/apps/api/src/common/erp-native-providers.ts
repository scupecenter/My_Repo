/**
 * CON-12: Dynamics 365, Odoo and NetSuite are real native ERP adapters,
 * not labels over the generic client; SAP/Oracle gain OAuth too.
 * - Shared OAuth client-credentials helper (token URL, client id, sealed
 *   secret, scope, cache, exactly one renewal on refusal).
 * - dynamicsAdapter: OData v4, scope `<resource>/.default`.
 * - odooAdapter: JSON-RPC authenticate + execute_kw (db, user, API key).
 * - netsuiteAdapter: SuiteTalk REST with token-based auth (OAuth 1.0
 *   HMAC-SHA256 signature, account realm).
 * - quickbooksAdapter: QuickBooks Online Accounting API v3 (OAuth2 refresh
 *   token, realm/company id, query + invoice/account/item entities).
 * - xeroAdapter: Xero Accounting API (OAuth2 refresh token, tenant id header,
 *   Invoices/Accounts/Items entities).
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
export const ERP_OBJECT_MAPS: Record<'dynamics' | 'odoo' | 'netsuite' | 'quickbooks' | 'xero', Record<ErpObjectKey, ErpObjectMap>> = {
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
  quickbooks: {
    purchase_order: { entity: 'PurchaseOrder', codeField: 'DocNumber', nameField: 'PrivateNote' },
    goods_receipt: { entity: 'ItemReceipt', codeField: 'DocNumber', nameField: 'PrivateNote' },
    invoice: { entity: 'Invoice', codeField: 'DocNumber', nameField: 'CustomerRef' },
    payment: { entity: 'Payment', codeField: 'DocNumber', nameField: 'CustomerRef' },
    cost_centre: { entity: 'Department', codeField: 'Name', nameField: 'Name' },
    project_code: { entity: 'Project', codeField: 'Name', nameField: 'Name' },
    vendor: { entity: 'Vendor', codeField: 'DisplayName', nameField: 'DisplayName' },
    employee: { entity: 'Employee', codeField: 'DisplayName', nameField: 'DisplayName' },
  },
  xero: {
    purchase_order: { entity: 'PurchaseOrders', codeField: 'PurchaseOrderNumber', nameField: 'Reference' },
    goods_receipt: { entity: 'Invoices', codeField: 'InvoiceNumber', nameField: 'Reference' },
    invoice: { entity: 'Invoices', codeField: 'InvoiceNumber', nameField: 'Reference' },
    payment: { entity: 'Payments', codeField: 'Reference', nameField: 'Reference' },
    cost_centre: { entity: 'TrackingCategories', codeField: 'Name', nameField: 'Name' },
    project_code: { entity: 'Projects', codeField: 'Name', nameField: 'Name' },
    vendor: { entity: 'Contacts', codeField: 'ContactNumber', nameField: 'Name' },
    employee: { entity: 'Employees', codeField: 'FirstName', nameField: 'LastName' },
  },
};

const IDENT = /^[A-Za-z][A-Za-z0-9_.]{0,80}$/;

/** One object map from Settings text `entity:codeField:nameField`, else the provider default. */
export function erpObjectMap(
  provider: 'dynamics' | 'odoo' | 'netsuite' | 'quickbooks' | 'xero',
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
    } catch (e) {
      // A '{'-led sealed value is an envelope; malformed JSON is a broken
      // envelope, never a plain secret to present to the provider.
      throw new Error(`sealed ERP secret envelope is not valid JSON: ${e instanceof Error ? e.message : 'parse failed'}`, { cause: e });
    }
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

/* ---------------- QuickBooks Online + Xero (connectors69 row 46) ----------------
 * Both are OAuth2 refresh-token providers: the admin seals
 * {client_secret, refresh_token} (client_id + realm/tenant are Settings
 * config), the client exchanges the refresh token at the fixed provider
 * token host, and every entity call carries the access token. Hosts are
 * fixed provider hosts, never an admin-entered URL, so the pinned
 * transport cannot be pointed elsewhere. */

export const QUICKBOOKS_HOSTS = {
  token: 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer',
  api: 'https://quickbooks.api.intuit.com/v3/company',
} as const;

export const XERO_HOSTS = {
  token: 'https://identity.xero.com/connect/token',
  api: 'https://api.xero.com/api.xro/2.0',
} as const;

/** Refresh-token exchange body; client credentials ride Basic auth (Intuit/Xero contract). */
export function refreshTokenRequest(
  provider: 'quickbooks' | 'xero', clientId: string, clientSecret: string, refreshToken: string,
): { url: string; body: string; headers: Record<string, string> } {
  return {
    url: provider === 'quickbooks' ? QUICKBOOKS_HOSTS.token : XERO_HOSTS.token,
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }).toString(),
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
      authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64')}`,
    },
  };
}

const realmOf = (realmId: string): string => {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(realmId)) throw new Error('quickbooks realm/company id is required');
  return encodeURIComponent(realmId);
};

/** QuickBooks companyinfo: the authenticated probe entity. */
export function quickbooksCompanyUrl(realmId: string): string {
  return `${QUICKBOOKS_HOSTS.api}/${realmOf(realmId)}/companyinfo/${realmOf(realmId)}?minorversion=65`;
}

export type AccountingEntity = 'invoice' | 'account' | 'item';

/** QuickBooks query read of one entity (Invoice/Account/Item), bounded page. */
export function quickbooksQueryUrl(realmId: string, entity: AccountingEntity, max: number): string {
  const name = entity === 'invoice' ? 'Invoice' : entity === 'account' ? 'Account' : 'Item';
  const q = `SELECT * FROM ${name} STARTPOSITION 1 MAXRESULTS ${Math.max(1, Math.min(max, 500))}`;
  return `${QUICKBOOKS_HOSTS.api}/${realmOf(realmId)}/query?query=${encodeURIComponent(q)}&minorversion=65`;
}

/** QuickBooks create endpoint for one entity (POST invoice/item/account). */
export function quickbooksCreateUrl(realmId: string, entity: AccountingEntity): string {
  return `${QUICKBOOKS_HOSTS.api}/${realmOf(realmId)}/${entity}?minorversion=65`;
}

export function parseQuickbooksRows(json: unknown, entity: AccountingEntity): Record<string, unknown>[] {
  const name = entity === 'invoice' ? 'Invoice' : entity === 'account' ? 'Account' : 'Item';
  const qr = (json as { QueryResponse?: Record<string, unknown> } | null)?.QueryResponse;
  const list = qr?.[name];
  return Array.isArray(list)
    ? list.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x))
    : [];
}

/** QuickBooks Item create payload from one mirror item. */
export function quickbooksItemPayload(code: string, name: string): Record<string, unknown> {
  return { Name: name.slice(0, 100), Sku: code.slice(0, 100), Type: 'NonInventory', TrackQtyOnHand: false };
}

/** QuickBooks Invoice create payload; customer + amount come from the sync payload, never guessed. */
export function quickbooksInvoicePayload(input: {
  customerId: string; amount: number; itemId?: string; docNumber?: string; description?: string;
}): Record<string, unknown> {
  return {
    ...(input.docNumber ? { DocNumber: input.docNumber.slice(0, 21) } : {}),
    CustomerRef: { value: input.customerId },
    Line: [{
      Amount: input.amount, DetailType: 'SalesItemLineDetail',
      ...(input.description ? { Description: input.description.slice(0, 4000) } : {}),
      SalesItemLineDetail: { ItemRef: { value: input.itemId ?? '1' }, Qty: 1, UnitPrice: input.amount },
    }],
  };
}

/** Xero organisation: the authenticated probe entity. */
export function xeroOrganisationUrl(): string {
  return `${XERO_HOSTS.api}/Organisation`;
}

/** Xero read of one entity collection (Invoices/Accounts/Items). */
export function xeroEntityUrl(entity: AccountingEntity): string {
  const name = entity === 'invoice' ? 'Invoices' : entity === 'account' ? 'Accounts' : 'Items';
  return `${XERO_HOSTS.api}/${name}`;
}

export function parseXeroRows(json: unknown, entity: AccountingEntity): Record<string, unknown>[] {
  const name = entity === 'invoice' ? 'Invoices' : entity === 'account' ? 'Accounts' : 'Items';
  const list = (json as Record<string, unknown> | null)?.[name];
  return Array.isArray(list)
    ? list.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x))
    : [];
}

/** Xero Item create payload from one mirror item. */
export function xeroItemPayload(code: string, name: string): Record<string, unknown> {
  return { Items: [{ Code: code.slice(0, 30), Name: name.slice(0, 50), IsTrackedAsInventory: false }] };
}

/** Xero Invoice create payload; contact + amount come from the sync payload, never guessed. */
export function xeroInvoicePayload(input: {
  contactId: string; amount: number; accountCode?: string; invoiceNumber?: string; description?: string;
}): Record<string, unknown> {
  return {
    Invoices: [{
      Type: 'ACCREC',
      Contact: { ContactID: input.contactId },
      ...(input.invoiceNumber ? { InvoiceNumber: input.invoiceNumber.slice(0, 255) } : {}),
      LineItems: [{
        Description: (input.description ?? 'Invoice').slice(0, 4000),
        Quantity: 1, UnitAmount: input.amount,
        AccountCode: input.accountCode ?? '200',
      }],
    }],
  };
}
