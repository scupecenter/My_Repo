import { createHmac } from 'node:crypto';

/**
 * Native ServiceNow / Zendesk ticket adapters (package 54, CON-03 completion), inside the
 * central integration framework: the connection, sealed secret, test gate
 * and delete lifecycle are the framework's; this module only speaks each
 * provider's own ticket API. Pure request building and payload mapping so
 * pagination, field mapping (incl. custom fields) and conflict policy are
 * unit-proven without a network. Secrets travel in the Authorization
 * header only, never in a body or log.
 */
type Json = Record<string, unknown>;
const obj = (v: unknown): Json =>
  (typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {}) as Json;
const arr = (v: unknown): Json[] =>
  (Array.isArray(v) ? v.filter((e) => typeof e === 'object' && e !== null) : []) as Json[];
const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

export type ItsmProvider = 'servicenow' | 'zendesk';
export interface ItsmFieldMapEntry { source: string; target: string; required?: boolean }
export interface ItsmConfig {
  provider: ItsmProvider;
  base_url: string;
  username: string;
  auth_type: 'basic' | 'oauth' | 'bearer';
  table_name: string;
  direction: 'two_way' | 'inbound' | 'outbound';
  conflict_policy: 'manual' | 'external_wins' | 'local_wins';
  page_size: number;
  field_map: ItsmFieldMapEntry[];
}

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

export function normaliseItsmConfig(provider: string, raw: Json): ItsmConfig {
  if (provider !== 'servicenow' && provider !== 'zendesk') {
    throw new Error(`Unknown ITSM provider ${provider}.`);
  }
  const baseUrl = str(raw.base_url).replace(/\/$/, '');
  let url: URL;
  try { url = new URL(baseUrl); } catch { throw new Error('An https base URL is required.'); }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('An https base URL without credentials is required.');
  }
  const table = str(raw.table_name) || 'incident';
  if (!/^[a-z][a-z0-9_]{0,60}$/.test(table)) throw new Error('Invalid ServiceNow table name.');
  const direction = ['two_way', 'inbound', 'outbound'].includes(str(raw.direction))
    ? str(raw.direction) as ItsmConfig['direction'] : 'two_way';
  const conflict = ['manual', 'external_wins', 'local_wins'].includes(str(raw.conflict_policy))
    ? str(raw.conflict_policy) as ItsmConfig['conflict_policy'] : 'manual';
  const pageSize = Number(raw.page_size ?? 100);
  const fieldMap: ItsmFieldMapEntry[] = [];
  for (const e of arr(raw.field_map)) {
    const source = str(e.source); const target = str(e.target);
    if (!/^[A-Za-z][A-Za-z0-9_.-]{0,119}$/.test(source)
      || !/^[a-z][a-z0-9_.-]{0,119}$/.test(target)
      || FORBIDDEN.has(source) || FORBIDDEN.has(target)) {
      throw new Error('Invalid field map entry.');
    }
    fieldMap.push({ source, target, required: e.required === true });
  }
  const authType = ['basic', 'oauth', 'bearer'].includes(str(raw.auth_type))
    ? str(raw.auth_type) as ItsmConfig['auth_type']
    : (str(raw.username) ? 'basic' : 'bearer');
  return {
    provider, base_url: baseUrl, username: str(raw.username), auth_type: authType, table_name: table,
    direction, conflict_policy: conflict,
    page_size: Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 500 ? pageSize : 100,
    field_map: fieldMap,
  };
}

/**
 * Binds the exact config AND the sealed secret the test gate proved: an
 * HMAC keyed by the secret over the config shape, so rotating the secret
 * (or editing any config field) changes the fingerprint and re-arms the
 * gate. The secret itself never appears in the fingerprint or any log.
 */
export function itsmFingerprint(cfg: ItsmConfig, secret: string): string {
  if (!secret) throw new Error('A sealed secret is required to bind the ITSM fingerprint.');
  return createHmac('sha256', secret).update(JSON.stringify({
    p: cfg.provider, b: cfg.base_url, u: cfg.username, t: cfg.table_name,
    d: cfg.direction, c: cfg.conflict_policy, f: cfg.field_map,
  }), 'utf8').digest('hex').slice(0, 32);
}

/**
 * Point 4 gate for every use door: a successful native Test Connection,
 * fresh within the configured window, bound to this exact config
 * fingerprint. A config edit after the test changes the fingerprint and
 * re-arms the gate; a stale or failed test never authorises use.
 */
