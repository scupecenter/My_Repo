/**
 * Package 59 native FTP client: FTPS with explicit TLS only (AUTH TLS,
 * PBSZ 0, PROT P), passive data connections, host resolved once and every
 * address validated public before connecting (the pinned-https SSRF rule
 * applied to FTP), certificate hostname verification by the TLS stack.
 * Plain FTP is refused: credentials never cross the wire in clear.
 * SFTP is not implemented here: it needs an SSH transport, which the
 * platform does not carry yet (no ssh library in the dependency set).
 */
import { connect as netConnect, isIP, type Socket } from 'node:net';
import { connect as tlsConnect, type TLSSocket } from 'node:tls';
import { lookup } from 'node:dns/promises';
import { isBlockedAddress } from '../pinned-https';
import { S3Error, type S3HeadResult, type S3ObjectSummary } from './s3-client';
import { isSafeObjectKey } from './storage-connector';
import type { StorageClient } from './storage-clients-50';

export interface FtpConfig {
  host: string;
  port: number;
  rootPath: string;
  prefix: string;
  /** Explicit FTPS is the only supported transport. */
  secure: true;
}
export interface FtpCredential { username: string; password: string }

interface Reply { code: number; text: string }

export class FtpClient implements StorageClient {
  private readonly cfg: FtpConfig;
  private readonly credential: FtpCredential;
  private readonly timeoutMs: number;
  constructor(
    cfg: FtpConfig,
    credential: FtpCredential,
    timeoutMs = 30_000,
  ) {
    this.cfg = cfg;
    this.credential = credential;
    this.timeoutMs = timeoutMs;
  }

  private fullKey(key: string): string {
    if (!isSafeObjectKey(key)) throw new S3Error(null, 'InvalidKey', 'The object key is not valid.', false);
    const parts = [this.cfg.rootPath.replace(/^\/+|\/+$/g, ''), this.cfg.prefix, key]
      .filter(Boolean).join('/');
    return parts;
  }

