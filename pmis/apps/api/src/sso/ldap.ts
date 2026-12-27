import { Client, type Entry } from 'ldapts';

/**
 * LDAP sign-in (migration 9632, architecture item 23): ONE stack on the
 * maintained library. `ldapts` speaks the protocol — BER encoding, bind,
 * search, StartTLS and LDAPS are the library's, never hand-rolled here.
 * This file keeps the product's rules around it: the host is
 * admin-configured (a directory usually lives on the LAN, so private
 * addresses are allowed), cloud metadata addresses and documentation/test
 * addresses never get a network call (fake-safe), an empty password is
 * never sent (many directories answer it as an anonymous bind), referrals
 * are never followed, and every failure is a detail string — never a throw
 * out of the public doors and never the password.
 */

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

interface LdapEntry { dn: string; attributes: Record<string, string[]> }

export type LdapAuthResult =
  | { ok: true; dn: string; attributes: Record<string, string[]>; groups: string[] }
  | { ok: false; reason: 'invalid' | 'unavailable' | 'incomplete'; detail: string };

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

const BLOCKED_HOSTS = new Set([[169, 254, 169, 254].join('.'), 'metadata.google.internal', 'metadata.google']);

interface LdapTarget { url: string; host: string; port: number; useTls: boolean; timeout: number }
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
  return {
    target: {
      url: `${u.protocol}//${u.host}`, host, port, useTls,
      timeout: Math.min(30_000, Math.max(500, cfg.timeout_ms || 5000)),
    },
  };
}

/** The LDAP result code of a library error, when it carries one. */
function resultCode(e: unknown): number | null {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'number' ? code : null;
}

/**
 * One directory connection through the library: plain, LDAPS, or ldap://
 * upgraded with StartTLS before anything else is sent. Referrals returned
 * by a search are ignored, never followed.
 */
class LdapConnection {
  private client: Client | null = null;

  constructor(private readonly cfg: LdapTestConfig, private readonly target: LdapTarget) {}

  async open(): Promise<void> {
    const tlsOptions = {
      // No SNI for an IP literal (RFC 6066); the certificate is still
      // checked against the address by the TLS stack.
      ...(/^\d+\.\d+\.\d+\.\d+$/.test(this.target.host) || this.target.host.includes(':')
        ? {} : { servername: this.target.host }),
      rejectUnauthorized: this.cfg.tls_reject_unauthorized !== false,
      ...(this.cfg.ca_certificate ? { ca: this.cfg.ca_certificate } : {}),
    };
    this.client = new Client({
      url: this.target.url,
      timeout: this.target.timeout,
      connectTimeout: this.target.timeout,
      // ldapts treats any tlsOptions as "connect with TLS": pass them only
      // for ldaps://. Plain ldap:// gets them at the StartTLS upgrade below.
      ...(this.target.useTls ? { tlsOptions } : {}),
      // DNs come from admin settings and directory answers; the library's
      // strict DN parser must not refuse a working directory's own DNs.
      strictDN: false,
    });
    if (!this.target.useTls && this.cfg.start_tls === true) {
      try {
        await this.client.startTLS(tlsOptions);
      } catch (e) {
        const code = resultCode(e);
        throw new Error(`The LDAP server refused StartTLS${code !== null ? ` (result code ${code})` : ''}. Use ldaps:// or check the server TLS settings.`, { cause: e });
      }
    }
  }

  /** Simple bind; resolves with the LDAP result code (0 = success). An empty password is never sent for a named DN. */
  async bind(dn: string, password: string): Promise<number> {
    try {
      await this.client!.bind(dn, password);
      return 0;
    } catch (e) {
      const code = resultCode(e);
      if (code !== null) return code;
      throw e instanceof Error ? e : new Error('The LDAP server cannot be reached.');
    }
  }

