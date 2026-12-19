import { connect as netConnect, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';

export interface LdapTestConfig {
  url: string; start_tls: boolean; bind_dn: string; bind_password: string | null;
  timeout_ms: number; tls_reject_unauthorized: boolean;
  /** The private CA certificate (PEM) entered in Settings, sealed at rest; null uses the system roots. */
  ca_certificate?: string | null;
}
export interface LdapTestResult { ok: boolean; detail: string; host?: string; port?: number; tls?: boolean }

/** Everything the sign-in flow needs from the stored LDAP settings (migration 9632). */
export interface LdapAuthConfig extends LdapTestConfig {
  bind_mode: 'search' | 'direct';
  direct_bind_dn: string;
  base_dn: string;
  user_filter: string;
  username_attribute: string;
  email_attribute: string;
  display_name_attribute: string;
  group_sync_enabled: boolean;
  group_base_dn: string;
  group_filter: string;
  group_name_attribute: string;
}

export interface LdapEntry { dn: string; attributes: Record<string, string[]> }

export type LdapAuthResult =
  | { ok: true; dn: string; attributes: Record<string, string[]>; groups: string[] }
  | { ok: false; reason: 'invalid' | 'unavailable' | 'incomplete'; detail: string };

/** Minimal BER length/value encoding for LDAP messages (no dependency). */
function berLen(n: number): Buffer {
  if (n < 128) return Buffer.from([n]);
  const bytes: number[] = [];
  let x = n;
  while (x > 0) { bytes.unshift(x & 0xff); x >>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function tlv(tag: number, body: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), berLen(body.length), body]);
}
function berInt(n: number): Buffer {
  const bytes: number[] = [];
  let x = n;
  do { bytes.unshift(x & 0xff); x >>= 8; } while (x > 0);
  if (bytes[0]! & 0x80) bytes.unshift(0);
  return tlv(0x02, Buffer.from(bytes));
}
const berEnum = (n: number): Buffer => { const b = berInt(n); b[0] = 0x0a; return b; };
const berOctet = (s: string): Buffer => tlv(0x04, Buffer.from(s, 'utf8'));
function ldapMessage(id: number, op: Buffer): Buffer {
  return tlv(0x30, Buffer.concat([berInt(id), op]));
}

export function ldapBindRequest(bindDn: string, password: string, id = 1): Buffer {
  const body = Buffer.concat([
    tlv(0x02, Buffer.from([3])), // version 3
    tlv(0x04, Buffer.from(bindDn, 'utf8')),
    tlv(0x80, Buffer.from(password, 'utf8')), // simple authentication
  ]);
  return ldapMessage(id, tlv(0x60, body)); // BindRequest
}
/** The resultCode of the first BindResponse in a buffer, or null when it is not one yet. */
export function ldapStartTlsRequest(id = 1): Buffer {
  const body = tlv(0x80, Buffer.from('1.3.6.1.4.1.1466.20037', 'utf8')); // requestName: StartTLS
  return ldapMessage(id, tlv(0x77, body)); // ExtendedRequest
}
export function ldapBindResultCode(buf: Buffer): number | null {
  const msg = parseLdapMessage(buf);
  if (!msg || (msg.opTag !== 0x61 && msg.opTag !== 0x78)) return null;
  const code = msg.children[0];
  if (!code || code.tag !== 0x0a) return null;
  let v = 0;
  for (const b of code.value) v = (v << 8) | b;
  return v;
}

