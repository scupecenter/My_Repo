import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { lookup } from 'node:dns/promises';
import { connect, isIP, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { isBlockedAddress } from '../integrations/pinned-https';

/**
 * Package 42 live TURN probe (RFC 5766): a real Allocate against the
 * configured coturn, not a syntax check. Flow: unauthenticated Allocate ->
 * 401 with REALM/NONCE -> authenticated Allocate with the coturn REST
 * credential (username = expiry:identity, password = HMAC-SHA1 of the
 * username under the sealed turn secret), MESSAGE-INTEGRITY verified on
 * the success response, XOR-RELAYED-ADDRESS read back, then Refresh with
 * lifetime 0 releases the allocation. UDP for turn:?transport=udp (the
 * default), TCP for ?transport=tcp, TLS for turns:. The host is resolved
 * once and refused when ANY answer is non-public (same SSRF rule as the
 * LiveKit test); the socket only ever talks to a validated address.
 * Retransmits follow RFC 5389 (RTO doubling); the caller retries the
 * whole probe with backoff and dead-letters through the outbox.
 */
export interface TurnTarget { scheme: 'turn' | 'turns'; host: string; port: number; transport: 'udp' | 'tcp' }
export function parseTurnUrl(raw: string): TurnTarget | null {
  const m = /^(turns?):(.+)$/i.exec(raw.trim());
  if (!m) return null;
  let rest = m[2]!;
  let transport: 'udp' | 'tcp' = m[1]!.toLowerCase() === 'turns' ? 'tcp' : 'udp';
  const q = rest.indexOf('?');
  if (q >= 0) {
    const query = rest.slice(q + 1);
    rest = rest.slice(0, q);
    const tm = /^transport=(udp|tcp)$/i.exec(query);
    if (!tm) return null;
    transport = tm[1]!.toLowerCase() as 'udp' | 'tcp';
  }
  let host = rest;
  let port = '';
  if (rest.startsWith('[')) {
    const close = rest.indexOf(']');
    if (close < 0) return null;
    host = rest.slice(1, close);
    const tail = rest.slice(close + 1);
    if (tail.startsWith(':')) port = tail.slice(1);
    else if (tail) return null;
  } else if (rest.includes(':')) {
    const i = rest.lastIndexOf(':');
    host = rest.slice(0, i);
    port = rest.slice(i + 1);
  }
  host = host.replace(/\.$/, '').toLowerCase();
  const scheme = m[1]!.toLowerCase() as 'turn' | 'turns';
  const portNum = port ? Number(port) : scheme === 'turns' ? 5349 : 3478;
  if (!host || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return null;
  return { scheme, host, port: portNum, transport };
}

const MAGIC = 0x2112a442;
const ATTR = {
  username: 0x0006, messageIntegrity: 0x0008, errorCode: 0x0009,
  realm: 0x0014, nonce: 0x0015, xorRelayedAddress: 0x0016,
  lifetime: 0x000d, requestedTransport: 0x0019, software: 0x8022,
} as const;
function attr(type: number, value: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(value.length, 2);
  const pad = (4 - (value.length % 4)) % 4;
  return Buffer.concat([head, value, Buffer.alloc(pad)]);
}
function stunMessage(type: number, txid: Buffer, attrs: Buffer[]): Buffer {
  const body = Buffer.concat(attrs);
  const head = Buffer.alloc(20);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(body.length, 2);
  head.writeUInt32BE(MAGIC, 4);
  txid.copy(head, 8);
  return Buffer.concat([head, body]);
}
function withIntegrity(msg: Buffer, key: Buffer): Buffer {
  // MESSAGE-INTEGRITY covers the header (length adjusted to include the
  // attribute) plus all attributes before it (RFC 5389 §15.4).
  const adjusted = Buffer.from(msg);
  adjusted.writeUInt16BE(msg.length - 20 + 24, 2);
  const mac = createHmac('sha1', key).update(adjusted).digest();
  return Buffer.concat([adjusted, attr(ATTR.messageIntegrity, mac)]);
}
export interface StunResponse {
  type: number; txid: Buffer; attrs: Map<number, Buffer>;
  errorCode: number | null; realm: string | null; nonce: string | null;
  relayed: string | null; integrityOk: boolean | null;
}
export function parseStunResponse(buf: Buffer, key?: Buffer): StunResponse | null {
  if (buf.length < 20 || buf.readUInt32BE(4) !== MAGIC) return null;
  const type = buf.readUInt16BE(0);
  const length = buf.readUInt16BE(2);
  const txid = Buffer.from(buf.subarray(8, 20));
  const attrs = new Map<number, Buffer>();
  let pos = 20;
  const end = Math.min(buf.length, 20 + length);
  let integrityAt = -1;
  while (pos + 4 <= end) {
    const t = buf.readUInt16BE(pos);
    const n = buf.readUInt16BE(pos + 2);
    if (pos + 4 + n > end) break;
    if (t === ATTR.messageIntegrity) integrityAt = pos;
    attrs.set(t, Buffer.from(buf.subarray(pos + 4, pos + 4 + n)));
    pos += 4 + n + ((4 - (n % 4)) % 4);
  }
  const err = attrs.get(ATTR.errorCode);
  const errorCode = err && err.length >= 4 ? (err[2]! & 0x07) * 100 + err[3]! : null;
  let relayed: string | null = null;
  const xr = attrs.get(ATTR.xorRelayedAddress);
  if (xr && xr.length >= 8 && xr[1] === 0x01) {
    const port = xr.readUInt16BE(2) ^ (MAGIC >>> 16);
    const ip = [0, 1, 2, 3].map((i) => xr[4 + i]! ^ ((MAGIC >>> (24 - i * 8)) & 0xff)).join('.');
    relayed = `${ip}:${port}`;
  } else if (xr && xr.length >= 20 && xr[1] === 0x02) {
    relayed = 'ipv6-relay';
  }
  let integrityOk: boolean | null = null;
  if (key && integrityAt >= 0) {
    const adjusted = Buffer.from(buf.subarray(0, integrityAt));
    adjusted.writeUInt16BE(integrityAt - 20 + 24, 2);
    const mac = createHmac('sha1', key).update(adjusted).digest();
    const given = attrs.get(ATTR.messageIntegrity) ?? Buffer.alloc(0);
    integrityOk = given.length === mac.length && timingSafeEqual(given, mac);
  }
  return {
    type, txid, attrs, errorCode,
    realm: attrs.get(ATTR.realm)?.toString('utf8') ?? null,
    nonce: attrs.get(ATTR.nonce)?.toString('utf8') ?? null,
    relayed, integrityOk,
  };
}
export function buildAllocateRequest(
  txid: Buffer, auth?: { username: string; realm: string; nonce: string; key: Buffer },
): Buffer {
  const attrs = [
    attr(ATTR.requestedTransport, Buffer.from([17, 0, 0, 0])), // UDP relay
    attr(ATTR.lifetime, (() => { const b = Buffer.alloc(4); b.writeUInt32BE(60); return b; })()),
    attr(ATTR.software, Buffer.from('connect-calls-probe', 'utf8')),
  ];
  if (auth) {
    attrs.push(attr(ATTR.username, Buffer.from(auth.username, 'utf8')));
    attrs.push(attr(ATTR.realm, Buffer.from(auth.realm, 'utf8')));
    attrs.push(attr(ATTR.nonce, Buffer.from(auth.nonce, 'utf8')));
  }
  const msg = stunMessage(0x0003, txid, attrs); // Allocate request
  return auth ? withIntegrity(msg, auth.key) : msg;
}
export function buildRefreshRequest(
  txid: Buffer, auth: { username: string; realm: string; nonce: string; key: Buffer },
): Buffer {
  const zero = Buffer.alloc(4);
  const msg = stunMessage(0x0004, txid, [ // Refresh, lifetime 0 = release
    attr(ATTR.lifetime, zero),
    attr(ATTR.username, Buffer.from(auth.username, 'utf8')),
    attr(ATTR.realm, Buffer.from(auth.realm, 'utf8')),
    attr(ATTR.nonce, Buffer.from(auth.nonce, 'utf8')),
  ]);
  return withIntegrity(msg, auth.key);
}
export function turnLongTermKey(username: string, realm: string, password: string): Buffer {
  return createHash('md5').update(`${username}:${realm}:${password}`, 'utf8').digest();
}

async function resolvePublic(host: string): Promise<string> {
  if (isIP(host)) {
    if (isBlockedAddress(host)) throw new Error('the TURN address is not a public address');
    return host;
  }
  const all = await lookup(host, { all: true, verbatim: true });
  if (!all.length || all.some((a) => isBlockedAddress(a.address))) {
    throw new Error('the TURN address does not resolve to a public address');
  }
  return all[0]!.address;
}

/** One request/response exchange with RFC 5389 retransmit (UDP) or one
 * framed exchange (TCP/TLS, 2-byte length is inside the STUN header). */
function exchange(
  target: TurnTarget, address: string, payload: Buffer, timeoutMs: number,
): Promise<Buffer> {
  if (target.transport === 'udp' && target.scheme === 'turn') {
    return new Promise((resolve, reject) => {
      const sock = createSocket(isIP(address) === 6 ? 'udp6' : 'udp4');
      let rto = 500;
      let timer: NodeJS.Timeout;
      const deadline = Date.now() + timeoutMs;
      const fail = (e: Error) => { clearTimeout(timer); sock.close(); reject(e); };
      const send = () => {
        sock.send(payload, target.port, address, (e) => { if (e) fail(e); });
        timer = setTimeout(() => {
          if (Date.now() + rto > deadline) { fail(new Error('the TURN server did not answer the Allocate request')); return; }
          rto = Math.min(rto * 2, 4000);
          send();
        }, rto);
      };
      sock.once('error', fail);
      sock.once('message', (m) => { clearTimeout(timer); sock.close(); resolve(Buffer.from(m)); });
      send();
    });
  }
  return new Promise((resolve, reject) => {
    const sock: Socket = target.scheme === 'turns'
      ? tlsConnect({ host: address, port: target.port, servername: target.host, rejectUnauthorized: true, minVersion: 'TLSv1.2' })
      : connect(target.port, address);
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => { sock.destroy(); reject(new Error('the TURN server did not answer the Allocate request')); }, timeoutMs);
    sock.once('error', (e) => { clearTimeout(timer); reject(new Error(`the TURN server is unreachable: ${e.message}`)); });
    sock.once(target.scheme === 'turns' ? 'secureConnect' : 'connect', () => sock.write(payload));
    sock.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      if (buf.length >= 20 && buf.length >= 20 + buf.readUInt16BE(2)) {
        clearTimeout(timer);
        sock.destroy();
        resolve(buf.subarray(0, 20 + buf.readUInt16BE(2)));
      }
    });
  });
}

