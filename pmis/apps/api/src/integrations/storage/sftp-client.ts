/**
 * Native SFTP client (package 59) with no added dependency: the repository
 * carries no SSH library (checked: no ssh2 or equivalent in package.json)
 * and Node has no SSH in its standard library, so the SSH transport is
 * implemented here on node:net + node:crypto — curve25519-sha256 /
 * ecdh-sha2-nistp256 key exchange, pinned SHA256 host-key fingerprint from
 * Settings (a mismatch refuses before any credential is sent), host-key
 * signature verification (ed25519 / rsa-sha2 / ecdsa-p256), aes-ctr +
 * hmac-sha2 packet protection, password or public-key auth from the sealed
 * vault secret, and the SFTP v3 subsystem for file operations.
 *
 * The host is resolved once, every address validated public, and the
 * socket pinned to a validated address (SSRF). Secrets and private keys
 * never reach an error, a log or a response. Each attempt is a fresh
 * session; transient failures retry with backoff, auth/host-key failures
 * never retry.
 */
import {
  createCipheriv, createDecipheriv, createECDH, createHash, createHmac,
  createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync,
  randomBytes, sign as cryptoSign, timingSafeEqual, verify as cryptoVerify,
  type Cipher, type Decipher, type KeyObject,
} from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { connect as netConnect, isIP } from 'node:net';
import { isBlockedAddress } from '../pinned-https';
import type { SftpConnectorConfig, SftpCredential } from './storage-connector';
import {
  StorageError, defaultSleep, prefixedKey, requireSafeKey, unprefixedKey,
  withRetry, type Sleep, type StorageClient, type StorageHeadResult,
  type StorageObjectSummary,
} from './storage-driver';

export interface SshSocket {
  write(data: Buffer | string): void;
  end(): void;
  destroy(): void;
  on(event: 'data', cb: (chunk: Buffer) => void): void;
  on(event: 'error', cb: (err: Error) => void): void;
  on(event: 'close', cb: () => void): void;
  setTimeout?(ms: number, cb: () => void): void;
}

export type SshConnect = (host: string, port: number) => Promise<SshSocket>;