/** Escapes a value for an LDAP search filter (RFC 4515 section 3). */
export function ldapEscapeFilter(value: string): string {
  return value.replace(/[\\*()\0]/g, (c) => `\\${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
}
/** Escapes a value for one RDN of a DN (RFC 4514 section 2.4), for the direct-bind template. */
export function ldapEscapeDn(value: string): string {
  return value
    .replace(/([,=+<>#;"\\])/g, '\\$1')
    .replace(/^ /, '\\ ')
    .replace(/ $/, '\\ ')
    .replace(/\0/g, '\\00');
}

/**
 * Encodes an RFC 4515 filter string as BER. Supports &, |, !, equality, presence, substrings,
 * >=, <= and ~=; extensible match is refused (returns null) rather than guessed.
 */
export function ldapEncodeFilter(filter: string): Buffer | null {
  let i = 0;
  const parse = (): Buffer | null => {
    if (filter[i] !== '(') return null;
    i++;
    const c = filter[i];
    if (c === '&' || c === '|') {
      i++;
      const parts: Buffer[] = [];
      while (filter[i] === '(') { const p = parse(); if (!p) return null; parts.push(p); }
      if (filter[i] !== ')' || parts.length === 0) return null;
      i++;
      return tlv(c === '&' ? 0xa0 : 0xa1, Buffer.concat(parts));
    }
    if (c === '!') {
      i++;
      const p = parse();
      if (!p || filter[i] !== ')') return null;
      i++;
      return tlv(0xa2, p);
    }
    const close = filter.indexOf(')', i);
    if (close < 0) return null;
    const inner = filter.slice(i, close);
    i = close + 1;
    const m = /^([A-Za-z][A-Za-z0-9-]*)(>=|<=|~=|=)([\s\S]*)$/.exec(inner);
    if (!m) return null;
    const [, attr, op, raw] = m as unknown as [string, string, string, string];
    const unescape = (s: string): string => s.replace(/\\([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
    if (op === '=' && raw === '*') return tlv(0x87, Buffer.from(attr, 'utf8')); // present
    if (op === '=' && raw.includes('*')) {
      const segs = raw.split('*').map(unescape);
      const parts: Buffer[] = [];
      if (segs[0]) parts.push(tlv(0x80, Buffer.from(segs[0], 'utf8'))); // initial
      for (const s of segs.slice(1, -1)) if (s) parts.push(tlv(0x81, Buffer.from(s, 'utf8'))); // any
      const last = segs[segs.length - 1];
      if (last) parts.push(tlv(0x82, Buffer.from(last, 'utf8'))); // final
      if (parts.length === 0) return null;
      return tlv(0xa4, Buffer.concat([berOctet(attr), tlv(0x30, Buffer.concat(parts))]));
    }
    const tag = op === '=' ? 0xa3 : op === '>=' ? 0xa5 : op === '<=' ? 0xa6 : 0xa8;
    return tlv(tag, Buffer.concat([berOctet(attr), berOctet(unescape(raw))]));
  };
  const out = parse();
  return out && i === filter.length ? out : null;
}

export function ldapSearchRequest(id: number, baseDn: string, scope: 0 | 1 | 2, filter: Buffer, attributes: string[], sizeLimit: number, timeLimitSec: number): Buffer {
  const body = Buffer.concat([
    berOctet(baseDn),
    berEnum(scope),
    berEnum(0), // derefAliases: never
    berInt(sizeLimit),
    berInt(timeLimitSec),
    tlv(0x01, Buffer.from([0])), // typesOnly: false
    filter,
    tlv(0x30, Buffer.concat(attributes.map(berOctet))),
  ]);
  return ldapMessage(id, tlv(0x63, body)); // SearchRequest
}

interface BerNode { tag: number; value: Buffer; children: BerNode[] }
function parseBer(buf: Buffer, offset: number): { node: BerNode; next: number } | null {
  if (offset + 2 > buf.length) return null;
  const tag = buf[offset]!;
  let i = offset + 1;
  const firstLen = buf[i++]!;
  let len: number;
  if (firstLen < 128) len = firstLen;
  else {
    const n = firstLen & 0x7f;
    if (n === 0 || n > 4 || i + n > buf.length) return null;
    len = 0;
    for (let k = 0; k < n; k++) len = (len << 8) | buf[i++]!;
  }
  if (i + len > buf.length) return null;
  const value = buf.subarray(i, i + len);
  const children: BerNode[] = [];
  if (tag & 0x20) { // constructed
    let j = 0;
    while (j < value.length) {
      const child = parseBer(value, j);
      if (!child) break;
      children.push(child.node);
      j = child.next;
    }
  }
  return { node: { tag, value: Buffer.from(value), children }, next: i + len };
}

export interface LdapMessage { id: number; opTag: number; children: BerNode[]; entry: LdapEntry | null; totalLength: number }
/** Parses one complete LDAPMessage at the start of a buffer; null while it is still incomplete. */
export function parseLdapMessage(buf: Buffer): LdapMessage | null {
  const parsed = parseBer(buf, 0);
  if (!parsed || parsed.node.tag !== 0x30 || parsed.node.children.length < 2) return null;
  const [idNode, op] = parsed.node.children as [BerNode, BerNode];
  let id = 0;
  for (const b of idNode.value) id = (id << 8) | b;
  let entry: LdapEntry | null = null;
  if (op.tag === 0x64 && op.children.length >= 2) { // SearchResultEntry
    const attributes: Record<string, string[]> = {};
    for (const attr of op.children[1]!.children) {
      const name = attr.children[0]?.value.toString('utf8').toLowerCase();
      if (!name) continue;
      attributes[name] = (attr.children[1]?.children ?? []).map((v) => v.value.toString('utf8'));
    }
    // objectGUID is binary: store its canonical GUID text, never lossy utf8.
    if (attributes['objectguid']) {
      attributes['objectguid'] = (attrValues(op, 'objectguid')).map((v) => ldapObjectGuidText(v)).filter(Boolean) as string[];
    }
    entry = { dn: op.children[0]!.value.toString('utf8'), attributes };
  }
  return { id, opTag: op.tag, children: op.children, entry, totalLength: parsed.next };
}

function attrValues(op: BerNode, wanted: string): Buffer[] {
  for (const attr of op.children[1]?.children ?? []) {
    if (attr.children[0]?.value.toString('utf8').toLowerCase() === wanted) {
      return (attr.children[1]?.children ?? []).map((v) => v.value);
    }
  }
  return [];
}

/** An Active Directory objectGUID (16 bytes, first three fields little-endian) as canonical GUID text, or '' when malformed. */
export function ldapObjectGuidText(raw: Buffer): string {
  if (raw.length !== 16) return '';
  const hex = (b: Buffer): string => b.toString('hex');
  const le = (from: number, to: number): string => hex(Buffer.from(raw.subarray(from, to)).reverse());
  return `${le(0, 4)}-${le(4, 6)}-${le(6, 8)}-${hex(raw.subarray(8, 10))}-${hex(raw.subarray(10, 16))}`;
}

/**
 * The stable directory identifier an identity link is keyed by: entryUUID (OpenLDAP) or
 * objectGUID (Active Directory), so a renamed login name neither breaks the link nor moves
 * it to another account. '' when the directory returns neither (the caller falls back to
 * the configured username attribute).
 */
export function ldapStableId(attributes: Record<string, string[]>): string {
  const uuid = (attributes['entryuuid']?.[0] ?? '').trim().toLowerCase();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(uuid)) return `entryuuid:${uuid}`;
  const guid = (attributes['objectguid']?.[0] ?? '').trim().toLowerCase();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(guid)) return `objectguid:${guid}`;
  return '';
}

const BLOCKED_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal', 'metadata.google']);
const MAX_RESPONSE_BYTES = 1024 * 1024;

interface LdapTarget { host: string; port: number; useTls: boolean; timeout: number }
function ldapTarget(cfg: LdapTestConfig): { target: LdapTarget } | { error: LdapTestResult } {
  let u: URL;
  try { u = new URL(cfg.url); } catch { return { error: { ok: false, detail: 'The LDAP address is not a valid ldap:// or ldaps:// URL.' } }; }
  if (u.protocol !== 'ldap:' && u.protocol !== 'ldaps:') return { error: { ok: false, detail: 'The LDAP address must start with ldap:// or ldaps://.' } };
  const host = u.hostname.toLowerCase();
  const useTls = u.protocol === 'ldaps:';
  const port = u.port ? Number(u.port) : useTls ? 636 : 389;
  if (!host || BLOCKED_HOSTS.has(host)) return { error: { ok: false, detail: 'That LDAP host is not allowed.' } };
  if (host.endsWith('.invalid') || host.endsWith('.test') || host === 'example.com' || host.endsWith('.example.com') || host.endsWith('.example')) {
    return { error: { ok: false, host, port, tls: useTls, detail: 'This is a test/example address, not a real directory. Enter the real LDAP server address first.' } };
  }
  return { target: { host, port, useTls, timeout: Math.min(30_000, Math.max(500, cfg.timeout_ms || 5000)) } };
}

/**
 * One LDAP connection: plain, LDAPS, or ldap:// upgraded with StartTLS before anything else is sent.
 * The host is admin-configured (a directory usually lives on the LAN, so private addresses are allowed);
 * cloud metadata addresses and documentation/test addresses never get a network call (fake-safe).
 */
class LdapConnection {
  private socket: Socket | null = null;
  private buffer: Buffer = Buffer.alloc(0);
  private waiters: Array<{ id: number; resolve: (m: LdapMessage) => void; reject: (e: Error) => void }> = [];
  private nextId = 1;
  private failure: Error | null = null;

  constructor(private readonly cfg: LdapTestConfig, private readonly target: LdapTarget) {}

  async open(): Promise<void> {
    const { host, port, useTls, timeout } = this.target;
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (e: Error) => { if (!settled) { settled = true; reject(e); } this.onFailure(e); };
      const socket: Socket = useTls
        ? tlsConnect({ host, port, servername: host, rejectUnauthorized: this.cfg.tls_reject_unauthorized !== false, timeout, ...(this.cfg.ca_certificate ? { ca: this.cfg.ca_certificate } : {}) })
        : netConnect({ host, port, timeout });
      this.socket = socket;
      socket.on('timeout', () => fail(new Error(`The LDAP server did not answer within ${timeout} ms.`)));
      socket.on('error', (e: Error) => fail(new Error(`The LDAP server cannot be reached: ${e.message}`)));
      socket.on('close', () => this.onFailure(new Error('The LDAP server closed the connection.')));
      socket.on('data', (d: Buffer) => this.onData(d));
      socket.on(useTls ? 'secureConnect' : 'connect', async () => {
        try {
          if (!useTls && this.cfg.start_tls === true) {
            const id = this.nextId++;
            const answer = this.expect(id);
            socket.write(ldapStartTlsRequest(id));
            const msg = await answer;
            const code = msg.children[0] ? [...msg.children[0].value].reduce((a, b) => (a << 8) | b, 0) : -1;
            if (msg.opTag !== 0x78 || code !== 0) throw new Error(`The LDAP server refused StartTLS (result code ${code}). Use ldaps:// or check the server TLS settings.`);
            socket.removeAllListeners('data');
            const upgraded = tlsConnect({ socket, servername: host, rejectUnauthorized: this.cfg.tls_reject_unauthorized !== false, ...(this.cfg.ca_certificate ? { ca: this.cfg.ca_certificate } : {}) });
            this.socket = upgraded;
            upgraded.on('error', (e: Error) => fail(new Error(`StartTLS failed: ${e.message}`)));
            upgraded.on('data', (d: Buffer) => this.onData(d));
            await new Promise<void>((res, rej) => { upgraded.once('secureConnect', res); upgraded.once('error', rej); });
          }
          if (!settled) { settled = true; resolve(); }
        } catch (e) {
          fail(e instanceof Error ? e : new Error('The LDAP connection failed.'));
        }
      });
    });
  }

  private onFailure(e: Error): void {
    if (!this.failure) this.failure = e;
    const waiters = this.waiters;
    this.waiters = [];
    for (const w of waiters) w.reject(this.failure);
  }

  private onData(d: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, d]);
    if (this.buffer.length > MAX_RESPONSE_BYTES) {
      this.onFailure(new Error('The LDAP server answer is too large.'));
      this.close();
      return;
    }
    for (;;) {
      const msg = parseLdapMessage(this.buffer);
      if (!msg) return;
      this.buffer = this.buffer.subarray(msg.totalLength);
      const idx = this.waiters.findIndex((w) => w.id === msg.id);
      if (idx >= 0) {
        const [w] = this.waiters.splice(idx, 1);
        w!.resolve(msg);
      }
    }
  }

  private expect(id: number): Promise<LdapMessage> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise<LdapMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w.id !== id);
        reject(new Error(`The LDAP server did not answer within ${this.target.timeout} ms.`));
      }, this.target.timeout);
      this.waiters.push({
        id,
        resolve: (m) => { clearTimeout(timer); resolve(m); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
    });
  }

  /** Simple bind; resolves with the LDAP result code (0 = success). An empty password is never sent. */
  async bind(dn: string, password: string): Promise<number> {
    const id = this.nextId++;
    const answer = this.expect(id);
    this.socket!.write(ldapBindRequest(dn, password, id));
    const msg = await answer;
    if (msg.opTag !== 0x61 || !msg.children[0]) throw new Error('The LDAP server sent an unexpected bind answer.');
    return [...msg.children[0].value].reduce((a, b) => (a << 8) | b, 0);
  }

  /** One search; entries plus the SearchResultDone code. Referrals are ignored, never followed. */
  async search(baseDn: string, scope: 0 | 1 | 2, filterText: string, attributes: string[], sizeLimit: number): Promise<{ entries: LdapEntry[]; code: number }> {
    const filter = ldapEncodeFilter(filterText);
    if (!filter) throw new Error('The LDAP search filter is not a valid filter.');
    const id = this.nextId++;
    const entries: LdapEntry[] = [];
    const done = new Promise<number>((resolve, reject) => {
      const collect = (): void => {
        this.expect(id).then((msg) => {
          if (msg.opTag === 0x64 && msg.entry) { // SearchResultEntry
            if (entries.length <= sizeLimit) entries.push(msg.entry);
            collect();
          } else if (msg.opTag === 0x73) { // SearchResultReference: not followed
            collect();
          } else if (msg.opTag === 0x65) { // SearchResultDone
            resolve(msg.children[0] ? [...msg.children[0].value].reduce((a, b) => (a << 8) | b, 0) : -1);
          } else {
            reject(new Error('The LDAP server sent an unexpected search answer.'));
          }
        }, reject);
      };
      collect();
    });
    this.socket!.write(ldapSearchRequest(id, baseDn, scope, filter, attributes, sizeLimit, Math.ceil(this.target.timeout / 1000)));
    return { entries, code: await done };
  }

  close(): void {
    try { this.socket?.destroy(); } catch { /* already closed */ }
    this.socket = null;
  }
}

