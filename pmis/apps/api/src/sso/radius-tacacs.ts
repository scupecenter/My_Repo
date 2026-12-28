import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Package 57 (RADIUS / TACACS+): network-device authentication from
 * Settings. Native packet builders/parsers for RADIUS (RFC 2865 PAP,
 * Message-Authenticator RFC 3579) and TACACS+ (RFC 8907 header + MD5 pad
 * obfuscation, authentication START/CONTINUE). The shared secret is sealed
 * in the vault and only ever passed in by the caller; it never appears in
 * a return value, log shape or audit event. OFF by default: a configuration
 * without an allowlisted host and a sealed secret cannot activate, and
 * activation additionally requires a successful test for the exact
 * configuration fingerprint. Pure functions; UDP/TCP transport is the
 * caller's pinned door.
 */
export interface AaaConfig {
  protocol: 'radius' | 'tacacs';
  host: string;
  port: number;
  /** True when the shared secret is sealed in the vault (value not here). */
  secretSealed: boolean;
  /** SHA-256 of the sealed envelope (never the secret); rotation changes the fingerprint. */
  secretDigest?: string;
  enabled: boolean;
  timeoutMs: number;
  /** Exact allowlist at test time; part of the fingerprint. */
  allowlist?: string[];
}

export const AAA_DEFAULT_PORT = { radius: 1812, tacacs: 49 } as const;

/** Catalog registration (package 57): RADIUS/TACACS+ AAA, identity-owned, OFF by default. */
export const AAA_CONNECTOR_REGISTRATION = { kind: 'aaa', category: 'identity', owner_engine: 'identity', capabilities: ['radius', 'tacacs'] } as const;

/** Configuration refusal reasons; empty means the config may be tested. */
export function aaaConfigProblems(cfg: AaaConfig, allowlist: string[]): string[] {
  const problems: string[] = [];
  if (!cfg.host || /[\s/@]/.test(cfg.host)) problems.push('host_invalid');
  if (!allowlist.includes(cfg.host)) problems.push('host_not_allowlisted');
  if (!Number.isInteger(cfg.port) || cfg.port < 1 || cfg.port > 65535) problems.push('port_invalid');
  if (!cfg.secretSealed) problems.push('secret_not_sealed');
  if (cfg.timeoutMs < 500 || cfg.timeoutMs > 30000) problems.push('timeout_out_of_range');
  return problems;
}

export function aaaFingerprint(cfg: AaaConfig): string {
  return createHash('sha256').update(JSON.stringify({
    p: cfg.protocol, h: cfg.host.toLowerCase(), port: cfg.port, s: cfg.secretSealed, d: cfg.secretDigest ?? '',
    a: [...(cfg.allowlist ?? [])].map((h) => h.toLowerCase()).sort(), t: cfg.timeoutMs,
  })).digest('hex');
}

export function aaaActivationVerdict(input: {
  cfg: AaaConfig; allowlist: string[];
  testedFingerprint: string | null; testOk: boolean;
}): { allowed: boolean; reason: string } {
  if (!input.cfg.enabled) return { allowed: true, reason: 'off' };
  const problems = aaaConfigProblems(input.cfg, input.allowlist);
  if (problems.length) return { allowed: false, reason: problems[0]! };
  if (!input.testOk || input.testedFingerprint !== aaaFingerprint(input.cfg)) {
    return { allowed: false, reason: 'test_connection_required' };
  }
  return { allowed: true, reason: 'tested' };
}

/** Audit shape for one AAA attempt: who/where/result, never the secret. */
export function aaaAuditEvent(cfg: AaaConfig, username: string, ok: boolean): Record<string, unknown> {
  return {
    protocol: cfg.protocol, host: cfg.host, port: cfg.port,
    username, result: ok ? 'accept' : 'reject',
  };
}

export function aaaDeletePlan(protocol: 'radius' | 'tacacs'): string[] {
  return [
    `delete ${protocol} configuration`,
    `delete sealed ${protocol} shared secret`,
    `remove ${protocol} host from allowlist links`,
    'keep historical audit log read-only',
  ];
}

// ---------------------------------------------------------------- RADIUS
const RADIUS_ACCESS_REQUEST = 1;
const ATTR_USER_NAME = 1;
const ATTR_USER_PASSWORD = 2;
const ATTR_NAS_IDENTIFIER = 32;
const ATTR_MESSAGE_AUTHENTICATOR = 80;

function attribute(type: number, value: Buffer): Buffer {
  if (value.length > 253) throw new Error('radius attribute too long');
  return Buffer.concat([Buffer.from([type, value.length + 2]), value]);
}