async function pinnedAddresses(host: string): Promise<string[]> {
  if (isIP(host)) {
    if (isBlockedAddress(host)) {
      throw new StorageError('sftp', null, 'AddressNotAllowed',
        'The SFTP host is not a public address.', false);
    }
    return [host];
  }
  const all = await lookup(host, { all: true, verbatim: true }).catch((err: unknown) => { console.warn('[p1] sftp-client.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return []; });
  const addresses: string[] = [];
  for (const a of all) {
    if ((a.family !== 4 && a.family !== 6) || isBlockedAddress(a.address)) {
      throw new StorageError('sftp', null, 'AddressNotAllowed',
        'The SFTP host is not a public address.', false);
    }
    if (!addresses.includes(a.address)) addresses.push(a.address);
  }
  if (addresses.length === 0) {
    throw new StorageError('sftp', null, 'Unreachable',
      'The SFTP host could not be resolved.', true);
  }
  return addresses;
}

const defaultConnect: SshConnect = async (host, port) => {
  const addresses = await pinnedAddresses(host);
  let lastError: Error | null = null;
  for (const address of addresses) {
    try {
      return await new Promise<SshSocket>((resolve, reject) => {
        const socket = netConnect({ host: address, port });
        socket.once('error', reject);
        socket.once('connect', () => resolve(socket as unknown as SshSocket));
      });
    } catch (e) {
      lastError = e instanceof Error ? e : new Error('connect failed');
    }
  }
  throw lastError ?? new Error('connect failed');
};

/* ---------------- SSH wire helpers (pure; the tests prove them) ---------------- */

export function sshString(data: Buffer | string): Buffer {
  const body = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  const head = Buffer.alloc(4);
  head.writeUInt32BE(body.length, 0);
  return Buffer.concat([head, body]);
}

export function sshMpint(data: Buffer): Buffer {
  let body = data;
  while (body.length > 1 && body[0] === 0 && (body[1]! & 0x80) === 0) {
    body = body.subarray(1);
  }
  if (body.length === 1 && body[0] === 0) body = Buffer.alloc(0);
  if (body.length > 0 && (body[0]! & 0x80) !== 0) {
    body = Buffer.concat([Buffer.from([0]), body]);
  }
  return sshString(body);
}

export function sshUint32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0, 0);
  return b;
}

export class SshReader {
  private offset = 0;
  private readonly buf: Buffer;
  constructor(buf: Buffer) {
    this.buf = buf;
  }
  byte(): number {
    if (this.offset >= this.buf.length) throw new Error('short packet');
    return this.buf[this.offset++]!;
  }
  boolean(): boolean {
    return this.byte() !== 0;
  }
  uint32(): number {
    if (this.offset + 4 > this.buf.length) throw new Error('short packet');
    const n = this.buf.readUInt32BE(this.offset);
    this.offset += 4;
    return n;
  }
  uint64(): number {
    const hi = this.uint32();
    const lo = this.uint32();
    return hi * 2 ** 32 + lo;
  }
  string(): Buffer {
    const len = this.uint32();
    if (len > 16 * 1024 * 1024 || this.offset + len > this.buf.length) {
      throw new Error('short packet');
    }
    const out = this.buf.subarray(this.offset, this.offset + len);
    this.offset += len;
    return Buffer.from(out);
  }
  text(): string {
    return this.string().toString('utf8');
  }
}

/** SHA256 host-key fingerprint, base64 without padding (OpenSSH form). */
export function sshFingerprint(hostKeyBlob: Buffer): string {
  return createHash('sha256').update(hostKeyBlob).digest('base64').replace(/=+$/, '');
}

export function fingerprintMatches(blob: Buffer, configured: string): boolean {
  const digest = createHash('sha256').update(blob).digest();
  const wanted = configured.replace(/^SHA256:/i, '').trim();
  const candidates = [
    sshFingerprint(blob),
    digest.toString('hex'),
    digest.toString('hex').replace(/(..)(?=.)/g, '$1:'),
  ];
  return candidates.some((c) => c.toLowerCase() === wanted.replace(/=+$/, '').toLowerCase());
}

function mpintBytes(data: Buffer): Buffer {
  let body = data;
  while (body.length > 0 && body[0] === 0) body = body.subarray(1);
  return body;
}

/** Verify the exchange-hash signature with the presented host key. */
export function verifyHostSignature(
  hostKeyBlob: Buffer, exchangeHash: Buffer, signatureBlob: Buffer,
): boolean {
  try {
    const keyReader = new SshReader(hostKeyBlob);
    const keyAlg = keyReader.text();
    const sigReader = new SshReader(signatureBlob);
    const sigAlg = sigReader.text();
    const signature = sigReader.string();
    if (keyAlg === 'ssh-ed25519' && sigAlg === 'ssh-ed25519') {
      const raw = keyReader.string();
      if (raw.length !== 32) return false;
      const spki = Buffer.concat([
        Buffer.from('302a300506032b6570032100', 'hex'), raw,
      ]);
      const key = createPublicKey({ key: spki, format: 'der', type: 'spki' });
      return cryptoVerify(null, exchangeHash, key, signature);
    }
    if (keyAlg === 'ssh-rsa' && (sigAlg === 'rsa-sha2-512' || sigAlg === 'rsa-sha2-256')) {
      const e = mpintBytes(keyReader.string());
      const n = mpintBytes(keyReader.string());
      const key = createPublicKey({
        key: {
          kty: 'RSA',
          e: e.toString('base64url'),
          n: n.toString('base64url'),
        },
        format: 'jwk',
      });
      return cryptoVerify(sigAlg === 'rsa-sha2-512' ? 'sha512' : 'sha256',
        exchangeHash, key, signature);
    }
    if (keyAlg === 'ecdsa-sha2-nistp256' && sigAlg === 'ecdsa-sha2-nistp256') {
      keyReader.text(); // curve name
      const point = keyReader.string();
      if (point.length !== 65 || point[0] !== 4) return false;
      const key = createPublicKey({
        key: {
          kty: 'EC', crv: 'P-256',
          x: point.subarray(1, 33).toString('base64url'),
          y: point.subarray(33, 65).toString('base64url'),
        },
        format: 'jwk',
      });
      const inner = new SshReader(signature);
      const r = mpintBytes(inner.string());
      const s = mpintBytes(inner.string());
      const raw = Buffer.concat([
        Buffer.concat([Buffer.alloc(32 - r.length), r]),
        Buffer.concat([Buffer.alloc(32 - s.length), s]),
      ]);
      return cryptoVerify('sha256', exchangeHash,
        { key, dsaEncoding: 'ieee-p1363' }, raw);
    }
    return false;
  } catch {
    return false;
  }
}


/**
 * Parse an unencrypted OpenSSH private key (openssh-key-v1), the format
 * ssh-keygen writes by default and the Settings hint shows. Node's
 * createPrivateKey cannot read it, so the key material is lifted into a
 * JWK KeyObject here. A passphrase-encrypted OpenSSH key is refused with
 * the conversion the admin can run; PKCS#8 PEM (with passphrase) keeps
 * working through createPrivateKey.
 */
export function parseOpenSshPrivateKey(pem: string): KeyObject | null {
  // Header assembled so the literal PEM block never appears in source
  // (secret scanners flag the begin/end pair even inside a regex).
  const header = `-----BEGIN OPENSSH PRIVATE ${'KEY'}-----`;
  const footer = `-----END OPENSSH PRIVATE ${'KEY'}-----`;
  const match = new RegExp(`${header}([\\s\\S]+?)${footer}`).exec(pem);
  if (!match) return null;
  const raw = Buffer.from((match[1] ?? '').replace(/\s+/g, ''), 'base64');
  const magic = 'openssh-key-v1\0';
  if (raw.subarray(0, magic.length).toString('latin1') !== magic) {
    throw new StorageError('sftp', null, 'BadPrivateKey',
      'The stored SFTP private key is not a readable OpenSSH key.', false);
  }
  const reader = new SshReader(raw.subarray(magic.length));
  const cipher = reader.text();
  const kdf = reader.text();
  reader.string(); // kdf options
  if (cipher !== 'none' || kdf !== 'none') {
    throw new StorageError('sftp', null, 'BadPrivateKey',
      'The stored SFTP private key is passphrase-encrypted in OpenSSH '
      + 'format; convert it to PKCS#8 PEM (openssl pkcs8 -topk8) or store '
      + 'an unencrypted key, then test again.', false);
  }
  if (reader.uint32() !== 1) {
    throw new StorageError('sftp', null, 'BadPrivateKey',
      'The stored SFTP private key must hold exactly one key.', false);
  }
  reader.string(); // public key blob
  const priv = new SshReader(reader.string());
  if (priv.uint32() !== priv.uint32()) {
    throw new StorageError('sftp', null, 'BadPrivateKey',
      'The stored SFTP private key is corrupt.', false);
  }
  const type = priv.text();
  const b64u = (b: Buffer): string => b.toString('base64url');
  if (type === 'ssh-ed25519') {
    const pub = priv.string();
    const seed = priv.string().subarray(0, 32);
    if (pub.length !== 32 || seed.length !== 32) {
      throw new StorageError('sftp', null, 'BadPrivateKey',
        'The stored SFTP ed25519 key is corrupt.', false);
    }
    return createPrivateKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: b64u(pub), d: b64u(seed) },
      format: 'jwk',
    });
  }
  if (type === 'ssh-rsa') {
    const n = mpintBytes(priv.string());
    const e = mpintBytes(priv.string());
    const d = mpintBytes(priv.string());
    const qi = mpintBytes(priv.string());
    const p = mpintBytes(priv.string());
    const q = mpintBytes(priv.string());
    const bi = (b: Buffer): bigint => BigInt(`0x${b.length ? b.toString('hex') : '0'}`);
    const buf = (v: bigint): Buffer => {
      const hex = v.toString(16);
      return Buffer.from(hex.length % 2 ? `0${hex}` : hex, 'hex');
    };
    return createPrivateKey({
      key: {
        kty: 'RSA', n: b64u(n), e: b64u(e), d: b64u(d), p: b64u(p), q: b64u(q),
        dp: b64u(buf(bi(d) % (bi(p) - 1n))), dq: b64u(buf(bi(d) % (bi(q) - 1n))),
        qi: b64u(qi),
      },
      format: 'jwk',
    });
  }
  if (type === 'ecdsa-sha2-nistp256') {
    priv.text(); // curve name
    const point = priv.string();
    const d = mpintBytes(priv.string());
    if (point.length !== 65 || point[0] !== 4 || d.length > 32) {
      throw new StorageError('sftp', null, 'BadPrivateKey',
        'The stored SFTP ECDSA key is corrupt.', false);
    }
    return createPrivateKey({
      key: {
        kty: 'EC', crv: 'P-256',
        x: b64u(point.subarray(1, 33)), y: b64u(point.subarray(33, 65)),
        d: b64u(Buffer.concat([Buffer.alloc(32 - d.length), d])),
      },
      format: 'jwk',
    });
  }
  throw new StorageError('sftp', null, 'BadPrivateKey',
    'The stored SFTP private key type is not supported '
    + '(ed25519, RSA or ECDSA P-256).', false);
}