  private async resolvePublic(host: string): Promise<string> {
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      throw new S3Error(null, 'AddressNotAllowed', 'The FTP host is not a public address.', false);
    }
    if (isIP(host)) {
      if (isBlockedAddress(host)) {
        throw new S3Error(null, 'AddressNotAllowed', 'The FTP host is not a public address.', false);
      }
      return host;
    }
    const all = await lookup(host, { all: true, verbatim: true }).catch(() => []);
    if (all.length === 0 || all.some((a) => isBlockedAddress(a.address))) {
      throw new S3Error(null, 'AddressNotAllowed', 'The FTP host is not a public address.', false);
    }
    return all[0]!.address;
  }

  /** One control session: connect, AUTH TLS, login, PROT P, run, QUIT. */
  private async session<T>(fn: (io: {
    cmd: (line: string) => Promise<Reply>;
    data: (line: string, send?: Buffer) => Promise<Buffer>;
  }) => Promise<T>): Promise<T> {
    const address = await this.resolvePublic(this.cfg.host);
    let socket: Socket = netConnect({ host: address, port: this.cfg.port, timeout: this.timeoutMs });
    let buffer = '';
    const waiters: ((r: Reply) => void)[] = [];
    const lines: string[] = [];
    const onData = (chunk: Buffer): void => {
      buffer += chunk.toString('utf8');
      let idx = buffer.indexOf('\r\n');
      while (idx >= 0) {
        lines.push(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 2);
        idx = buffer.indexOf('\r\n');
      }
      // A reply ends with "NNN " (continuation lines are "NNN-").
      for (;;) {
        const end = lines.findIndex((l) => /^[0-9]{3} /.test(l));
        if (end < 0 || waiters.length === 0) return;
        const replyLines = lines.splice(0, end + 1);
        const last = replyLines[replyLines.length - 1]!;
        waiters.shift()!({ code: Number(last.slice(0, 3)), text: replyLines.join('\n') });
      }
    };
    const attach = (s: Socket): void => { s.on('data', onData); };
    attach(socket);
    const readReply = (): Promise<Reply> => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new S3Error(
        null, 'Unreachable', 'The FTP server did not answer in time.', true)), this.timeoutMs);
      waiters.push((r) => { clearTimeout(timer); resolve(r); });
      onData(Buffer.alloc(0));
    });
    const cmd = async (line: string): Promise<Reply> => {
      socket.write(`${line}\r\n`);
      return readReply();
    };
    const expect = async (line: string, codes: number[]): Promise<Reply> => {
      const r = await cmd(line);
      if (!codes.includes(r.code)) {
        throw new S3Error(r.code >= 400 && r.code < 600 ? r.code : null,
          `FTP${r.code}`,
          r.code === 530
            ? 'The storage provider rejected the stored credential.'
            : `The FTP server answered ${r.code}.`,
          r.code >= 400 && r.code < 500);
      }
      return r;
    };
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('error', () => reject(new S3Error(
          null, 'Unreachable', 'The FTP server could not be reached.', true)));
      });
      const greeting = await readReply();
      if (greeting.code !== 220) {
        throw new S3Error(null, 'Unreachable', 'The FTP server refused the connection.', true);
      }
      await expect('AUTH TLS', [234]);
      socket.removeListener('data', onData);
      const tlsSocket: TLSSocket = tlsConnect({
        socket, servername: isIP(this.cfg.host) ? undefined : this.cfg.host,
        rejectUnauthorized: true, timeout: this.timeoutMs,
      });
      await new Promise<void>((resolve, reject) => {
        tlsSocket.once('secureConnect', resolve);
        tlsSocket.once('error', () => reject(new S3Error(
          null, 'Unreachable', 'The FTPS TLS handshake failed.', false)));
      });
      socket = tlsSocket;
      buffer = '';
      lines.length = 0;
      attach(socket);
      await expect(`USER ${this.credential.username}`, [230, 331]);
      await expect(`PASS ${this.credential.password}`, [230]);
      await expect('PBSZ 0', [200]);
      await expect('PROT P', [200]);
      await expect('TYPE I', [200]);

      const data = async (line: string, send?: Buffer): Promise<Buffer> => {
        const pasv = await expect('PASV', [227]);
        const m = /\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)/.exec(pasv.text);
        if (!m) throw new S3Error(null, 'Protocol', 'The FTP server sent no passive address.', false);
        const dataHost = `${m[1]}.${m[2]}.${m[3]}.${m[4]}`;
        if (isBlockedAddress(dataHost)) {
          throw new S3Error(null, 'AddressNotAllowed',
            'The FTP server offered a non-public data address.', false);
        }
        const dataPort = Number(m[5]) * 256 + Number(m[6]);
        const raw = netConnect({ host: dataHost, port: dataPort, timeout: this.timeoutMs });
        await new Promise<void>((resolve, reject) => {
          raw.once('connect', resolve);
          raw.once('error', () => reject(new S3Error(
            null, 'Unreachable', 'The FTP data connection failed.', true)));
        });
        const dataTls = tlsConnect({
          socket: raw, servername: isIP(this.cfg.host) ? undefined : this.cfg.host,
          rejectUnauthorized: true, timeout: this.timeoutMs,
        });
        const chunks: Buffer[] = [];
        dataTls.on('data', (c: Buffer) => chunks.push(c));
        const done = new Promise<void>((resolve, reject) => {
          dataTls.once('end', resolve);
          dataTls.once('error', () => reject(new S3Error(
            null, 'Unreachable', 'The FTP data connection failed.', true)));
        });
        await new Promise<void>((resolve, reject) => {
          dataTls.once('secureConnect', resolve);
          dataTls.once('error', () => reject(new S3Error(
            null, 'Unreachable', 'The FTPS data TLS handshake failed.', false)));
        });
        await expect(line, [125, 150]);
        if (send) dataTls.end(send);
        await done;
        await expect('', [226, 250]).catch(async () => {
          // Some servers answer the transfer-complete reply only after a
          // no-op; read one more reply before giving up.
          const r = await readReply();
          if (r.code !== 226 && r.code !== 250) {
            throw new S3Error(r.code, `FTP${r.code}`, `The FTP server answered ${r.code}.`, false);
          }
        });
        return Buffer.concat(chunks);
      };

      const out = await fn({ cmd: expect as never, data });
      await cmd('QUIT').catch(() => undefined);
      return out;
    } finally {
      socket.destroy();
    }
  }

  async headBucket(): Promise<{ bucket: string; region: string }> {
    await this.session(async ({ cmd }) => {
      await (cmd as (l: string, c: number[]) => Promise<Reply>)('PWD', [257]);
    });
    return { bucket: this.cfg.rootPath || '/', region: 'ftps' };
  }

  async listAll(prefix = ''): Promise<S3ObjectSummary[]> {
    const start = [this.cfg.rootPath.replace(/^\/+|\/+$/g, ''), this.cfg.prefix, prefix]
      .filter(Boolean).join('/');
    return this.session(async ({ data }) => {
      const out: S3ObjectSummary[] = [];
      const visited = new Set<string>();
      const queue: string[] = [start];
      while (queue.length > 0) {
        const dir = queue.shift()!;
        if (visited.has(dir)) continue;
        visited.add(dir);
        const listing = await data(`MLSD ${dir ? `/${dir}` : '/'}`);
        for (const line of listing.toString('utf8').split(/\r?\n/)) {
          const m = /^([^ ]+) (.*)$/.exec(line.trim());
          if (!m) continue;
          const facts = Object.fromEntries(m[1]!.split(';').filter(Boolean)
            .map((f) => { const i = f.indexOf('='); return [f.slice(0, i).toLowerCase(), f.slice(i + 1)]; }));
          const name = m[2]!;
          if (name === '.' || name === '..') continue;
          const rel = dir ? `${dir}/${name}` : name;
          if (facts.type === 'dir') { queue.push(rel); continue; }
          if (facts.type !== 'file') continue;
          const root = [this.cfg.rootPath.replace(/^\/+|\/+$/g, ''), this.cfg.prefix]
            .filter(Boolean).join('/');
          out.push({
            key: root && rel.startsWith(`${root}/`) ? rel.slice(root.length + 1) : rel,
            etag: facts.modify ?? null,
            size: Number(facts.size ?? 0) || 0,
            lastModified: facts.modify ?? null, storageClass: null,
          });
        }
      }
      return out;
    });
  }

  async put(key: string, body: Buffer): Promise<{ etag: string | null }> {
    const full = this.fullKey(key);
    await this.session(async ({ cmd, data }) => {
      const parts = full.split('/').slice(0, -1);
      let dir = '';
      for (const part of parts) {
        dir = dir ? `${dir}/${part}` : part;
        await (cmd as (l: string, c: number[]) => Promise<Reply>)(`MKD /${dir}`, [257, 550])
          .catch(() => undefined);
      }
      await data(`STOR /${full}`, body);
    });
    return { etag: null };
  }

  async get(key: string, maxBytes = 256 * 1024 * 1024): Promise<{ body: Buffer; etag: string | null }> {
    const body = await this.session(({ data }) => data(`RETR /${this.fullKey(key)}`));
    if (body.length > maxBytes) {
      throw new S3Error(null, 'TooLarge', 'The object is larger than the read limit.', false);
    }
    return { body, etag: null };
  }

  async head(key: string): Promise<S3HeadResult | null> {
    try {
      return await this.session(async ({ cmd }) => {
        const size = await (cmd as (l: string, c: number[]) => Promise<Reply>)(
          `SIZE /${this.fullKey(key)}`, [213]);
        const mdtm = await (cmd as (l: string, c: number[]) => Promise<Reply>)(
          `MDTM /${this.fullKey(key)}`, [213]).catch(() => null);
        return {
          etag: mdtm?.text.replace(/^[0-9]{3} /, '') ?? null,
          size: Number(size.text.replace(/^[0-9]{3} /, '')) || 0,
          contentType: null,
          lastModified: mdtm?.text.replace(/^[0-9]{3} /, '') ?? null, metadata: {},
        };
      });
    } catch (e) {
      if (e instanceof S3Error && e.status === 550) return null;
      throw e;
    }
  }

  async remove(key: string): Promise<void> {
    await this.session(async ({ cmd }) => {
      await (cmd as (l: string, c: number[]) => Promise<Reply>)(`DELE /${this.fullKey(key)}`, [250]);
    });
  }

  async copy(sourceKey: string, targetKey: string): Promise<{ etag: string | null }> {
    const { body } = await this.get(sourceKey);
    return this.put(targetKey, body);
  }
}
