import { connect as netConnect, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';

export interface LdapTestConfig {
  url: string; start_tls: boolean; bind_dn: string; bind_password: string | null;
  timeout_ms: number; tls_reject_unauthorized: boolean;
}
export interface LdapTestResult { ok: boolean; detail: string; host?: string; port?: number; tls?: boolean }

/** Minimal BER length/value encoding for one LDAP BindRequest (no dependency). */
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
export function ldapBindRequest(bindDn: string, password: string): Buffer {
  const body = Buffer.concat([
    tlv(0x02, Buffer.from([3])), // version 3
    tlv(0x04, Buffer.from(bindDn, 'utf8')),
    tlv(0x80, Buffer.from(password, 'utf8')), // simple authentication
  ]);
  const message = Buffer.concat([tlv(0x02, Buffer.from([1])), tlv(0x60, body)]); // messageID 1, BindRequest
  return tlv(0x30, message);
}
/** The resultCode of the first BindResponse in a buffer, or null when it is not one yet. */
export function ldapStartTlsRequest(): Buffer {
  const body = tlv(0x80, Buffer.from('1.3.6.1.4.1.1466.20037', 'utf8')); // requestName: StartTLS
  const message = Buffer.concat([tlv(0x02, Buffer.from([1])), tlv(0x77, body)]); // ExtendedRequest
  return tlv(0x30, message);
}
export function ldapBindResultCode(buf: Buffer): number | null {
  // SEQUENCE, messageID INTEGER, [APPLICATION 1] BindResponse, resultCode ENUMERATED
  let i = 0;
  const readLen = (): number | null => {
    if (i >= buf.length) return null;
    const b = buf[i++]!;
    if (b < 128) return b;
    const n = b & 0x7f;
    if (n === 0 || n > 4 || i + n > buf.length) return null;
    let v = 0;
    for (let k = 0; k < n; k++) v = (v << 8) | buf[i++]!;
    return v;
  };
  if (buf[i++] !== 0x30 || readLen() === null) return null;
  if (buf[i++] !== 0x02) return null;
  const idLen = readLen();
  if (idLen === null) return null;
  i += idLen;
  const appTag = buf[i++];
  if ((appTag !== 0x61 && appTag !== 0x78) || readLen() === null) return null;
  if (buf[i++] !== 0x0a) return null;
  const codeLen = readLen();
  if (codeLen === null || i + codeLen > buf.length) return null;
  let code = 0;
  for (let k = 0; k < codeLen; k++) code = (code << 8) | buf[i++]!;
  return code;
}

const BLOCKED_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal', 'metadata.google']);

/**
 * Test-connection for LDAP: one bind with the configured service account (anonymous when no bind DN),
 * short timeout, no search and nothing written. Fake-safe: documentation/test addresses answer
 * ok:false without any network call, and every failure is a detail string, never a throw and never
 * the password. The host is admin-configured (a directory usually lives on the LAN, so private
 * addresses are allowed); cloud metadata addresses are refused.
 */
export async function ldapBindTest(cfg: LdapTestConfig): Promise<LdapTestResult> {
  let u: URL;
  try { u = new URL(cfg.url); } catch { return { ok: false, detail: 'The LDAP address is not a valid ldap:// or ldaps:// URL.' }; }
  if (u.protocol !== 'ldap:' && u.protocol !== 'ldaps:') return { ok: false, detail: 'The LDAP address must start with ldap:// or ldaps://.' };
  const host = u.hostname.toLowerCase();
  const useTls = u.protocol === 'ldaps:';
  const port = u.port ? Number(u.port) : useTls ? 636 : 389;
  if (!host || BLOCKED_HOSTS.has(host)) return { ok: false, detail: 'That LDAP host is not allowed.' };
  if (host.endsWith('.invalid') || host.endsWith('.test') || host === 'example.com' || host.endsWith('.example.com') || host.endsWith('.example')) {
    return { ok: false, host, port, tls: useTls, detail: 'This is a test/example address, not a real directory. Enter the real LDAP server address first.' };
  }
  const timeout = Math.min(30_000, Math.max(500, cfg.timeout_ms || 5000));
  return new Promise<LdapTestResult>((resolve) => {
    let done = false;
    const finish = (r: LdapTestResult) => { if (!done) { done = true; try { socket.destroy(); } catch { /* already closed */ } resolve(r); } };
    let socket: Socket = useTls
      ? tlsConnect({ host, port, servername: host, rejectUnauthorized: cfg.tls_reject_unauthorized !== false, timeout })
      : netConnect({ host, port, timeout });
    const chunks: Buffer[] = [];
    let startTlsPending = !useTls && cfg.start_tls === true;
    const sendBind = () => socket.write(ldapBindRequest(cfg.bind_dn || '', cfg.bind_dn ? (cfg.bind_password ?? '') : ''));
    socket.on('timeout', () => finish({ ok: false, host, port, tls: useTls, detail: `The LDAP server did not answer within ${timeout} ms.` }));
    socket.on('error', (e: Error) => finish({ ok: false, host, port, tls: useTls, detail: `The LDAP server cannot be reached: ${e.message}` }));
    socket.on(useTls ? 'secureConnect' : 'connect', () => {
      if (startTlsPending) socket.write(ldapStartTlsRequest());
      else sendBind();
    });
    const onData = (d: Buffer) => {
      chunks.push(d);
      const code = ldapBindResultCode(Buffer.concat(chunks));
      if (code === null) return;
      if (startTlsPending) {
        if (code !== 0) { finish({ ok: false, host, port, tls: true, detail: `The LDAP server refused StartTLS (result code ${code}). Use ldaps:// or check the server TLS settings.` }); return; }
        startTlsPending = false;
        chunks.length = 0;
        const plain = socket;
        plain.removeAllListeners('data');
        socket = tlsConnect({ socket: plain, servername: host, rejectUnauthorized: cfg.tls_reject_unauthorized !== false });
        socket.on('secureConnect', sendBind);
        socket.on('error', (e: Error) => finish({ ok: false, host, port, tls: true, detail: `StartTLS failed: ${e.message}` }));
        socket.on('data', onData);
        return;
      }
      finish(code === 0
        ? { ok: true, host, port, tls: useTls, detail: cfg.bind_dn ? 'The LDAP server answered and the service account bind succeeded.' : 'The LDAP server answered and the anonymous bind succeeded.' }
        : { ok: false, host, port, tls: useTls || cfg.start_tls === true, detail: `The LDAP server refused the bind (result code ${code}). Check the bind DN and password.` });
    };
    socket.on('data', onData);
    socket.on('close', () => finish({ ok: false, host, port, tls: useTls, detail: 'The LDAP server closed the connection without a bind answer.' }));
  });
}