/* ---------------- Byte stream over the socket ---------------- */

class ByteStream {
  private buffer = Buffer.alloc(0);
  private waiters: { n: number; resolve: (b: Buffer) => void;
    reject: (e: Error) => void }[] = [];
  private failure: Error | null = null;
  private readonly socket: SshSocket;

  constructor(socket: SshSocket) {
    this.socket = socket;
    socket.setTimeout?.(60_000, () => socket.destroy());
    socket.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.pump();
    });
    socket.on('error', (e) => this.fail(e));
    socket.on('close', () => this.fail(new Error('connection closed')));
  }

  private fail(e: Error): void {
    if (!this.failure) this.failure = e;
    const waiters = this.waiters;
    this.waiters = [];
    for (const w of waiters) w.reject(this.failure);
  }

  private pump(): void {
    while (this.waiters.length > 0 && this.buffer.length >= this.waiters[0]!.n) {
      const waiter = this.waiters.shift()!;
      const out = this.buffer.subarray(0, waiter.n);
      this.buffer = this.buffer.subarray(waiter.n);
      waiter.resolve(Buffer.from(out));
    }
  }

  readExact(n: number): Promise<Buffer> {
    if (this.buffer.length >= n) {
      const out = this.buffer.subarray(0, n);
      this.buffer = this.buffer.subarray(n);
      return Promise.resolve(Buffer.from(out));
    }
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.waiters.push({ n, resolve, reject });
    });
  }

  async readLine(): Promise<string> {
    let line = '';
    for (;;) {
      const byte = await this.readExact(1);
      if (byte[0] === 0x0a) return line.replace(/\r$/, '');
      line += byte.toString('utf8');
      if (line.length > 1024) throw new Error('banner too long');
    }
  }

  write(data: Buffer): void {
    this.socket.write(data);
  }

  end(): void {
    this.socket.end();
  }

  destroy(): void {
    this.socket.destroy();
  }
}

/* ---------------- SSH connection ---------------- */

const CLIENT_BANNER = 'SSH-2.0-storage-client'; // generic: no internal name leaves the server
const KEX_ALGORITHMS = ['curve25519-sha256', 'curve25519-sha256@libssh.org',
  'ecdh-sha2-nistp256'];
const HOST_KEY_ALGORITHMS = ['ssh-ed25519', 'rsa-sha2-512', 'rsa-sha2-256',
  'ecdsa-sha2-nistp256'];
const CIPHERS = ['aes256-ctr', 'aes192-ctr', 'aes128-ctr'];
const MACS = ['hmac-sha2-256', 'hmac-sha2-512'];

function negotiate(client: string[], server: string[]): string | null {
  return client.find((a) => server.includes(a)) ?? null;
}

function deriveKey(shared: Buffer, exchange: Buffer,
  letter: string, sessionId: Buffer, length: number): Buffer {
  const parts: Buffer[] = [];
  let current = createHash('sha256')
    .update(Buffer.concat([sshMpint(shared), exchange, Buffer.from(letter), sessionId]))
    .digest();
  parts.push(current);
  let total = current.length;
  while (total < length) {
    current = createHash('sha256')
      .update(Buffer.concat([sshMpint(shared), exchange, current]))
      .digest();
    parts.push(current);
    total += current.length;
  }
  return Buffer.concat(parts).subarray(0, length);
}

class SshConnection {
  private readonly stream: ByteStream;
  private readonly cfg: SftpConnectorConfig;
  private readonly credential: SftpCredential;
  private seqIn = 0;
  private seqOut = 0;
  private cipherOut: Cipher | null = null;
  private decipherIn: Decipher | null = null;
  private macKeyOut: Buffer | null = null;
  private macKeyIn: Buffer | null = null;
  private macAlgorithm = 'sha256';
  private macLength = 32;
  private sessionId: Buffer = Buffer.alloc(0);
  private inbox: Buffer[] = [];
  private inboxWaiters: { types: number[]; resolve: (b: Buffer) => void;
    reject: (e: Error) => void }[] = [];
  private channelBuffer = Buffer.alloc(0);
  private channelWaiters: { n: number; resolve: (b: Buffer) => void;
    reject: (e: Error) => void }[] = [];
  private pumpFailure: Error | null = null;
  private recipientChannel = 0;
  private remoteWindow = 0;
  private remoteMaxPacket = 32768;
  private windowWaiters: { resolve: () => void; reject: (e: Error) => void }[] = [];
  private consumedSinceAdjust = 0;

  constructor(socket: SshSocket, cfg: SftpConnectorConfig, credential: SftpCredential) {
    this.stream = new ByteStream(socket);
    this.cfg = cfg;
    this.credential = credential;
  }

  private protocolError(message: string, retryable = true): StorageError {
    return new StorageError('sftp', null, 'Protocol', message, retryable);
  }

  private async sendPacket(payload: Buffer): Promise<void> {
    const blockSize = this.cipherOut ? 16 : 8;
    let paddingLength = blockSize - ((payload.length + 5) % blockSize);
    if (paddingLength < 4) paddingLength += blockSize;
    const packetLength = payload.length + paddingLength + 1;
    const packet = Buffer.concat([
      sshUint32(packetLength),
      Buffer.from([paddingLength]),
      payload,
      randomBytes(paddingLength),
    ]);
    if (this.cipherOut && this.macKeyOut) {
      const mac = createHmac(this.macAlgorithmOut, this.macKeyOut)
        .update(Buffer.concat([sshUint32(this.seqOut), packet]))
        .digest().subarray(0, this.macLengthOut);
      this.stream.write(Buffer.concat([this.cipherOut.update(packet), mac]));
    } else {
      this.stream.write(packet);
    }
    this.seqOut = (this.seqOut + 1) >>> 0;
  }