export function itsmTestGate(cfg: ItsmConfig, secret: string,
  listed: { last_test_status?: unknown; last_test_at?: unknown; last_test_detail?: unknown },
  now: Date = new Date(), maxAgeHours = 24): { ok: boolean; detail: string } {
  if (listed.last_test_status !== 'ok') {
    return { ok: false, detail: 'Run Test Connection and pass it before using this connection.' };
  }
  const at = typeof listed.last_test_at === 'string' ? new Date(listed.last_test_at) : null;
  if (!at || Number.isNaN(at.getTime()) || now.getTime() - at.getTime() > maxAgeHours * 3_600_000) {
    return { ok: false, detail: 'The last successful Test Connection is stale; run it again before using this connection.' };
  }
  const detail = typeof listed.last_test_detail === 'string' ? listed.last_test_detail : '';
  if (!secret || !detail.includes(itsmFingerprint(cfg, secret))) {
    return { ok: false, detail: 'The settings or sealed secret changed after the last Test Connection; test this exact configuration again before using it.' };
  }
  return { ok: true, detail: 'Fresh native Test Connection bound to this configuration.' };
}

/** Idempotency/dedupe key for one outbound delivery (never a secret). */
export function itsmDeliveryKey(provider: ItsmProvider, action: string, externalId: string): string {
  return `itsm:${provider}:${action}:${externalId || 'new'}`;
}

export interface ItsmRequest { url: string; method: string; headers: Record<string, string>; body?: string }

function authHeader(cfg: ItsmConfig, secret: string): string {
  // CON-03 auth types: basic (ServiceNow user:password, Zendesk
  // email/token:api_token), oauth/bearer (sealed access token).
  if (cfg.auth_type === 'oauth' || cfg.auth_type === 'bearer' || !cfg.username) {
    return `Bearer ${secret}`;
  }
  const user = cfg.provider === 'zendesk' && !cfg.username.endsWith('/token')
    ? `${cfg.username}/token` : cfg.username;
  return `Basic ${Buffer.from(`${user}:${secret}`, 'utf8').toString('base64')}`;
}

export function buildItsmRequest(cfg: ItsmConfig, secret: string,
  action: 'test' | 'list' | 'create' | 'update' | 'close',
  opts: { offset?: number; cursor?: string; external_id?: string; title?: string; body?: string; state?: string; custom?: Record<string, unknown> }): ItsmRequest {
  const headers: Record<string, string> = {
    Authorization: authHeader(cfg, secret),
    Accept: 'application/json', 'Content-Type': 'application/json',
  };
  if (cfg.provider === 'servicenow') {
    const table = `/api/now/table/${cfg.table_name}`;
    if (action === 'test') return { url: `${cfg.base_url}${table}?sysparm_limit=1`, method: 'GET', headers };
    if (action === 'list') {
      // CON-03 incremental pull: sys_updated_on cursor, oldest first.
      const q = opts.cursor
        ? `sys_updated_on>${opts.cursor}^ORDERBYsys_updated_on`
        : 'ORDERBYsys_updated_on';
      return { url: `${cfg.base_url}${table}?sysparm_limit=${cfg.page_size}&sysparm_offset=${opts.offset ?? 0}&sysparm_query=${encodeURIComponent(q)}`,
        method: 'GET', headers };
    }
    const mapped: Record<string, unknown> = {};
    for (const e of cfg.field_map) {
      const v = opts.custom?.[e.target];
      if (v !== undefined && !FORBIDDEN.has(e.source)) mapped[e.source] = v;
    }
    if (action === 'create') {
      return { url: `${cfg.base_url}${table}`, method: 'POST', headers,
        body: JSON.stringify({ short_description: opts.title ?? '', description: opts.body ?? '', ...mapped }) };
    }
    const id = encodeURIComponent(opts.external_id ?? '');
    const state = action === 'close' ? '7' : opts.state === 'resolved' ? '6' : '2';
    return { url: `${cfg.base_url}${table}/${id}`, method: 'PATCH', headers,
      body: JSON.stringify({ state, ...(opts.title ? { short_description: opts.title } : {}), ...mapped }) };
  }
  if (action === 'test') return { url: `${cfg.base_url}/api/v2/users/me`, method: 'GET', headers };
  if (action === 'list') {
    const q = new URLSearchParams({ query: 'type:ticket', 'page[size]': String(cfg.page_size) });
    if (opts.cursor) q.set('page[after]', opts.cursor);
    return { url: `${cfg.base_url}/api/v2/search/export?${q.toString()}`, method: 'GET', headers };
  }
  const customFields = cfg.field_map
    .filter((e) => opts.custom?.[e.target] !== undefined && /^custom_field_\d+$/.test(e.source))
    .map((e) => ({ id: Number(e.source.slice('custom_field_'.length)), value: opts.custom![e.target] }));
  if (action === 'create') {
    return { url: `${cfg.base_url}/api/v2/tickets`, method: 'POST', headers,
      body: JSON.stringify({ ticket: { subject: opts.title ?? '', comment: { body: opts.body ?? '' },
        ...(customFields.length ? { custom_fields: customFields } : {}) } }) };
  }
  const id = encodeURIComponent(opts.external_id ?? '');
  const status = action === 'close' ? 'closed' : opts.state === 'resolved' ? 'solved' : 'open';
  return { url: `${cfg.base_url}/api/v2/tickets/${id}`, method: 'PUT', headers,
    body: JSON.stringify({ ticket: { status, ...(opts.title ? { subject: opts.title } : {}), ...(customFields.length ? { custom_fields: customFields } : {}) } }) };
}