/** PAP password hiding (RFC 2865 §5.2): MD5(secret + authenticator) XOR. */
export function radiusHidePassword(password: string, secret: string, authenticator: Buffer): Buffer {
  const plain = Buffer.from(password, 'utf8');
  const padded = Buffer.alloc(Math.max(16, Math.ceil((plain.length + 1) / 16) * 16));
  plain.copy(padded);
  const out = Buffer.alloc(padded.length);
  let previous = authenticator;
  for (let i = 0; i < padded.length; i += 16) {
    const digest = createHash('md5')
      .update(Buffer.concat([Buffer.from(secret, 'utf8'), previous])).digest();
    for (let j = 0; j < 16; j++) out[i + j] = padded[i + j]! ^ digest[j]!;
    previous = out.subarray(i, i + 16);
  }
  return out;
}

export interface RadiusRequest {
  packet: Buffer;
  identifier: number;
  authenticator: Buffer;
}

/** One Access-Request with Message-Authenticator (HMAC-MD5, RFC 3579). */
export function buildRadiusAccessRequest(input: {
  username: string; password: string; secret: string;
  nasIdentifier?: string; identifier?: number; authenticator?: Buffer;
}): RadiusRequest {
  const identifier = input.identifier ?? randomBytes(1)[0]!;
  const authenticator = input.authenticator ?? randomBytes(16);
  if (authenticator.length !== 16) throw new Error('radius authenticator must be 16 bytes');
  const attrs = Buffer.concat([
    attribute(ATTR_USER_NAME, Buffer.from(input.username, 'utf8')),
    attribute(ATTR_USER_PASSWORD, radiusHidePassword(input.password, input.secret, authenticator)),
    ...(input.nasIdentifier
      ? [attribute(ATTR_NAS_IDENTIFIER, Buffer.from(input.nasIdentifier, 'utf8'))] : []),
    attribute(ATTR_MESSAGE_AUTHENTICATOR, Buffer.alloc(16)),
  ]);
  const header = Buffer.alloc(20);
  header[0] = RADIUS_ACCESS_REQUEST;
  header[1] = identifier;
  header.writeUInt16BE(20 + attrs.length, 2);
  authenticator.copy(header, 4);
  const packet = Buffer.concat([header, attrs]);
  const mac = createHmac('md5', input.secret).update(packet).digest();
  mac.copy(packet, packet.length - 16);
  return { packet, identifier, authenticator };
}

/**
 * Verify a RADIUS response: length, identifier, and Response Authenticator
 * MD5(code+id+length+requestAuthenticator+attributes+secret). Returns the
 * code (2 Accept, 3 Reject, 11 Challenge) or null when forged/malformed.
 */
export function verifyRadiusResponse(
  packet: Buffer, requestAuthenticator: Buffer, secret: string, identifier: number,
): number | null {
  if (packet.length < 20 || packet.length > 4096) return null;
  if (packet[1] !== identifier) return null;
  if (packet.readUInt16BE(2) !== packet.length) return null;
  const expected = createHash('md5').update(Buffer.concat([
    packet.subarray(0, 4), requestAuthenticator, packet.subarray(20),
    Buffer.from(secret, 'utf8'),
  ])).digest();
  return timingSafeEqual(expected, packet.subarray(4, 20)) ? packet[0]! : null;
}

// --------------------------------------------------------------- TACACS+
export const TACACS_AUTHEN = 1;
const TACACS_START = 1;

/** TACACS+ body obfuscation pad (RFC 8907 §4.5): MD5 chain over header+secret. */
export function tacacsPad(
  sessionId: number, secret: string, version: number, seqNo: number, length: number,
): Buffer {
  const out = Buffer.alloc(length);
  let previous = Buffer.alloc(0);
  for (let i = 0; i < length; i += 16) {
    const head = Buffer.alloc(6);
    head.writeUInt32BE(sessionId >>> 0, 0);
    head[4] = version; head[5] = seqNo;
    previous = createHash('md5')
      .update(Buffer.concat([head, Buffer.from(secret, 'utf8'), previous])).digest();
    previous.copy(out, i, 0, Math.min(16, length - i));
  }
  return out;
}

export function tacacsObfuscate(
  body: Buffer, sessionId: number, secret: string, version: number, seqNo: number,
): Buffer {
  const pad = tacacsPad(sessionId, secret, version, seqNo, body.length);
  return Buffer.from(body.map((b, i) => b ^ pad[i]!));
}

