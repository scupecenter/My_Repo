import { createServer, type Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ldapAuthenticate, ldapBindTest, ldapEscapeDn, ldapEscapeFilter,
  ldapGroupNamesFromMemberOf, ldapObjectGuidText, ldapStableId, type LdapAuthConfig,
} from '../src/sso/ldap';

/**
 * Migration 9632 LDAP sign-in carrier on the ldapts library, without a directory: the escaping,
 * the fake-safe refusals (test/example addresses and an empty password never reach the network), and
 * the search + bind / direct bind flows against a local fake LDAP server speaking just enough BER
 * (the small parser below is test scaffolding for that fake server, never product code).
 */

const base: LdapAuthConfig = {
  url: 'ldaps://dc.example.invalid', start_tls: true, bind_dn: '', bind_password: null,
  timeout_ms: 500, tls_reject_unauthorized: true, bind_mode: 'search', direct_bind_dn: '',
  base_dn: 'DC=example,DC=com', user_filter: '(sAMAccountName={username})',
  username_attribute: 'sAMAccountName', email_attribute: 'mail', display_name_attribute: 'displayName',
  group_sync_enabled: false, group_base_dn: '', group_filter: '(member={dn})', group_name_attribute: 'cn',
};

describe('LDAP encoding helpers (9632)', () => {
  it('escapes filter and DN values', () => {
    expect(ldapEscapeFilter('a*b(c)d\\e')).toBe('a\\2ab\\28c\\29d\\5ce');
    expect(ldapEscapeDn(' a,b=c ')).toBe('\\ a\\,b\\=c\\ ');
  });


  it('keys the identity link by entryUUID or objectGUID, never the login name alone', () => {
    expect(ldapStableId({ entryuuid: ['123E4567-E89B-12D3-A456-426614174000'] }))
      .toBe('entryuuid:123e4567-e89b-12d3-a456-426614174000');
    expect(ldapStableId({ objectguid: ['123e4567-e89b-12d3-a456-426614174000'] }))
      .toBe('objectguid:123e4567-e89b-12d3-a456-426614174000');
    expect(ldapStableId({ samaccountname: ['john'] })).toBe('');
    expect(ldapStableId({ entryuuid: ['not-a-uuid'] })).toBe('');
    // AD stores objectGUID with the first three fields little-endian.
    const raw = Buffer.from('67452301b9e8d312a456426614174000', 'hex');
    expect(ldapObjectGuidText(raw)).toBe('01234567-e8b9-12d3-a456-426614174000');
    expect(ldapObjectGuidText(Buffer.from('short'))).toBe('');
  });

  it('reads group names out of memberOf DNs', () => {
    expect(ldapGroupNamesFromMemberOf(['CN=Ops Team,OU=Groups,DC=x', 'CN=Dev\\, Core,DC=x']))
      .toEqual(['Ops Team', 'Dev, Core']);
  });
});