export interface ItsmTicket {
  external_id: string; title: string; body: string;
  state: 'sent' | 'in_progress' | 'resolved' | 'closed';
  priority: 'P1' | 'P2' | 'P3' | 'P4';
  raw: Json;
}

export function parseItsmPage(provider: ItsmProvider, payload: Json, pageSize: number, offset = 0):
  { items: ItsmTicket[]; next_offset: number | null; next_cursor: string | null } {
  if (provider === 'servicenow') {
    const items = arr(payload.result).map((r) => ({
      external_id: str(r.sys_id),
      title: str(r.short_description) || 'ServiceNow incident',
      body: str(r.description) || str(r.short_description),
      state: (str(r.state) === '7' ? 'closed' : str(r.state) === '6' ? 'resolved'
        : str(r.state) === '2' ? 'in_progress' : 'sent') as ItsmTicket['state'],
      priority: (str(r.urgency) === '1' ? 'P1' : str(r.urgency) === '2' ? 'P2' : 'P3') as ItsmTicket['priority'],
      raw: r,
    })).filter((t) => t.external_id);
    return { items, next_offset: items.length >= pageSize ? offset + items.length : null, next_cursor: null };
  }
  const items = arr(payload.tickets ?? payload.results).map((r) => ({
    external_id: str(r.id),
    title: str(r.subject) || 'Zendesk ticket',
    body: str(r.description) || str(obj(r.comment).body) || str(r.subject),
    state: (str(r.status) === 'closed' ? 'closed' : str(r.status) === 'solved' ? 'resolved'
      : str(r.status) === 'open' || str(r.status) === 'pending' ? 'in_progress' : 'sent') as ItsmTicket['state'],
    priority: (str(r.priority) === 'urgent' ? 'P1' : str(r.priority) === 'high' ? 'P2'
      : str(r.priority) === 'low' ? 'P4' : 'P3') as ItsmTicket['priority'],
    raw: r,
  })).filter((t) => t.external_id);
  const meta = obj(payload.meta);
  const cursor = meta.has_more === true ? str(meta.after_cursor) : '';
  return { items, next_offset: null, next_cursor: cursor || null };
}

/** Apply the field map (incl. Zendesk custom_fields) to one inbound ticket. */
export function mapItsmInbound(cfg: ItsmConfig, ticket: ItsmTicket):
  { ticket: ItsmTicket; custom: Record<string, unknown> } {
  const customFields = new Map<string, unknown>();
  for (const cf of arr(ticket.raw.custom_fields)) {
    customFields.set(`custom_field_${str(cf.id)}`, cf.value);
  }
  const entries = new Map<string, unknown>();
  for (const e of cfg.field_map) {
    const v = customFields.has(e.source) ? customFields.get(e.source) : ticket.raw[e.source];
    if (v === undefined || v === null || v === '') {
      if (e.required) throw new Error(`Required source field is missing: ${e.source}`);
      continue;
    }
    if (!FORBIDDEN.has(e.target)) entries.set(e.target, v);
  }
  return { ticket, custom: Object.fromEntries(entries) };
}

/** Conflict decision for an inbound update against the local ticket. */
export function itsmConflictDecision(policy: ItsmConfig['conflict_policy'],
  localUpdatedAt: string | null, externalUpdatedAt: string | null): 'apply' | 'keep_local' | 'manual' {
  if (policy === 'external_wins') return 'apply';
  if (policy === 'local_wins') return 'keep_local';
  if (!localUpdatedAt || !externalUpdatedAt) return 'manual';
  return externalUpdatedAt > localUpdatedAt ? 'apply' : 'manual';
}

/** CON-03: external id from a create/update answer (one remote record). */
export function itsmExternalIdOf(provider: ItsmProvider, payload: Json): string {
  if (provider === 'servicenow') return str(obj(payload.result).sys_id);
  return str(obj(payload.ticket).id);
}

/** CON-03: create once, then update/close the same linked record. */
export function itsmPushAction(
  linkExternalId: string | null, state: string,
): 'create' | 'update' | 'close' {
  if (!linkExternalId) return 'create';
  return state === 'closed' ? 'close' : 'update';
}

/** CON-03: next pull cursor from a page (ServiceNow sys_updated_on max). */
export function itsmNextCursor(
  provider: ItsmProvider, payload: Json, current: string | null,
): string | null {
  if (provider === 'zendesk') {
    const meta = obj(payload.meta);
    return meta.has_more === true && str(meta.after_cursor) ? str(meta.after_cursor) : current;
  }
  let max = current ?? '';
  for (const r of arr(payload.result)) {
    const v = str(r.sys_updated_on);
    if (v > max) max = v;
  }
  return max || current;
}