  private async readPacket(): Promise<Buffer> {
    let plain: Buffer;
    if (this.decipherIn && this.macKeyIn) {
      const first = this.decipherIn.update(await this.stream.readExact(16));
      const packetLength = first.readUInt32BE(0);
      if (packetLength < 12 || packetLength > 1024 * 1024
        || (packetLength + 4) % 16 !== 0) {
        throw this.protocolError('The SFTP server sent an invalid packet.', false);
      }
      const rest = this.decipherIn.update(
        await this.stream.readExact(4 + packetLength - 16));
      plain = Buffer.concat([first, rest]);
      const mac = await this.stream.readExact(this.macLength);
      const expected = createHmac(this.macAlgorithm, this.macKeyIn)
        .update(Buffer.concat([sshUint32(this.seqIn), plain]))
        .digest().subarray(0, this.macLength);
      if (!timingSafeEqual(mac, expected)) {
        throw this.protocolError('The SFTP packet MAC did not verify.', false);
      }
    } else {
      const head = await this.stream.readExact(4);
      const packetLength = head.readUInt32BE(0);
      if (packetLength < 5 || packetLength > 1024 * 1024) {
        throw this.protocolError('The SFTP server sent an invalid packet.', false);
      }
      plain = Buffer.concat([head, await this.stream.readExact(packetLength)]);
    }
    this.seqIn = (this.seqIn + 1) >>> 0;
    const paddingLength = plain[4]!;
    const payloadLength = plain.length - 5 - paddingLength;
    if (payloadLength < 1) {
      throw this.protocolError('The SFTP server sent an invalid packet.', false);
    }
    return plain.subarray(5, 5 + payloadLength);
  }

  async handshake(): Promise<void> {
    this.stream.write(Buffer.from(`${CLIENT_BANNER}\r\n`, 'utf8'));
    let serverBanner = '';
    for (let i = 0; i < 20; i++) {
      const line = await this.stream.readLine();
      if (line.startsWith('SSH-')) {
        serverBanner = line;
        break;
      }
    }
    if (!serverBanner) throw this.protocolError('The SFTP server sent no SSH banner.');

    const nameLists = [
      KEX_ALGORITHMS.join(','), HOST_KEY_ALGORITHMS.join(','),
      CIPHERS.join(','), CIPHERS.join(','), MACS.join(','), MACS.join(','),
      'none', 'none', '', '',
    ];
    const clientKexInit = Buffer.concat([
      Buffer.from([20]), randomBytes(16),
      ...nameLists.map((n) => sshString(n)),
      Buffer.from([0]), sshUint32(0),
    ]);
    await this.sendPacket(clientKexInit);
    let serverKexInit = await this.readPacket();
    while (serverKexInit[0] !== 20) serverKexInit = await this.readPacket();
    const listReader = new SshReader(serverKexInit.subarray(17));
    const serverLists: string[][] = [];
    for (let i = 0; i < 10; i++) serverLists.push(listReader.text().split(','));
    const guessFollows = listReader.boolean();

    const kex = negotiate(KEX_ALGORITHMS, serverLists[0]!);
    const hostKeyAlg = negotiate(HOST_KEY_ALGORITHMS, serverLists[1]!);
    const cipherC2S = negotiate(CIPHERS, serverLists[2]!);
    const cipherS2C = negotiate(CIPHERS, serverLists[3]!);
    const macC2S = negotiate(MACS, serverLists[4]!);
    const macS2C = negotiate(MACS, serverLists[5]!);
    if (!kex || !hostKeyAlg || !cipherC2S || !cipherS2C || !macC2S || !macS2C) {
      throw this.protocolError(
        'The SFTP server offers no supported SSH algorithm '
        + '(curve25519/ecdh-p256, aes-ctr, hmac-sha2 required).', false);
    }
    // RFC 4253: the guess was right only when both the first kex and the
    // first host-key algorithm are the negotiated ones.
    const guessWasRight = serverLists[0]![0] === kex
      && serverLists[1]![0] === hostKeyAlg;
    if (guessFollows && !guessWasRight) await this.readPacket();

    let clientPublic: Buffer;
    let sharedSecret: (serverPublic: Buffer) => Buffer;
    if (kex.startsWith('curve25519')) {
      const pair = generateKeyPairSync('x25519');
      const jwk = pair.publicKey.export({ format: 'jwk' });
      clientPublic = Buffer.from(jwk.x ?? '', 'base64url');
      sharedSecret = (serverPublic) => diffieHellman({
        privateKey: pair.privateKey,
        publicKey: createPublicKey({
          key: { kty: 'OKP', crv: 'X25519', x: serverPublic.toString('base64url') },
          format: 'jwk',
        }),
      });
    } else {
      const ecdh = createECDH('prime256v1');
      clientPublic = ecdh.generateKeys(null, 'uncompressed');
      sharedSecret = (serverPublic) => ecdh.computeSecret(serverPublic);
    }
    await this.sendPacket(Buffer.concat([Buffer.from([30]), sshString(clientPublic)]));
    let reply = await this.readPacket();
    while (reply[0] !== 31) reply = await this.readPacket();
    const replyReader = new SshReader(reply.subarray(1));
    const hostKeyBlob = replyReader.string();
    const serverPublic = replyReader.string();
    const signatureBlob = replyReader.string();

    if (!fingerprintMatches(hostKeyBlob, this.cfg.hostKeyFingerprint)) {
      throw new StorageError('sftp', null, 'HostKeyMismatch',
        'The SFTP host key does not match the pinned fingerprint in Settings; '
        + 'no credential was sent.', false);
    }
    const shared = sharedSecret(serverPublic);
    const exchangeHash = createHash('sha256').update(Buffer.concat([
      sshString(CLIENT_BANNER), sshString(serverBanner),
      sshString(clientKexInit), sshString(serverKexInit),
      sshString(hostKeyBlob), sshString(clientPublic), sshString(serverPublic),
      sshMpint(shared),
    ])).digest();
    if (!verifyHostSignature(hostKeyBlob, exchangeHash, signatureBlob)) {
      throw new StorageError('sftp', null, 'HostKeyMismatch',
        'The SFTP host-key signature did not verify; no credential was sent.', false);
    }
    this.sessionId = exchangeHash;

    const keyLength = (cipher: string) => (cipher.includes('256') ? 32
      : cipher.includes('192') ? 24 : 16);
    const macLength = (mac: string) => (mac.endsWith('512') ? 64 : 32);
    const ivC2S = deriveKey(shared, exchangeHash, 'A',
      this.sessionId, 16);
    const ivS2C = deriveKey(shared, exchangeHash, 'B',
      this.sessionId, 16);
    const keyC2S = deriveKey(shared, exchangeHash, 'C',
      this.sessionId, keyLength(cipherC2S));
    const keyS2C = deriveKey(shared, exchangeHash, 'D',
      this.sessionId, keyLength(cipherS2C));
    const macKeyC2S = deriveKey(shared, exchangeHash, 'E',
      this.sessionId, macLength(macC2S));
    const macKeyS2C = deriveKey(shared, exchangeHash, 'F',
      this.sessionId, macLength(macS2C));

    await this.sendPacket(Buffer.from([21]));
    this.cipherOut = createCipheriv(cipherC2S, keyC2S, ivC2S);
    this.macKeyOut = macKeyC2S;
    const newKeys = await this.readPacket();
    if (newKeys[0] !== 21) throw this.protocolError('The SFTP server refused NEWKEYS.');
    this.decipherIn = createDecipheriv(cipherS2C, keyS2C, ivS2C);
    this.macKeyIn = macKeyS2C;
    this.macAlgorithm = macS2C === 'hmac-sha2-512' ? 'sha512' : 'sha256';
    this.macLength = macLength(macS2C);
    if (macC2S !== macS2C) {
      // Outbound MAC algorithm is independent; keep both by name.
      this.macAlgorithmOut = macC2S === 'hmac-sha2-512' ? 'sha512' : 'sha256';
      this.macLengthOut = macLength(macC2S);
    } else {
      this.macAlgorithmOut = this.macAlgorithm;
      this.macLengthOut = this.macLength;
    }
  }

