/**
 * Native FTP / FTPS client (package 59) over node:net + node:tls. Explicit
 * FTPS (AUTH TLS) is the default and implicit FTPS the other Settings
 * choice; plain FTP is refused, so the password never crosses the wire
 * unencrypted. The password comes only from the sealed vault secret
 * and never reaches an error, a log or a response. The control host is
 * resolved once, every address validated public, and the socket pinned to
 * a validated address; a PASV data address is likewise refused when it is
 * not public, so the server cannot steer the data channel inside (SSRF).
 *
 * Operations: login + PWD (Test Connection), recursive MLSD (LIST fallback)
 * listing, STOR with parent creation, RETR, SIZE/MDTM head, DELE, and copy
 * as download + upload (FTP has no server-side copy). Each attempt is a
 * fresh session; transient replies retry with backoff.
 */
import { lookup } from 'node:dns/promises';
import { connect as netConnect, isIP, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { isBlockedAddress } from '../pinned-https';
import type { FtpConnectorConfig, FtpCredential } from './storage-connector';
import {
  StorageError, defaultSleep, prefixedKey, requireSafeKey, unprefixedKey,
  withRetry, type Sleep, type StorageClient, type StorageHeadResult,
  type StorageObjectSummary,
} from './storage-driver';

export interface FtpSocket {
  write(data: Buffer | string): void;
  end(): void;
  destroy(): void;
  on(event: 'data', cb: (chunk: Buffer) => void): void;
  on(event: 'error', cb: (err: Error) => void): void;
  on(event: 'close', cb: () => void): void;
  setTimeout?(ms: number, cb: () => void): void;
}

export type FtpConnect = (input: {
  host: string; port: number; secure: boolean; servername: string;
}) => Promise<FtpSocket>;
export type FtpUpgrade = (socket: FtpSocket, servername: string) => Promise<FtpSocket>;

/** Resolve once, validate every address public, connect only to those. */
async function pinnedAddresses(host: string): Promise<string[]> {
  if (isIP(host)) {
    if (isBlockedAddress(host)) {
      throw new StorageError('ftp', null, 'AddressNotAllowed',
        'The FTP host is not a public address.', false);
    }
    return [host];
  }
  const all = await lookup(host, { all: true, verbatim: true }).catch((err: unknown) => { console.warn('[p1] ftp-client.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return []; });
  const addresses: string[] = [];
  for (const a of all) {
    if ((a.family !== 4 && a.family !== 6) || isBlockedAddress(a.address)) {
      throw new StorageError('ftp', null, 'AddressNotAllowed',
        'The FTP host is not a public address.', false);
    }
    if (!addresses.includes(a.address)) addresses.push(a.address);
  }
  if (addresses.length === 0) {
    throw new StorageError('ftp', null, 'Unreachable',
      'The FTP host could not be resolved.', true);
  }
  return addresses;
}

const defaultConnect: FtpConnect = async ({ host, port, secure, servername }) => {
  const addresses = await pinnedAddresses(host);
  let lastError: Error | null = null;
  for (const address of addresses) {
    try {
      return await new Promise<FtpSocket>((resolve, reject) => {
        const socket = secure
          ? tlsConnect({ host: address, port, servername, rejectUnauthorized: true })
          : netConnect({ host: address, port });
        const onError = (e: Error) => reject(e);
        socket.once('error', onError);
        socket.once(secure ? 'secureConnect' : 'connect', () => {
          socket.removeListener('error', onError);
          resolve(socket as unknown as FtpSocket);
        });
      });
    } catch (e) {
      lastError = e instanceof Error ? e : new Error('connect failed');
    }
  }
  throw lastError ?? new Error('connect failed');
};

const defaultUpgrade: FtpUpgrade = (socket, servername) => new Promise((resolve, reject) => {
  const tls = tlsConnect({
    socket: socket as unknown as Socket, servername, rejectUnauthorized: true,
  });
  tls.once('error', reject);
  tls.once('secureConnect', () => resolve(tls as unknown as FtpSocket));
});

interface FtpReply { code: number; text: string }

const RETRYABLE_REPLIES = new Set([421, 425, 426, 450, 451, 452]);

class FtpSession {
  private socket: FtpSocket;
  private buffer = '';
  private readonly lines: string[] = [];
  private waiters: { resolve: (line: string) => void; reject: (e: Error) => void }[] = [];
  private failure: Error | null = null;
  private readonly cfg: FtpConnectorConfig;
  private readonly credential: FtpCredential;
  private readonly connectFn: FtpConnect;
  private readonly upgradeFn: FtpUpgrade;
  private features = new Set<string>();

  constructor(cfg: FtpConnectorConfig, credential: FtpCredential,
    connectFn: FtpConnect, upgradeFn: FtpUpgrade, socket: FtpSocket) {
    this.cfg = cfg;
    this.credential = credential;
    this.connectFn = connectFn;
    this.upgradeFn = upgradeFn;
    this.socket = socket;
    this.attach(socket);
  }

  private attach(socket: FtpSocket): void {
    socket.setTimeout?.(30_000, () => socket.destroy());
    socket.on('data', (chunk) => {
      this.buffer += chunk.toString('utf8');
      for (;;) {
        const idx = this.buffer.indexOf('\n');
        if (idx < 0) break;
        const line = this.buffer.slice(0, idx).replace(/\r$/, '');
        this.buffer = this.buffer.slice(idx + 1);
        const waiter = this.waiters.shift();
        if (waiter) waiter.resolve(line);
        else this.lines.push(line);
      }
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

  private nextLine(): Promise<string> {
    const line = this.lines.shift();
    if (line !== undefined) return Promise.resolve(line);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }

  async reply(): Promise<FtpReply> {
    const first = await this.nextLine();
    const m = /^([0-9]{3})([ -])(.*)$/.exec(first);
    if (!m) {
      throw new StorageError('ftp', null, 'Protocol',
        'The FTP server answered outside the protocol.', true);
    }
    const code = Number(m[1]);
    const parts = [m[3] ?? ''];
    if (m[2] === '-') {
      for (;;) {
        const line = await this.nextLine();
        const end = new RegExp(`^${code} (.*)$`).exec(line);
        if (end) {
          parts.push(end[1] ?? '');
          break;
        }
        parts.push(line.replace(/^[0-9]{3}-/, ''));
      }
    }
    return { code, text: parts.join('\n') };
  }

  async command(text: string): Promise<FtpReply> {
    if (/[\r\n]/.test(text)) {
      throw new StorageError('ftp', null, 'InvalidKey',
        'The object key is not valid for FTP.', false);
    }
    this.socket.write(`${text}\r\n`);
    return this.reply();
  }

  private expect(reply: FtpReply, ok: number[], what: string): FtpReply {
    if (ok.includes(reply.code)) return reply;
    const auth = reply.code === 530 || reply.code === 332;
    throw new StorageError('ftp', reply.code, `FTP${reply.code}`,
      auth ? 'The FTP server rejected the stored credential.'
        : `The FTP server refused ${what} (${reply.code}).`,
      RETRYABLE_REPLIES.has(reply.code));
  }

  async login(): Promise<void> {
    this.expect(await this.reply(), [220], 'the connection');
    if (this.cfg.tlsMode === 'explicit') {
      this.expect(await this.command('AUTH TLS'), [234], 'AUTH TLS');
      const upgraded = await this.upgradeFn(this.socket, this.cfg.host);
      this.buffer = '';
      this.lines.length = 0;
      this.failure = null;
      if (upgraded !== this.socket) {
        this.socket = upgraded;
        this.attach(this.socket);
      }
    }
    this.expect(await this.command('PBSZ 0'), [200], 'PBSZ');
    this.expect(await this.command('PROT P'), [200], 'PROT P');
    const user = await this.command(`USER ${this.cfg.username}`);
    if (user.code === 331) {
      this.expect(await this.command(`PASS ${this.credential.password}`), [230], 'login');
    } else {
      this.expect(user, [230], 'login');
    }
    this.expect(await this.command('TYPE I'), [200], 'TYPE I');
    const feat = await this.command('FEAT').catch((err: unknown) => { console.warn('[p1] ftp-client.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
    if (feat && feat.code === 211) {
      this.features = new Set(feat.text.toUpperCase().split(/\s+/));
    }
  }

  private async openData(): Promise<FtpSocket> {
    const secure = true; // FTPS only: plain FTP is refused in Settings parsing.
    const epsv = await this.command('EPSV');
    if (epsv.code === 229) {
      const m = /\((.)\1\1([0-9]{1,5})\1\)/.exec(epsv.text);
      if (m) {
        return this.connectFn({
          host: this.cfg.host, port: Number(m[2]), secure,
          servername: this.cfg.host,
        });
      }
    }
    const pasv = this.expect(await this.command('PASV'), [227], 'PASV');
    const m = /\(([0-9]+),([0-9]+),([0-9]+),([0-9]+),([0-9]+),([0-9]+)\)/
      .exec(pasv.text);
    if (!m) {
      throw new StorageError('ftp', null, 'Protocol',
        'The FTP server sent no usable passive address.', true);
    }
    const ip = `${m[1]}.${m[2]}.${m[3]}.${m[4]}`;
    if (isIP(ip) !== 4 || isBlockedAddress(ip)) {
      throw new StorageError('ftp', null, 'AddressNotAllowed',
        'The FTP server offered a non-public data address, which is refused.', false);
    }
    const port = Number(m[5]) * 256 + Number(m[6]);
    return this.connectFn({ host: ip, port, secure, servername: this.cfg.host });
  }

  private collect(socket: FtpSocket, maxBytes: number): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;
      socket.setTimeout?.(60_000, () => socket.destroy());
      socket.on('data', (chunk) => {
        total += chunk.length;
        if (total > maxBytes) {
          socket.destroy();
          reject(new StorageError('ftp', null, 'TooLarge',
            'The stored object is larger than the allowed size.', false));
          return;
        }
        chunks.push(chunk);
      });
      socket.on('error', reject);
      socket.on('close', () => resolve(Buffer.concat(chunks, total)));
    });
  }

  async download(command: string, maxBytes: number): Promise<Buffer> {
    const data = await this.openData();
    const collected = this.collect(data, maxBytes);
    void collected.catch(() => undefined);
    const preliminary = await this.command(command);
    this.expect(preliminary, [125, 150], 'the transfer');
    const body = await collected;
    this.expect(await this.reply(), [226, 250], 'the transfer');
    return body;
  }

  async upload(command: string, body: Buffer): Promise<void> {
    const data = await this.openData();
    let dataError: Error | null = null;
    data.on('error', (e: Error) => { dataError = e; });
    const preliminary = await this.command(command);
    this.expect(preliminary, [125, 150], 'the transfer');
    data.write(body);
    data.end();
    this.expect(await this.reply(), [226, 250], 'the transfer');
    if (dataError) {
      throw new StorageError('ftp', null, 'Unreachable',
        `The FTP data connection failed during the transfer: ${(dataError as Error).message}`, true);
    }
  }

  async listDir(path: string): Promise<{ name: string; isDir: boolean;
    size: number; modified: string | null }[]> {
    if (this.features.has('MLST') || this.features.size === 0) {
      try {
        const body = await this.download(`MLSD ${path}`, 64 * 1024 * 1024);
        return parseMlsd(body.toString('utf8'));
      } catch (e) {
        if (!(e instanceof StorageError) || ![500, 501, 502, 504].includes(e.status ?? 0)) {
          throw e;
        }
      }
    }
    const body = await this.download(`LIST ${path}`, 64 * 1024 * 1024);
    return parseFtpList(body.toString('utf8'));
  }

  async ensureParents(absolutePath: string): Promise<void> {
    const segments = absolutePath.split('/').filter(Boolean).slice(0, -1);
    let current = '';
    for (const segment of segments) {
      current += `/${segment}`;
      const reply = await this.command(`MKD ${current}`);
      if (![257, 550].includes(reply.code)) this.expect(reply, [257], 'MKD');
    }
  }

  async sizeAndMtime(path: string): Promise<{ size: number; mtime: string | null } | null> {
    const size = await this.command(`SIZE ${path}`);
    if (size.code === 550) return null;
    this.expect(size, [213], 'SIZE');
    const mdtm = await this.command(`MDTM ${path}`).catch((err: unknown) => { console.warn('[p1] ftp-client.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
    return {
      size: Number(size.text.trim()) || 0,
      mtime: mdtm && mdtm.code === 213 ? mdtm.text.trim() : null,
    };
  }

  async remove(path: string): Promise<void> {
    const reply = await this.command(`DELE ${path}`);
    if (reply.code !== 550) this.expect(reply, [250], 'DELE');
  }

  async pwd(): Promise<void> {
    this.expect(await this.command('PWD'), [257], 'PWD');
  }

  async close(): Promise<void> {
    await this.command('QUIT').catch((err: unknown) => { console.warn('[p1] ftp-client.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    this.socket.end();
  }

  destroy(): void {
    this.socket.destroy();
  }
}

/** Parse MLSD lines (pure; the tests prove it). */
export function parseMlsd(text: string): { name: string; isDir: boolean;
  size: number; modified: string | null }[] {
  const out: { name: string; isDir: boolean; size: number;
    modified: string | null }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const sep = line.indexOf('; ');
    if (sep < 0) continue;
    const facts = new Map<string, string>();
    for (const fact of line.slice(0, sep + 1).split(';')) {
      const eq = fact.indexOf('=');
      if (eq > 0) facts.set(fact.slice(0, eq).toLowerCase(), fact.slice(eq + 1));
    }
    const name = line.slice(sep + 2);
    const type = (facts.get('type') ?? '').toLowerCase();
    if (!name || name === '.' || name === '..' || type === 'cdir' || type === 'pdir') {
      continue;
    }
    out.push({
      name,
      isDir: type === 'dir',
      size: Number(facts.get('size') ?? 0) || 0,
      modified: facts.get('modify') ?? null,
    });
  }
  return out;
}

/** Parse Unix/DOS LIST lines (pure; the tests prove it). */
export function parseFtpList(text: string): { name: string; isDir: boolean;
  size: number; modified: string | null }[] {
  const out: { name: string; isDir: boolean; size: number;
    modified: string | null }[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const unix = /^([dl-])[rwxstST-]{9}\s+\d+\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\d+\s+\S+\s+(.+)$/
      .exec(line);
    if (unix) {
      const name = (unix[3] ?? '').split(' -> ')[0]!;
      if (name !== '.' && name !== '..') {
        out.push({ name, isDir: unix[1] === 'd', size: Number(unix[2]) || 0, modified: null });
      }
      continue;
    }
    const dos = /^\d{2}-\d{2}-\d{2}\s+\d{2}:\d{2}[AP]M\s+(<DIR>|\d+)\s+(.+)$/.exec(line);
    if (dos) {
      const name = dos[2]!;
      if (name !== '.' && name !== '..') {
        out.push({
          name, isDir: dos[1] === '<DIR>',
          size: dos[1] === '<DIR>' ? 0 : Number(dos[1]) || 0, modified: null,
        });
      }
    }
  }
  return out;
}

export class FtpClient implements StorageClient {
  readonly driver = 'ftp' as const;
  readonly container: string;
  private readonly cfg: FtpConnectorConfig;
  private readonly credential: FtpCredential;
  private readonly connectFn: FtpConnect;
  private readonly upgradeFn: FtpUpgrade;
  private readonly sleep: Sleep;

  constructor(cfg: FtpConnectorConfig, credential: FtpCredential,
    connectFn: FtpConnect = defaultConnect,
    upgradeFn: FtpUpgrade = defaultUpgrade,
    sleep: Sleep = defaultSleep) {
    this.cfg = cfg;
    this.container = cfg.container;
    this.credential = credential;
    this.connectFn = connectFn;
    this.upgradeFn = upgradeFn;
    this.sleep = sleep;
  }

  private absolute(key: string): string {
    const full = prefixedKey(this.cfg.prefix, requireSafeKey('ftp', key));
    return `${this.cfg.basePath}/${full}`;
  }

  private absolutePrefix(prefix: string): string {
    const full = prefixedKey(this.cfg.prefix, prefix).replace(/\/$/, '');
    return full ? `${this.cfg.basePath}/${full}` : (this.cfg.basePath || '/');
  }

  private async session<T>(fn: (s: FtpSession) => Promise<T>): Promise<T> {
    return withRetry('ftp', this.sleep, async () => {
      const socket = await this.connectFn({
        host: this.cfg.host, port: this.cfg.port,
        secure: this.cfg.tlsMode === 'implicit', servername: this.cfg.host,
      });
      const session = new FtpSession(
        this.cfg, this.credential, this.connectFn, this.upgradeFn, socket);
      try {
        await session.login();
        const out = await fn(session);
        await session.close();
        return out;
      } catch (e) {
        session.destroy();
        throw e;
      }
    });
  }

  async test(): Promise<{ container: string; detail: string }> {
    await this.session(async (s) => { await s.pwd(); });
    return {
      container: this.container,
      detail: `FTP server ${this.cfg.host} accepted the sealed credential.`,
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
          const full = current === '/' ? `/${entry.name}` : `${current}/${entry.name}`;
          if (entry.isDir) {
            if (!visited.has(full)) {
              visited.add(full);
              queue.push(full);
            }
            continue;
          }
          const relative = full.startsWith(`${this.cfg.basePath}/`)
            ? full.slice(this.cfg.basePath.length + 1) : full.replace(/^\//, '');
          out.push({
            key: unprefixedKey(this.cfg.prefix, relative),
            etag: entry.modified ? `${entry.size}-${entry.modified}` : null,
            size: entry.size,
            lastModified: entry.modified,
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
      await s.ensureParents(path);
      await s.upload(`STOR ${path}`, body);
    });
    const head = await this.head(key).catch((err: unknown) => { console.warn('[p1] ftp-client.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
    return { etag: head?.etag ?? null };
  }

  async get(key: string, maxBytes = 256 * 1024 * 1024)
    : Promise<{ body: Buffer; etag: string | null }> {
    const path = this.absolute(key);
    const body = await this.session((s) => s.download(`RETR ${path}`, maxBytes));
    return { body, etag: null };
  }

  async head(key: string): Promise<StorageHeadResult | null> {
    const path = this.absolute(key);
    const found = await this.session((s) => s.sizeAndMtime(path));
    if (!found) return null;
    return {
      etag: found.mtime ? `${found.size}-${found.mtime}` : String(found.size),
      size: found.size,
      contentType: null,
      lastModified: found.mtime,
      metadata: {},
    };
  }

  async remove(key: string): Promise<void> {
    const path = this.absolute(key);
    await this.session((s) => s.remove(path));
  }

  /** FTP has no server-side copy: download + upload through this process. */
  async copy(sourceKey: string, targetKey: string): Promise<{ etag: string | null }> {
    const { body } = await this.get(sourceKey);
    return this.put(targetKey, body);
  }
}