/**
 * Test-connection for LDAP: one bind with the configured service account (anonymous when no bind DN),
 * short timeout, no search and nothing written. Fake-safe: documentation/test addresses answer
 * ok:false without any network call, and every failure is a detail string, never a throw and never
 * the password.
 */
export async function ldapBindTest(cfg: LdapTestConfig): Promise<LdapTestResult> {
  const t = ldapTarget(cfg);
  if ('error' in t) return t.error;
  const { host, port, useTls } = t.target;
  const conn = new LdapConnection(cfg, t.target);
  try {
    await conn.open();
    const code = await conn.bind(cfg.bind_dn || '', cfg.bind_dn ? (cfg.bind_password ?? '') : '');
    const tls = useTls || cfg.start_tls === true;
    return code === 0
      ? { ok: true, host, port, tls, detail: cfg.bind_dn ? 'The LDAP server answered and the service account bind succeeded.' : 'The LDAP server answered and the anonymous bind succeeded.' }
      : { ok: false, host, port, tls, detail: `The LDAP server refused the bind (result code ${code}). Check the bind DN and password.` };
  } catch (e) {
    return { ok: false, host, port, tls: useTls || cfg.start_tls === true, detail: e instanceof Error ? e.message : 'The LDAP server cannot be reached.' };
  } finally {
    conn.close();
  }
}