describe('LDAP fake-safe refusals (9632)', () => {
  it('an empty password is refused before any network call', async () => {
    const r = await ldapAuthenticate(base, 'john', '');
    expect(r).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('a test/example address is unavailable without any network call', async () => {
    const r = await ldapAuthenticate(base, 'john', 'secret');
    expect(r).toMatchObject({ ok: false, reason: 'unavailable' });
    const t = await ldapBindTest(base);
    expect(t.ok).toBe(false);
  });

  it('an incomplete configuration is a plain refusal', async () => {
    const r = await ldapAuthenticate({ ...base, url: 'ldap://127.0.0.1:389', base_dn: '' }, 'john', 'secret');
    expect(r).toMatchObject({ ok: false, reason: 'incomplete' });
    const d = await ldapAuthenticate(
      { ...base, url: 'ldap://127.0.0.1:389', bind_mode: 'direct', direct_bind_dn: 'uid=john,DC=x' }, 'john', 'secret');
    expect(d).toMatchObject({ ok: false, reason: 'incomplete' });
  });
});


// Minimal BER reader for the fake directory below: one LDAPMessage at a time.
interface BerNode { tag: number; value: Buffer; children: BerNode[] }
function parseBer(buf: Buffer, offset: number): { node: BerNode; next: number } | null {
  if (offset + 2 > buf.length) return null;
  const tag = buf[offset]!;
  let i = offset + 1;
  const firstLen = buf[i++]!;
  let length: number;
  if (firstLen < 128) length = firstLen;
  else {
    const n = firstLen & 0x7f;
    if (n === 0 || n > 4 || i + n > buf.length) return null;
    length = 0;
    for (let k = 0; k < n; k++) length = (length << 8) | buf[i++]!;
  }
  if (i + length > buf.length) return null;
  const value = buf.subarray(i, i + length);
  const children: BerNode[] = [];
  if (tag & 0x20) {
    let j = 0;
    while (j < value.length) {
      const child = parseBer(value, j);
      if (!child) break;
      children.push(child.node);
      j = child.next;
    }
  }
  return { node: { tag, value: Buffer.from(value), children }, next: i + length };
}
function parseLdapMessage(buf: Buffer): { id: number; opTag: number; children: BerNode[]; totalLength: number } | null {
  const parsed = parseBer(buf, 0);
  if (!parsed || parsed.node.tag !== 0x30 || parsed.node.children.length < 2) return null;
  const [idNode, op] = parsed.node.children as [BerNode, BerNode];
  let id = 0;
  for (const b of idNode.value) id = (id << 8) | b;
  return { id, opTag: op.tag, children: op.children, totalLength: parsed.next };
}

// A fake directory: service bind, user search, group search, and the person's own bind.
const len = (n: number): Buffer => (n < 128 ? Buffer.from([n]) : Buffer.from([0x81, n]));
const tlv = (tag: number, body: Buffer): Buffer => Buffer.concat([Buffer.from([tag]), len(body.length), body]);
const oct = (s: string): Buffer => tlv(0x04, Buffer.from(s));
const int = (n: number): Buffer => tlv(0x02, Buffer.from([n]));
const en = (n: number): Buffer => tlv(0x0a, Buffer.from([n]));
const msg = (id: number, op: Buffer): Buffer => tlv(0x30, Buffer.concat([int(id), op]));
const result = (tag: number, code: number): Buffer => tlv(tag, Buffer.concat([en(code), oct(''), oct('')]));
const entry = (id: number, dn: string, attrs: Record<string, string[]>): Buffer => msg(id, tlv(0x64, Buffer.concat([
  oct(dn),
  tlv(0x30, Buffer.concat(Object.entries(attrs).map(([k, vs]) =>
    tlv(0x30, Buffer.concat([oct(k), tlv(0x31, Buffer.concat(vs.map(oct)))]))))),
])));

let server: Server;
let port = 0;
beforeAll(async () => {
  server = createServer((sock) => {
    let buf: Buffer = Buffer.alloc(0);
    sock.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        const p = parseLdapMessage(buf);
        if (!p) return;
        buf = buf.subarray(p.totalLength);
        if (p.opTag === 0x60) { // BindRequest
          const dn = p.children[1]!.value.toString('utf8');
          const pw = p.children[2]!.value.toString('utf8');
          const ok = dn === ''
            || (dn === 'cn=svc,dc=x' && pw === 'svc-password')
            || (dn === 'cn=John Doe,ou=people,dc=x' && pw === 'john-password');
          sock.write(msg(p.id, result(0x61, ok ? 0 : 49)));
        } else if (p.opTag === 0x63) { // SearchRequest
          const searchBase = p.children[0]!.value.toString('utf8');
          if (searchBase === 'ou=broken,dc=x') {
            sock.write(msg(p.id, result(0x65, 32))); // no such object: the group search itself fails
            return;
          }
          if (searchBase === 'ou=groups,dc=x') {
            sock.write(entry(p.id, 'cn=Ops,ou=groups,dc=x', { cn: ['Ops'] }));
          } else {
            sock.write(entry(p.id, 'cn=John Doe,ou=people,dc=x', {
              sAMAccountName: ['john'], mail: ['john@example.ly'], displayName: ['John Doe'],
              entryUUID: ['123e4567-e89b-12d3-a456-426614174000'],
              memberOf: ['CN=Dev,OU=Groups,DC=x'],
            }));
          }
          sock.write(msg(p.id, result(0x65, 0)));
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const live = (): LdapAuthConfig => ({
  ...base,
  url: `ldap://127.0.0.1:${port}`, start_tls: false, timeout_ms: 10_000,
  bind_dn: 'cn=svc,dc=x', bind_password: 'svc-password',
  base_dn: 'dc=x', direct_bind_dn: 'cn={username},ou=people,dc=x',
  group_sync_enabled: true, group_base_dn: 'ou=groups,dc=x',
});

describe('LDAP sign-in flows against a fake directory (9632)', () => {
  it('search + bind maps attributes and groups', async () => {
    const r = await ldapAuthenticate(live(), 'john', 'john-password');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.dn).toBe('cn=John Doe,ou=people,dc=x');
      expect(r.attributes['mail']).toEqual(['john@example.ly']);
      expect(r.attributes['displayname']).toEqual(['John Doe']);
      expect(ldapStableId(r.attributes)).toBe('entryuuid:123e4567-e89b-12d3-a456-426614174000');
      expect(r.groups.sort()).toEqual(['Dev', 'Ops']);
    }
  });

  it('a wrong password is the plain invalid answer', async () => {
    const r = await ldapAuthenticate(live(), 'john', 'wrong-password');
    expect(r).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('a failed group search is unavailable, never a silent sign-in with no groups', async () => {
    const r = await ldapAuthenticate({ ...live(), group_base_dn: 'ou=broken,dc=x' }, 'john', 'john-password');
    expect(r).toMatchObject({ ok: false, reason: 'unavailable' });
    if (!r.ok) expect(r.detail).toContain('group search failed');
  });

  it('a filter the library cannot parse is unavailable, never a guess', async () => {
    const r = await ldapAuthenticate({ ...live(), user_filter: 'not-a-filter-{username}' }, 'john', 'john-password');
    expect(r).toMatchObject({ ok: false, reason: 'unavailable' });
  });

  it('direct bind through the DN template reads the entry and groups', async () => {
    const r = await ldapAuthenticate({ ...live(), bind_mode: 'direct' }, 'John Doe', 'john-password');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.attributes['samaccountname']).toEqual(['john']);
      expect(r.groups.sort()).toEqual(['Dev', 'Ops']);
    }
  });
});