/**
 * One TACACS+ authentication START packet (PAP, login): 12-byte header
 * (major 0xc minor 0, type AUTHEN, seq 1, session id, length) + obfuscated
 * body (action, priv-lvl, authen-type PAP, service LOGIN, user/port/
 * rem-addr/data lengths and values). The password travels only inside the
 * obfuscated body, never in clear.
 */
export function buildTacacsAuthenStart(input: {
  username: string; password: string; secret: string;
  sessionId?: number; port?: string; remoteAddress?: string;
}): { packet: Buffer; sessionId: number } {
  const sessionId = input.sessionId ?? randomBytes(4).readUInt32BE(0);
  const user = Buffer.from(input.username, 'utf8');
  const port = Buffer.from(input.port ?? 'tty0', 'utf8');
  const remote = Buffer.from(input.remoteAddress ?? '', 'utf8');
  const data = Buffer.from(input.password, 'utf8');
  const body = Buffer.concat([
    Buffer.from([TACACS_START, 1, 2, 1, user.length, port.length, remote.length, data.length]),
    user, port, remote, data,
  ]);
  const header = Buffer.alloc(12);
  header[0] = 0xc0; header[1] = TACACS_AUTHEN; header[2] = 1; header[3] = 0;
  header.writeUInt32BE(sessionId >>> 0, 4);
  header.writeUInt32BE(body.length, 8);
  return {
    packet: Buffer.concat([header, tacacsObfuscate(body, sessionId, input.secret, 0xc0, 1)]),
    sessionId,
  };
}

/** Parse + de-obfuscate a TACACS+ reply header/body; status byte or null. */
/** TACACS_AUTHOR / TACACS_ACCT are declared with their builders below. */
export function parseTacacsReply(
  packet: Buffer, secret: string, sessionId: number, expectedType: number = TACACS_AUTHEN,
): { status: number; serverMessage: string } | null {
  if (packet.length < 12 || packet.length > 65536) return null;
  if ((packet[0]! & 0xf0) !== 0xc0 || packet[1] !== expectedType) return null;
  if (packet[2]! % 2 !== 0) return null; // replies carry an even sequence number
  if (packet.readUInt32BE(4) !== (sessionId >>> 0)) return null;
  const length = packet.readUInt32BE(8);
  if (packet.length !== 12 + length || length < 6) return null;
  const body = tacacsObfuscate(packet.subarray(12), sessionId, secret, packet[0]!, packet[2]!);
  // Accounting reply body is msg_len(2)+data_len(2)+status(1); authen and
  // author replies are status(1)+flags/arg_cnt(1)+msg_len(2)+data_len(2).
  if (expectedType === TACACS_ACCT) {
    const msgLen = body.readUInt16BE(0);
    return { status: body[4]!, serverMessage: body.subarray(5, 5 + msgLen).toString('utf8') };
  }
  const msgLen = body.readUInt16BE(2);
  return {
    status: body[0]!,
    serverMessage: body.subarray(6, 6 + msgLen).toString('utf8'),
  };
}

/**
 * Bounded retry for the AAA probe/authentication exchange: 3 attempts with
 * fixed backoff. RADIUS retransmits the identical packet (same identifier
 * and authenticator, RFC 2865 duplicate detection); TACACS+ reconnects.
 * One dedupe key per (protocol, username, fingerprint) set, so a repeated
 * submission is recognised, never double-applied. Exhaustion is a recorded
 * failed test/audit row (the dead-letter surface is the audit log + the
 * recorded test result; no second queue is created).
 */
export function aaaRetryPlan(protocol: 'radius' | 'tacacs', username: string, fingerprint: string):
  { attempts: number; backoffMs: number[]; dedupeKey: string } {
  return {
    attempts: 3,
    backoffMs: [250, 750],
    dedupeKey: createHash('sha256').update(`${protocol}:${username.toLowerCase()}:${fingerprint}`).digest('hex'),
  };
}

/** Parse RADIUS attributes (type/value) from a packet body; malformed tails stop the parse. */
export function parseRadiusAttributes(packet: Buffer): Array<{ type: number; value: Buffer }> {
  const out: Array<{ type: number; value: Buffer }> = [];
  let off = 20;
  while (off + 2 <= packet.length) {
    const len = packet[off + 1]!;
    if (len < 2 || off + len > packet.length) break;
    out.push({ type: packet[off]!, value: packet.subarray(off + 2, off + len) });
    off += len;
  }
  return out;
}

const RADIUS_ACCOUNTING_REQUEST = 4;
const ATTR_ACCT_STATUS_TYPE = 40;
const ATTR_ACCT_SESSION_ID = 44;