const firstValue = (entry: LdapEntry | null, attribute: string): string =>
  (entry?.attributes[attribute.toLowerCase()]?.[0] ?? '').trim();

/** The group names in memberOf DNs: the first RDN value of each DN. */
export function ldapGroupNamesFromMemberOf(values: string[]): string[] {
  const names: string[] = [];
  for (const dn of values) {
    const m = /^[^=,]+=((?:\\.|[^,])+)/.exec(dn.trim());
    if (!m) continue;
    const name = m[1]!.replace(/\\(.)/g, '$1').trim();
    if (name) names.push(name);
  }
  return names;
}

/**
 * Verifies one person's LDAP password and reads their attributes (migration 9632 sign-in).
 * Search mode: bind as the service account (anonymous when none is configured), search the base DN
 * with the configured filter, then bind as the found entry on a fresh connection.
 * Direct mode: bind straight as the DN template with {username} filled in, then read that entry.
 * An empty password is refused before any network call (many directories answer it as an anonymous
 * bind). Fake-safe like the test-connection: test/example addresses never get a network call.
 * Never throws and never returns the password.
 */
export async function ldapAuthenticate(cfg: LdapAuthConfig, username: string, password: string): Promise<LdapAuthResult> {
  const user = username.trim();
  if (!user || !password) return { ok: false, reason: 'invalid', detail: 'A user name and a password are required.' };
  const t = ldapTarget(cfg);
  if ('error' in t) return { ok: false, reason: 'unavailable', detail: t.error.detail };
  const wanted = [...new Set([cfg.username_attribute, cfg.email_attribute, cfg.display_name_attribute, 'memberOf', 'entryUUID', 'objectGUID']
    .map((a) => (a || '').trim()).filter(Boolean))];
  let dn = '';
  let entry: LdapEntry | null = null;
  try {
    if (cfg.bind_mode === 'direct') {
      if (!cfg.direct_bind_dn.includes('{username}')) {
        return { ok: false, reason: 'incomplete', detail: 'LDAP direct bind needs a DN template with {username}.' };
      }
      dn = cfg.direct_bind_dn.split('{username}').join(ldapEscapeDn(user));
    } else {
      if (!cfg.base_dn || !cfg.user_filter.includes('{username}')) {
        return { ok: false, reason: 'incomplete', detail: 'LDAP needs a base DN and a user filter with {username}.' };
      }
      const search = new LdapConnection(cfg, t.target);
      try {
        await search.open();
        const bindCode = await search.bind(cfg.bind_dn || '', cfg.bind_dn ? (cfg.bind_password ?? '') : '');
        if (bindCode !== 0) {
          return { ok: false, reason: 'unavailable', detail: `The LDAP service account bind was refused (result code ${bindCode}). Check the LDAP settings.` };
        }
        const filter = cfg.user_filter.split('{username}').join(ldapEscapeFilter(user));
        const found = await search.search(cfg.base_dn, 2, filter, wanted, 2);
        if (found.code !== 0 && found.code !== 4) { // 4 = size limit: more than one entry matched
          return { ok: false, reason: 'unavailable', detail: `The LDAP user search failed (result code ${found.code}). Check the LDAP settings.` };
        }
        if (found.entries.length !== 1) {
          return { ok: false, reason: 'invalid', detail: 'The user name or the password is not correct.' };
        }
        entry = found.entries[0]!;
        dn = entry.dn;
      } finally {
        search.close();
      }
    }
    // The person's own bind, on its own connection, is the password proof.
    const conn = new LdapConnection(cfg, t.target);
    try {
      await conn.open();
      const code = await conn.bind(dn, password);
      if (code !== 0) return { ok: false, reason: 'invalid', detail: 'The user name or the password is not correct.' };
      if (!entry || !firstValue(entry, cfg.email_attribute)) {
        // Direct mode has no entry yet; search mode may have hidden attributes from the service account.
        // No silent swallow: a failed entry read is unavailable (fail closed, audited by the
        // caller), never a sign-in with silently missing attributes.
        const read = await conn.search(dn, 0, '(objectClass=*)', wanted, 1);
        if (read.code !== 0 && read.code !== 4) {
          return { ok: false, reason: 'unavailable', detail: `The LDAP entry read failed (result code ${read.code}). Check the LDAP settings.` };
        }
        if (read.entries[0]) entry = read.entries[0];
      }
      const groups = new Set<string>();
      if (cfg.group_sync_enabled) {
        for (const name of ldapGroupNamesFromMemberOf(entry?.attributes['memberof'] ?? [])) groups.add(name);
        const groupBase = cfg.group_base_dn || cfg.base_dn;
        if (groupBase && cfg.group_filter) {
          const filter = cfg.group_filter
            .split('{dn}').join(ldapEscapeFilter(dn))
            .split('{username}').join(ldapEscapeFilter(user));
          const nameAttr = (cfg.group_name_attribute || 'cn').trim() || 'cn';
          // Group sync is on: a failed group search must not pass as "no groups" (that would
          // silently strip group-derived access). Fail closed as unavailable instead.
          const found = await conn.search(groupBase, 2, filter, [nameAttr], 100);
          if (found.code !== 0 && found.code !== 4) {
            return { ok: false, reason: 'unavailable', detail: `The LDAP group search failed (result code ${found.code}). Check the LDAP settings.` };
          }
          for (const g of found.entries) {
            const name = firstValue(g, nameAttr) || ldapGroupNamesFromMemberOf([g.dn])[0] || '';
            if (name) groups.add(name);
          }
        }
      }
      return { ok: true, dn, attributes: entry?.attributes ?? {}, groups: [...groups].slice(0, 100) };
    } finally {
      conn.close();
    }
  } catch (e) {
    return { ok: false, reason: 'unavailable', detail: e instanceof Error ? e.message : 'The LDAP server cannot be reached.' };
  }
}