export interface TurnProbeResult { ok: boolean; detail: string; relayed: string | null }
/** Live allocation probe with the coturn REST credential derived from the
 * sealed secret. Never logs the credential; releases the allocation. */
export async function probeTurnAllocation(
  turnUrl: string, username: string, credential: string, timeoutMs = 8000,
): Promise<TurnProbeResult> {
  const target = parseTurnUrl(turnUrl);
  if (!target) return { ok: false, detail: 'the TURN address could not be parsed for the live probe', relayed: null };
  const address = await resolvePublic(target.host);
  const firstTxid = randomBytes(12);
  const first = parseStunResponse(await exchange(target, address, buildAllocateRequest(firstTxid), timeoutMs));
  if (!first || !first.txid.equals(firstTxid)) {
    return { ok: false, detail: 'the TURN server answered a non-STUN or mismatched response', relayed: null };
  }
  // An allocation granted without auth proves nothing about the sealed
  // secret the clients will present, so it is not a passing proof.
  if (first.type === 0x0103 && first.relayed) {
    return { ok: false, detail: 'the TURN server allocated without auth, so the sealed TURN secret is unproved; require authentication on the TURN server', relayed: null };
  }
  if (first.errorCode !== 401 || !first.realm || !first.nonce) {
    return { ok: false, detail: `the TURN server refused Allocate (error ${first.errorCode ?? first.type})`, relayed: null };
  }
  const key = turnLongTermKey(username, first.realm, credential);
  const auth = { username, realm: first.realm, nonce: first.nonce, key };
  const secondTxid = randomBytes(12);
  const second = parseStunResponse(
    await exchange(target, address, buildAllocateRequest(secondTxid, auth), timeoutMs), key);
  if (!second || !second.txid.equals(secondTxid)) {
    return { ok: false, detail: 'the TURN server answered a non-STUN or mismatched response to the authenticated Allocate', relayed: null };
  }
  if (second.type !== 0x0103 || !second.relayed) {
    return { ok: false, detail: `the TURN server refused the authenticated Allocate (error ${second.errorCode ?? second.type}); check the sealed TURN secret`, relayed: null };
  }
  if (second.integrityOk !== true) {
    return { ok: false, detail: 'the TURN Allocate response carried no verified MESSAGE-INTEGRITY', relayed: null };
  }
  // Release the allocation; a failed release still proved the allocation.
  await exchange(target, address, buildRefreshRequest(randomBytes(12), auth), 3000).catch((err: unknown) => { console.warn('[p1] turn-probe.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
  return {
    ok: true,
    detail: `TURN allocation succeeded over ${target.scheme}/${target.transport} (relayed ${second.relayed}, integrity verified)`,
    relayed: second.relayed,
  };
}