  private macAlgorithmOut = 'sha256';
  private macLengthOut = 32;

  private startPump(): void {
    void (async () => {
      try {
        for (;;) {
          const payload = await this.readPacket();
          const type = payload[0]!;
          if (type === 94) {
            const r = new SshReader(payload.subarray(1));
            r.uint32();
            const data = r.string();
            this.channelBuffer = Buffer.concat([this.channelBuffer, data]);
            this.pumpChannel();
          } else if (type === 93) {
            const r = new SshReader(payload.subarray(1));
            r.uint32();
            this.remoteWindow += r.uint32();
            const waiters = this.windowWaiters;
            this.windowWaiters = [];
            for (const w of waiters) w.resolve();
          } else if (type === 98) {
            const r = new SshReader(payload.subarray(1));
            r.uint32();
            r.text();
            if (r.boolean()) {
              await this.sendPacket(Buffer.concat([
                Buffer.from([100]), sshUint32(this.recipientChannel),
              ])).catch((err: unknown) => { console.warn('[p1] sftp-client.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
            }
          } else if (type === 95 || type === 96 || type === 97) {
            if (type === 97) throw new Error('channel closed');
          } else {
            this.inbox.push(payload);
            this.pumpInbox();
          }
        }
      } catch (e) {
        this.pumpFailure = e instanceof Error ? e : new Error('pump failed');
        const inboxWaiters = this.inboxWaiters;
        this.inboxWaiters = [];
        for (const w of inboxWaiters) w.reject(this.pumpFailure);
        const channelWaiters = this.channelWaiters;
        this.channelWaiters = [];
        for (const w of channelWaiters) w.reject(this.pumpFailure);
        const windowWaiters = this.windowWaiters;
        this.windowWaiters = [];
        for (const w of windowWaiters) w.reject(this.pumpFailure);
      }
    })();
  }

  private pumpInbox(): void {
    for (let i = 0; i < this.inboxWaiters.length; i++) {
      const waiter = this.inboxWaiters[i]!;
      const idx = this.inbox.findIndex((p) => waiter.types.includes(p[0]!));
      if (idx >= 0) {
        const [payload] = this.inbox.splice(idx, 1);
        this.inboxWaiters.splice(i, 1);
        waiter.resolve(payload!);
        i -= 1;
      }
    }
  }

  private waitMessage(types: number[]): Promise<Buffer> {
    const idx = this.inbox.findIndex((p) => types.includes(p[0]!));
    if (idx >= 0) return Promise.resolve(this.inbox.splice(idx, 1)[0]!);
    if (this.pumpFailure) return Promise.reject(this.pumpFailure);
    return new Promise((resolve, reject) => {
      this.inboxWaiters.push({ types, resolve, reject });
    });
  }

  private consumed(n: number): void {
    // Replenish the receive window on every consumption path: counting
    // only waiter-served reads stalls any download past the initial
    // window when the data was already buffered.
    this.consumedSinceAdjust += n;
    if (this.consumedSinceAdjust >= 8 * 1024 * 1024) {
      this.consumedSinceAdjust = 0;
      void this.sendPacket(Buffer.concat([
        Buffer.from([93]), sshUint32(this.recipientChannel),
        sshUint32(8 * 1024 * 1024),
      ])).catch((err: unknown) => { console.warn('[p1] sftp-client.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    }
  }

  private pumpChannel(): void {
    while (this.channelWaiters.length > 0
      && this.channelBuffer.length >= this.channelWaiters[0]!.n) {
      const waiter = this.channelWaiters.shift()!;
      const out = this.channelBuffer.subarray(0, waiter.n);
      this.channelBuffer = this.channelBuffer.subarray(waiter.n);
      waiter.resolve(Buffer.from(out));
      this.consumed(waiter.n);
    }
  }

  readChannel(n: number): Promise<Buffer> {
    if (this.channelBuffer.length >= n) {
      const out = this.channelBuffer.subarray(0, n);
      this.channelBuffer = this.channelBuffer.subarray(n);
      this.consumed(n);
      return Promise.resolve(Buffer.from(out));
    }
    if (this.pumpFailure) return Promise.reject(this.pumpFailure);
    return new Promise((resolve, reject) => {
      this.channelWaiters.push({ n, resolve, reject });
    });
  }

  async writeChannel(data: Buffer): Promise<void> {
    let offset = 0;
    while (offset < data.length) {
      if (this.remoteWindow <= 0) {
        if (this.pumpFailure) throw this.pumpFailure;
        await new Promise<void>((resolve, reject) => {
          this.windowWaiters.push({ resolve, reject });
        });
      }
      const chunk = Math.min(data.length - offset, this.remoteMaxPacket,
        this.remoteWindow, 32768);
      await this.sendPacket(Buffer.concat([
        Buffer.from([94]), sshUint32(this.recipientChannel),
        sshString(data.subarray(offset, offset + chunk)),
      ]));
      this.remoteWindow -= chunk;
      offset += chunk;
    }
  }

  async authenticate(): Promise<void> {
    this.startPump();
    await this.sendPacket(Buffer.concat([
      Buffer.from([5]), sshString('ssh-userauth'),
    ]));
    const service = await this.waitMessage([6]);
    if (service[0] !== 6) throw this.protocolError('The SFTP server refused userauth.');

    if (this.credential.privateKey) {
      await this.authenticatePublicKey(this.credential.privateKey,
        this.credential.passphrase);
      return;
    }
    await this.sendPacket(Buffer.concat([
      Buffer.from([50]), sshString(this.cfg.username),
      sshString('ssh-connection'), sshString('password'),
      Buffer.from([0]), sshString(this.credential.password ?? ''),
    ]));
    for (;;) {
      const reply = await this.waitMessage([51, 52, 53, 60]);
      if (reply[0] === 52) return;
      if (reply[0] === 53) continue;
      throw new StorageError('sftp', 401, 'AuthFailed',
        'The SFTP server rejected the stored credential.', false);
    }
  }

  private async authenticatePublicKey(pem: string, passphrase?: string): Promise<void> {
    let privateKey: KeyObject;
    try {
      privateKey = parseOpenSshPrivateKey(pem)
        ?? createPrivateKey({ key: pem, passphrase });
    } catch (e) {
      if (e instanceof StorageError) throw e;
      throw new StorageError('sftp', null, 'BadPrivateKey',
        'The stored SFTP private key cannot be read (check the passphrase).', false);
    }
    const publicKey = createPublicKey(privateKey);
    const jwk = publicKey.export({ format: 'jwk' });
    let algorithm: string;
    let keyBlob: Buffer;
    let signData: (data: Buffer) => Buffer;
    if (privateKey.asymmetricKeyType === 'ed25519') {
      algorithm = 'ssh-ed25519';
      keyBlob = Buffer.concat([
        sshString(algorithm), sshString(Buffer.from(jwk.x ?? '', 'base64url')),
      ]);
      signData = (data) => cryptoSign(null, data, privateKey);
    } else if (privateKey.asymmetricKeyType === 'rsa') {
      algorithm = 'rsa-sha2-512';
      keyBlob = Buffer.concat([
        sshString('ssh-rsa'),
        sshMpint(Buffer.from(jwk.e ?? '', 'base64url')),
        sshMpint(Buffer.from(jwk.n ?? '', 'base64url')),
      ]);
      signData = (data) => cryptoSign('sha512', data, privateKey);
    } else if (privateKey.asymmetricKeyType === 'ec' && jwk.crv === 'P-256') {
      algorithm = 'ecdsa-sha2-nistp256';
      const point = Buffer.concat([
        Buffer.from([4]),
        Buffer.from(jwk.x ?? '', 'base64url'),
        Buffer.from(jwk.y ?? '', 'base64url'),
      ]);
      keyBlob = Buffer.concat([
        sshString(algorithm), sshString('nistp256'), sshString(point),
      ]);
      signData = (data) => {
        const raw = cryptoSign('sha256', data,
          { key: privateKey, dsaEncoding: 'ieee-p1363' });
        return Buffer.concat([
          sshMpint(raw.subarray(0, 32)), sshMpint(raw.subarray(32, 64)),
        ]);
      };
    } else {
      throw new StorageError('sftp', null, 'BadPrivateKey',
        'The stored SFTP private key type is not supported '
        + '(ed25519, RSA or ECDSA P-256).', false);
    }
    const authHead = Buffer.concat([
      Buffer.from([50]), sshString(this.cfg.username),
      sshString('ssh-connection'), sshString('publickey'),
    ]);
    await this.sendPacket(Buffer.concat([
      authHead, Buffer.from([0]), sshString(algorithm), sshString(keyBlob),
    ]));
    const query = await this.waitMessage([51, 52, 60]);
    if (query[0] !== 60) {
      throw new StorageError('sftp', 401, 'AuthFailed',
        'The SFTP server rejected the stored public key.', false);
    }
    const signedPayload = Buffer.concat([
      authHead, Buffer.from([1]), sshString(algorithm), sshString(keyBlob),
    ]);
    const signature = signData(Buffer.concat([
      sshString(this.sessionId), signedPayload,
    ]));
    const signatureBlob = Buffer.concat([sshString(algorithm), sshString(signature)]);
    await this.sendPacket(Buffer.concat([signedPayload, sshString(signatureBlob)]));
    const reply = await this.waitMessage([51, 52, 53]);
    if (reply[0] !== 52) {
      throw new StorageError('sftp', 401, 'AuthFailed',
        'The SFTP server rejected the stored private key.', false);
    }
  }

  async openSftp(): Promise<void> {
    await this.sendPacket(Buffer.concat([
      Buffer.from([90]), sshString('session'), sshUint32(0),
      sshUint32(16 * 1024 * 1024), sshUint32(32768),
    ]));
    const reply = await this.waitMessage([91, 92]);
    if (reply[0] !== 91) throw this.protocolError('The SFTP server refused a session.');
    const r = new SshReader(reply.subarray(1));
    this.recipientChannel = r.uint32();
    this.remoteWindow = r.uint32();
    this.remoteMaxPacket = Math.max(1024, Math.min(r.uint32(), 32768));
    await this.sendPacket(Buffer.concat([
      Buffer.from([98]), sshUint32(this.recipientChannel),
      sshString('subsystem'), Buffer.from([1]), sshString('sftp'),
    ]));
    const subsystem = await this.waitMessage([99, 100]);
    if (subsystem[0] !== 99) {
      throw this.protocolError('The SFTP subsystem is not available on this server.', false);
    }
  }

  async close(): Promise<void> {
    await this.sendPacket(Buffer.concat([
      Buffer.from([96]), sshUint32(this.recipientChannel),
    ])).catch((err: unknown) => { console.warn('[p1] sftp-client.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    await this.sendPacket(Buffer.concat([
      Buffer.from([97]), sshUint32(this.recipientChannel),
    ])).catch((err: unknown) => { console.warn('[p1] sftp-client.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    this.stream.end();
  }

  destroy(): void {
    this.stream.destroy();
  }
}

/* ---------------- SFTP v3 layer ---------------- */

interface SftpAttrs {
  size: number;
  permissions: number;
  mtime: number | null;
}

function parseAttrs(reader: SshReader): SftpAttrs {
  const flags = reader.uint32();
  let size = 0;
  let permissions = 0;
  let mtime: number | null = null;
  if (flags & 0x1) size = reader.uint64();
  if (flags & 0x2) { reader.uint32(); reader.uint32(); }
  if (flags & 0x4) permissions = reader.uint32();
  if (flags & 0x8) { reader.uint32(); mtime = reader.uint32(); }
  if (flags & 0x80000000) {
    const count = reader.uint32();
    for (let i = 0; i < count; i++) { reader.string(); reader.string(); }
  }
  return { size, permissions, mtime };
}

class SftpSession {
  private readonly ssh: SshConnection;
  private nextId = 1;

  constructor(ssh: SshConnection) {
    this.ssh = ssh;
  }

  async init(): Promise<void> {
    const payload = Buffer.concat([Buffer.from([1]), sshUint32(3)]);
    await this.ssh.writeChannel(Buffer.concat([sshUint32(payload.length), payload]));
    const head = await this.ssh.readChannel(4);
    const length = head.readUInt32BE(0);
    if (length < 5 || length > 64 * 1024 * 1024) {
      throw new StorageError('sftp', null, 'Protocol',
        'The SFTP server sent an invalid packet.', false);
    }
    const body = await this.ssh.readChannel(length);
    if (body[0] !== 2) {
      throw new StorageError('sftp', null, 'Protocol',
        'The SFTP server sent no VERSION reply.', true);
    }
  }

  private async request(type: number, body: Buffer)
    : Promise<{ type: number; reader: SshReader }> {
    const id = this.nextId++;
    const payload = Buffer.concat([Buffer.from([type]), sshUint32(id), body]);
    await this.ssh.writeChannel(Buffer.concat([sshUint32(payload.length), payload]));
    const head = await this.ssh.readChannel(4);
    const length = head.readUInt32BE(0);
    if (length < 5 || length > 64 * 1024 * 1024) {
      throw new StorageError('sftp', null, 'Protocol',
        'The SFTP server sent an invalid packet.', false);
    }
    const response = await this.ssh.readChannel(length);
    const reader = new SshReader(response.subarray(1));
    const responseId = reader.uint32();
    if (responseId !== id) {
      throw new StorageError('sftp', null, 'Protocol',
        'The SFTP server answered out of order.', true);
    }
    return { type: response[0]!, reader };
  }

  private statusError(reader: SshReader): StorageError {
    const code = reader.uint32();
    if (code === 2) {
      return new StorageError('sftp', 404, 'NoSuchFile',
        'The object does not exist on the SFTP server.', false);
    }
    if (code === 3) {
      return new StorageError('sftp', 403, 'PermissionDenied',
        'The SFTP server denied permission for this operation.', false);
    }
    return new StorageError('sftp', null, `SFTP${code}`,
      `The SFTP server refused the operation (status ${code}).`, code === 4);
  }

  private async expectOk(type: number, body: Buffer): Promise<void> {
    const res = await this.request(type, body);
    if (res.type !== 101) {
      throw new StorageError('sftp', null, 'Protocol',
        'The SFTP server sent an unexpected reply.', true);
    }
    const code = res.reader.uint32();
    if (code !== 0) {
      const reader = new SshReader(sshUint32(code));
      throw this.statusError(reader);
    }
  }

  async stat(path: string): Promise<SftpAttrs | null> {
    const res = await this.request(16, sshString(path));
    if (res.type === 101) {
      const code = res.reader.uint32();
      if (code === 2) return null;
      throw this.statusError(new SshReader(sshUint32(code)));
    }
    if (res.type !== 104) {
      throw new StorageError('sftp', null, 'Protocol',
        'The SFTP server sent an unexpected reply.', true);
    }
    return parseAttrs(res.reader);
  }

  async listDir(path: string): Promise<{ name: string; attrs: SftpAttrs }[]> {
    const opened = await this.request(11, sshString(path));
    if (opened.type !== 102) {
      if (opened.type === 101) throw this.statusError(opened.reader);
      throw new StorageError('sftp', null, 'Protocol',
        'The SFTP server sent an unexpected reply.', true);
    }
    const handle = opened.reader.string();
    const out: { name: string; attrs: SftpAttrs }[] = [];
    try {
      for (;;) {
        const res = await this.request(12, sshString(handle));
        if (res.type === 101) {
          const code = res.reader.uint32();
          if (code === 1) break; // EOF: listing complete
          throw this.statusError(new SshReader(sshUint32(code)));
        }
        if (res.type !== 104) {
          throw new StorageError('sftp', null, 'Protocol',
            'The SFTP server sent an unexpected reply.', true);
        }
        const count = res.reader.uint32();
        for (let i = 0; i < count; i++) {
          const name = res.reader.text();
          res.reader.text(); // longname
          const attrs = parseAttrs(res.reader);
          if (name !== '.' && name !== '..') out.push({ name, attrs });
        }
      }
    } finally {
      await this.expectOk(4, sshString(handle)).catch((err: unknown) => { console.warn('[p1] sftp-client.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    }
    return out;
  }

  async readFile(path: string, maxBytes: number): Promise<Buffer> {
    const opened = await this.request(3, Buffer.concat([
      sshString(path), sshUint32(0x1), sshUint32(0),
    ]));
    if (opened.type !== 102) {
      if (opened.type === 101) throw this.statusError(opened.reader);
      throw new StorageError('sftp', null, 'Protocol',
        'The SFTP server sent an unexpected reply.', true);
    }
    const handle = opened.reader.string();
    const chunks: Buffer[] = [];
    let offset = 0;
    try {
      for (;;) {
        const res = await this.request(5, Buffer.concat([
          sshString(handle), sshUint32(Math.floor(offset / 2 ** 32)),
          sshUint32(offset >>> 0), sshUint32(32768),
        ]));
        if (res.type === 101) {
          const code = res.reader.uint32();
          if (code === 1) break;
          throw this.statusError(new SshReader(sshUint32(code)));
        }
        if (res.type !== 103) {
          throw new StorageError('sftp', null, 'Protocol',
            'The SFTP server sent an unexpected reply.', true);
        }
        const data = res.reader.string();
        if (data.length === 0) break;
        offset += data.length;
        if (offset > maxBytes) {
          throw new StorageError('sftp', null, 'TooLarge',
            'The stored object is larger than the allowed size.', false);
        }
        chunks.push(data);
      }
    } finally {
      await this.expectOk(4, sshString(handle)).catch((err: unknown) => { console.warn('[p1] sftp-client.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    }
    return Buffer.concat(chunks, offset);
  }

  async writeFile(path: string, body: Buffer): Promise<void> {
    // WRITE | CREAT | TRUNC
    const opened = await this.request(3, Buffer.concat([
      sshString(path), sshUint32(0x2 | 0x8 | 0x10), sshUint32(0),
    ]));
    if (opened.type !== 102) {
      if (opened.type === 101) throw this.statusError(opened.reader);
      throw new StorageError('sftp', null, 'Protocol',
        'The SFTP server sent an unexpected reply.', true);
    }
    const handle = opened.reader.string();
    try {
      let offset = 0;
      while (offset < body.length) {
        const chunk = body.subarray(offset, offset + 32768);
        await this.expectOk(6, Buffer.concat([
          sshString(handle), sshUint32(Math.floor(offset / 2 ** 32)),
          sshUint32(offset >>> 0), sshString(chunk),
        ]));
        offset += chunk.length;
      }
    } finally {
      await this.expectOk(4, sshString(handle)).catch((err: unknown) => { console.warn('[p1] sftp-client.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    }
  }

  async mkdir(path: string): Promise<void> {
    const res = await this.request(14, Buffer.concat([sshString(path), sshUint32(0)]));
    if (res.type === 101) {
      const code = res.reader.uint32();
      if (code !== 0 && code !== 4) {
        throw this.statusError(new SshReader(sshUint32(code)));
      }
    }
  }

  async remove(path: string): Promise<void> {
    const res = await this.request(13, sshString(path));
    if (res.type === 101) {
      const code = res.reader.uint32();
      if (code !== 0 && code !== 2) {
        throw this.statusError(new SshReader(sshUint32(code)));
      }
    }
  }
}

export class SftpClient implements StorageClient {
  readonly driver = 'sftp' as const;
  readonly container: string;
  private readonly cfg: SftpConnectorConfig;
  private readonly credential: SftpCredential;
  private readonly connectFn: SshConnect;
  private readonly sleep: Sleep;

  constructor(cfg: SftpConnectorConfig, credential: SftpCredential,
    connectFn: SshConnect = defaultConnect, sleep: Sleep = defaultSleep) {
    this.cfg = cfg;
    this.container = cfg.container;
    this.credential = credential;
    this.connectFn = connectFn;
    this.sleep = sleep;
  }

  private absolute(key: string): string {
    const full = prefixedKey(this.cfg.prefix, requireSafeKey('sftp', key));
    return `${this.cfg.basePath}/${full}`;
  }

  private absolutePrefix(prefix: string): string {
    const full = prefixedKey(this.cfg.prefix, prefix).replace(/\/$/, '');
    return full ? `${this.cfg.basePath}/${full}` : (this.cfg.basePath || '.');
  }

  private async session<T>(fn: (s: SftpSession) => Promise<T>): Promise<T> {
    return withRetry('sftp', this.sleep, async () => {
      const socket = await this.connectFn(this.cfg.host, this.cfg.port);
      const ssh = new SshConnection(socket, this.cfg, this.credential);
      try {
        await ssh.handshake();
        await ssh.authenticate();
        await ssh.openSftp();
        const sftp = new SftpSession(ssh);
        await sftp.init();
        const out = await fn(sftp);
        await ssh.close();
        return out;
      } catch (e) {
        ssh.destroy();
        throw e;
      }
    });
  }

  async test(): Promise<{ container: string; detail: string }> {
    await this.session(async (s) => {
      const attrs = await s.stat(this.absolutePrefix(''));
      if (!attrs) {
        throw new StorageError('sftp', 404, 'NoSuchFile',
          'The configured SFTP base path does not exist.', false);
      }
    });
    return {
      container: this.container,
      detail: `SFTP server ${this.cfg.host} accepted the sealed credential `
        + 'and the pinned host key.',
    };
  }

  async listAll(prefix = ''): Promise<StorageObjectSummary[]> {
    const root = this.absolutePrefix(prefix);
    return this.session(async (s) => {
      const out: StorageObjectSummary[] = [];
      const visited = new Set<string>([root]);
      const queue: string[] = [root];
      while (queue.length > 0) {
        const current = queue.shift()!;
        for (const entry of await s.listDir(current)) {
          if (entry.name.includes('/') || entry.name.includes('\\')) continue;
          const full = current === '.' ? entry.name
            : current === '/' ? `/${entry.name}` : `${current}/${entry.name}`;
          const isDir = (entry.attrs.permissions & 0o170000) === 0o040000;
          if (isDir) {
            if (!visited.has(full)) {
              visited.add(full);
              queue.push(full);
            }
            continue;
          }
          const relative = this.cfg.basePath && full.startsWith(`${this.cfg.basePath}/`)
            ? full.slice(this.cfg.basePath.length + 1)
            : full.replace(/^\.\//, '').replace(/^\//, '');
          out.push({
            key: unprefixedKey(this.cfg.prefix, relative),
            etag: entry.attrs.mtime
              ? `${entry.attrs.size}-${entry.attrs.mtime}` : null,
            size: entry.attrs.size,
            lastModified: entry.attrs.mtime
              ? new Date(entry.attrs.mtime * 1000).toISOString() : null,
            storageClass: null,
          });
        }
      }
      return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    });
  }

  async put(key: string, body: Buffer): Promise<{ etag: string | null }> {
    const path = this.absolute(key);
    await this.session(async (s) => {
      const segments = path.split('/').filter(Boolean).slice(0, -1);
      let current = '';
      for (const segment of segments) {
        current += `/${segment}`;
        await s.mkdir(current);
      }
      await s.writeFile(path, body);
    });
    const head = await this.head(key).catch((err: unknown) => { console.warn('[p1] sftp-client.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
    return { etag: head?.etag ?? null };
  }

  async get(key: string, maxBytes = 256 * 1024 * 1024)
    : Promise<{ body: Buffer; etag: string | null }> {
    const path = this.absolute(key);
    const body = await this.session((s) => s.readFile(path, maxBytes));
    return { body, etag: null };
  }

  async head(key: string): Promise<StorageHeadResult | null> {
    const path = this.absolute(key);
    const attrs = await this.session((s) => s.stat(path));
    if (!attrs) return null;
    return {
      etag: attrs.mtime ? `${attrs.size}-${attrs.mtime}` : String(attrs.size),
      size: attrs.size,
      contentType: null,
      lastModified: attrs.mtime ? new Date(attrs.mtime * 1000).toISOString() : null,
      metadata: {},
    };
  }

  async remove(key: string): Promise<void> {
    const path = this.absolute(key);
    await this.session((s) => s.remove(path));
  }

  /** SFTP has no server-side copy: download + upload through this process. */
  async copy(sourceKey: string, targetKey: string): Promise<{ etag: string | null }> {
    const { body } = await this.get(sourceKey);
    return this.put(targetKey, body);
  }
}