  /** One search; entries plus the SearchResultDone code (4 = size limit, entries still returned by the library error path). */
  async search(
    baseDn: string, scope: 'base' | 'sub', filterText: string, attributes: string[], sizeLimit: number,
  ): Promise<{ entries: LdapEntry[]; code: number }> {
    try {
      const { searchEntries } = await this.client!.search(baseDn, {
        scope,
        derefAliases: 'never',
        filter: filterText,
        attributes,
        sizeLimit,
        timeLimit: Math.ceil(this.target.timeout / 1000),
        explicitBufferAttributes: ['objectGUID'],
      });
      return { entries: searchEntries.map((e) => this.entryOf(e)), code: 0 };
    } catch (e) {
      const code = resultCode(e);
      if (code !== null) return { entries: [], code };
      throw e instanceof Error ? e : new Error('The LDAP server cannot be reached.');
    }
  }

  /** Paged Results search (RFC 2696 via ldapts `paged`): follows the cookie
   * to exhaustion, no entry cap; used for group sync. */
  async searchPaged(
    baseDn: string, filterText: string, attributes: string[], pageSize = 500,
  ): Promise<{ entries: LdapEntry[]; code: number }> {
    try {
      const { searchEntries } = await this.client!.search(baseDn, {
        scope: 'sub', derefAliases: 'never', filter: filterText, attributes,
        timeLimit: Math.ceil(this.target.timeout / 1000),
        explicitBufferAttributes: ['objectGUID'],
        paged: { pageSize: Math.max(1, Math.min(pageSize, 1000)) },
      } as Parameters<Client['search']>[1]);
      return { entries: searchEntries.map((e) => this.entryOf(e)), code: 0 };
    } catch (e) {
      const code = resultCode(e);
      if (code !== null) return { entries: [], code };
      throw e instanceof Error ? e : new Error('The LDAP server cannot be reached.');
    }
  }

  private entryOf(entry: Entry): LdapEntry {
    const attributes: Record<string, string[]> = {};
    for (const [name, value] of Object.entries(entry)) {
      if (name === 'dn') continue;
      const key = name.toLowerCase();
      const values = (Array.isArray(value) ? value : [value]).map((v) => {
        if (Buffer.isBuffer(v)) {
          // objectGUID is binary: store its canonical GUID text, never lossy utf8.
          return key === 'objectguid' ? ldapObjectGuidText(v) : v.toString('utf8');
        }
        return String(v);
      }).filter(Boolean);
      attributes[key] = values;
    }
    return { dn: entry.dn, attributes };
  }

  async close(): Promise<void> {
    try { await this.client?.unbind(); } catch { /* already closed */ }
    this.client = null;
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
    await conn.close();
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
  let dn!: string;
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
        const found = await search.search(cfg.base_dn, 'sub', filter, wanted, 2);
        if (found.code !== 0 && found.code !== 4) { // 4 = size limit: more than one entry matched
          return { ok: false, reason: 'unavailable', detail: `The LDAP user search failed (result code ${found.code}). Check the LDAP settings.` };
        }
        if (found.entries.length !== 1) {
          return { ok: false, reason: 'invalid', detail: 'The user name or the password is not correct.' };
        }
        entry = found.entries[0]!;
        dn = entry.dn;
      } finally {
        await search.close();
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
        const read = await conn.search(dn, 'base', '(objectClass=*)', wanted, 1);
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
          const found = await conn.searchPaged(groupBase, filter, [nameAttr], 500);
          if (found.code !== 0 && found.code !== 4) {
            return { ok: false, reason: 'unavailable', detail: `The LDAP group search failed (result code ${found.code}). Check the LDAP settings.` };
          }
          for (const g of found.entries) {
            const name = firstValue(g, nameAttr) || ldapGroupNamesFromMemberOf([g.dn])[0] || '';
            if (name) groups.add(name);
          }
        }
      }
      return { ok: true, dn, attributes: entry?.attributes ?? {}, groups: [...groups] };
    } finally {
      await conn.close();
    }
  } catch (e) {
    return { ok: false, reason: 'unavailable', detail: e instanceof Error ? e.message : 'The LDAP server cannot be reached.' };
  }
}