/** RADIUS Accounting-Request (RFC 2866): authenticator MD5(code+id+len+zero16+attrs+secret). */
export function buildRadiusAccountingRequest(input: {
  username: string; secret: string; statusType: 1 | 2 | 3; sessionId: string;
  nasIdentifier?: string; identifier?: number;
}): RadiusRequest {
  const identifier = input.identifier ?? randomBytes(1)[0]!;
  const status = Buffer.alloc(4); status.writeUInt32BE(input.statusType, 0);
  const attrs = Buffer.concat([
    attribute(ATTR_USER_NAME, Buffer.from(input.username, 'utf8')),
    attribute(ATTR_ACCT_STATUS_TYPE, status),
    attribute(ATTR_ACCT_SESSION_ID, Buffer.from(input.sessionId, 'utf8')),
    ...(input.nasIdentifier ? [attribute(ATTR_NAS_IDENTIFIER, Buffer.from(input.nasIdentifier, 'utf8'))] : []),
    attribute(ATTR_MESSAGE_AUTHENTICATOR, Buffer.alloc(16)),
  ]);
  const header = Buffer.alloc(20);
  header[0] = RADIUS_ACCOUNTING_REQUEST; header[1] = identifier;
  header.writeUInt16BE(20 + attrs.length, 2);
  const packet = Buffer.concat([header, attrs]);
  const authenticator = createHash('md5')
    .update(Buffer.concat([packet, Buffer.from(input.secret, 'utf8')])).digest();
  authenticator.copy(packet, 4);
  const mac = createHmac('md5', input.secret).update(packet).digest();
  mac.copy(packet, packet.length - 16);
  return { packet, identifier, authenticator };
}

// ------------------------------------------------- TACACS+ author/accounting
export const TACACS_AUTHOR = 2;
export const TACACS_ACCT = 3;

function tacacsPacket(type: number, body: Buffer, secret: string, sessionId: number): Buffer {
  const header = Buffer.alloc(12);
  header[0] = 0xc0; header[1] = type; header[2] = 1; header[3] = 0;
  header.writeUInt32BE(sessionId >>> 0, 4);
  header.writeUInt32BE(body.length, 8);
  return Buffer.concat([header, tacacsObfuscate(body, sessionId, secret, 0xc0, 1)]);
}

/** TACACS+ authorization REQUEST (RFC 8907 §5): authen method/type/service, user, port,
 *  rem-addr and argument strings, obfuscated like every TACACS+ body. */
export function buildTacacsAuthorRequest(input: {
  username: string; secret: string; sessionId?: number; port?: string;
  remoteAddress?: string; args: string[]; privLvl?: number;
}): { packet: Buffer; sessionId: number } {
  const sessionId = input.sessionId ?? randomBytes(4).readUInt32BE(0);
  const user = Buffer.from(input.username, 'utf8');
  const port = Buffer.from(input.port ?? 'tty0', 'utf8');
  const remote = Buffer.from(input.remoteAddress ?? '', 'utf8');
  const args = input.args.map((a) => Buffer.from(a, 'utf8'));
  const body = Buffer.concat([
    Buffer.from([2, input.privLvl ?? 1, 2, 1, user.length, port.length, remote.length, args.length]),
    Buffer.from(args.map((a) => a.length)), user, port, remote, ...args,
  ]);
  return { packet: tacacsPacket(TACACS_AUTHOR, body, input.secret, sessionId), sessionId };
}

/** TACACS+ accounting REQUEST (RFC 8907 §6): flags (start/stop/watchdog), authen fields,
 *  user/port/rem-addr and argument strings, obfuscated. */
export function buildTacacsAccountingRequest(input: {
  username: string; secret: string; sessionId?: number; port?: string;
  remoteAddress?: string; flags: number; args: string[]; privLvl?: number;
}): { packet: Buffer; sessionId: number } {
  const sessionId = input.sessionId ?? randomBytes(4).readUInt32BE(0);
  const user = Buffer.from(input.username, 'utf8');
  const port = Buffer.from(input.port ?? 'tty0', 'utf8');
  const remote = Buffer.from(input.remoteAddress ?? '', 'utf8');
  const args = input.args.map((a) => Buffer.from(a, 'utf8'));
  const body = Buffer.concat([
    Buffer.from([input.flags & 0xff, 2, input.privLvl ?? 1, 2, 1,
      user.length, port.length, remote.length, args.length]),
    Buffer.from(args.map((a) => a.length)), user, port, remote, ...args,
  ]);
  return { packet: tacacsPacket(TACACS_ACCT, body, input.secret, sessionId), sessionId };
}
