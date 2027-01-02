import { CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Request, Response } from 'express';
import multer from 'multer';
import type { Observable } from 'rxjs';
import type { AuthContext } from '../auth/auth.types';
import { SyslogService } from '../auth/syslog.service';
import { fileLimit } from './file-limits';
import { ProblemException } from '../common/problem';
import { declaredOverCap, effectiveCapBytes, uploadGate } from '../common/upload-gate';

/**
 * ARCH46-24 (12624): the one streaming upload door. Every file-upload route used to buffer the whole file in
 * process memory (multer memory storage, up to 200 MB a file, no concurrency bound), so concurrent large uploads
 * could exhaust memory and kill the process for everyone. This interceptor streams the file to a private temp
 * file on disk instead, under three settings an admin controls from Settings > Data > Files and exports limits:
 * the global per-file cap (upload_max_mb, 0 removes it), how many uploads run at once (upload_concurrent_max,
 * 0 removes it) and the aggregate in-flight budget (upload_inflight_max_mb, 0 removes it). Removing a limit
 * never switches the feature off and never puts the bytes back in memory.
 *
 * Refusals are clear and early: a declared Content-Length over the cap is refused 413 before a byte is read; a
 * full gate is refused 429 before the body is read; an undeclared oversize is stopped by the parser while
 * streaming to disk (413). Every refusal is written to the System Log and raised as a security alert (deduped
 * per user, route and hour) so an admin sees repeated abuse without being flooded. The temp file is removed when
 * the response closes, whatever the handler did; services store the bytes through the encrypted, virus-scanned
 * object store (putUploadFile streams from the temp path) before answering.
 *
 * It lives in file-limits (the platform owner of files.limits), not common: common imports no
 * feature folder, and an edge common -> auth merged common and six more modules into the largest
 * import cycle on the union with main.
 *
 * The session guard has already run when an interceptor runs, so permissions are unchanged: only a signed-in
 * caller who may use the route reaches the parser, exactly as with the old memory interceptor.
 */
export interface StreamingUploadOptions {
  /** The route's own feature cap in bytes, or null when only the admin's global cap applies. */
  routeCapBytes: number | null;
  fields?: number;
  parts?: number;
  fieldSize?: number;
}

/** What a handler receives: the file on disk (path) from this interceptor, or in memory (buffer) from an internal caller. */
export interface UploadedStreamFile {
  originalname: string;
  mimetype?: string;
  size?: number;
  path?: string;
  buffer?: Buffer;
}

const STREAMING_UPLOAD_KEY = 'sham:streaming_upload';
export const StreamingUpload = (opts: StreamingUploadOptions) => SetMetadata(STREAMING_UPLOAD_KEY, opts);

export const uploadedSize = (f: UploadedStreamFile): number => f.size ?? f.buffer?.length ?? 0;

/**
 * The one path an uploaded file may be read from: the private temp file this interceptor created
 * (mkdtemp under the OS temp dir, a random-UUID file name inside it). Anything else is refused, so a
 * caller-supplied path can never steer a read outside the upload temp area.
 */
// The temp path is never taken from the file object a caller can see: the interceptor
// registers the exact server-created path against the exact object it handed to the
// handler, and only that registration can be read back. A caller-supplied or copied
// path therefore cannot steer a read anywhere (CodeQL path-injection door closed by
// construction, not by sanitising user input).
const tempPaths = new WeakMap<UploadedStreamFile, string>();

function uploadedTempPath(f: UploadedStreamFile): string {
  const p = tempPaths.get(f);
  if (!p) {
    throw new ProblemException(422, 'file_rejected', { detail: 'The upload is not available.', extra: { reason: 'invalid_upload_path' } });
  }
  return p;
}

/** A read stream over the validated temp file (whole-file scans that must not load it into memory). */
export function uploadedStream(f: UploadedStreamFile) {
  return createReadStream(uploadedTempPath(f));
}

/** The first `n` bytes (type sniffing, EXIF): read from disk, never the whole file. */
const MAX_HEAD_BYTES = 1024 * 1024; // every caller asks for at most this (EXIF/geo head, sniff head)

export async function uploadedHead(f: UploadedStreamFile, n: number): Promise<Buffer> {
  const want = Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), MAX_HEAD_BYTES) : 0;
  if (f.buffer) return f.buffer.subarray(0, want);
  const fh = await fs.open(uploadedTempPath(f), 'r');
  try {
    const size = uploadedSize(f);
    const buf = Buffer.alloc(size > 0 && size < want ? Math.floor(size) : want);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/** The whole file in memory. Only for callers whose own cap is small (a logo, a template) or a bounded transform. */
export async function uploadedBytes(f: UploadedStreamFile): Promise<Buffer> {
  return f.buffer ?? fs.readFile(uploadedTempPath(f));
}

/** SHA-256 by streaming the temp file; the bytes never sit in memory whole. */
export async function uploadedSha256(f: UploadedStreamFile): Promise<string> {
  if (f.buffer) return createHash('sha256').update(f.buffer).digest('hex');
  const hash = createHash('sha256');
  for await (const chunk of uploadedStream(f)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** The slice of the object store an upload needs (structural, so common never imports the documents module). */
export interface UploadStore {
  put(key: string, body: Buffer): Promise<void>;
  putUploadFile(key: string, path: string, size: number): Promise<void>;
}

/** Stores an uploaded file through the encrypted, virus-scanned store, streaming from disk when it arrived on disk. */
export async function storeUploaded(store: UploadStore, key: string, f: UploadedStreamFile): Promise<void> {
  if (f.path) await store.putUploadFile(key, uploadedTempPath(f), uploadedSize(f));
  else await store.put(key, f.buffer!);
}

@Injectable()
export class StreamingUploadInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly syslog: SyslogService,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const opts = this.reflector.getAllAndOverride<StreamingUploadOptions | undefined>(STREAMING_UPLOAD_KEY, [context.getHandler(), context.getClass()]);
    if (!opts) return next.handle();
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { file?: UploadedStreamFile; auth?: AuthContext; id?: string }>();
    const res = http.getResponse<Response>();
    const cap = effectiveCapBytes(opts.routeCapBytes, fileLimit('upload_max_mb'));
    const route = `${req.method} ${req.path}`;
    const refuse = async (status: number, code: 'file_too_large' | 'rate_limited', reason: string, detail: string): Promise<never> => {
      const declared = Number(req.headers['content-length'] ?? 0) || null;
      await this.syslog.write('warn', `upload refused before buffering: ${reason}`,
        { route, reason, declared_bytes: declared, cap_bytes: cap, in_flight: uploadGate.inFlight }, req.auth?.user.id, req.id, 'upload-gate');
      const hour = new Date().toISOString().slice(0, 13);
      await this.syslog.securityAlert('upload_gate', 'warn', 'An upload was refused by the upload limits',
        { route, reason, declared_bytes: declared, cap_bytes: cap },
        `upload_gate:${req.auth?.user.id ?? 'anon'}:${route}:${hour}`, req.auth?.user.id, req.ip ?? undefined);
      throw new ProblemException(status, code, { detail, extra: { reason, cap_bytes: cap }, commit: true });
    };
    // Declared oversize: refused unread, before the gate and before the parser.
    if (declaredOverCap(req.headers['content-length'], cap)) {
      await refuse(413, 'file_too_large', 'declared_too_large',
        cap === null ? 'The file is too large.' : `The file is larger than the ${Math.round(cap / 1024 / 1024)} MB limit.`);
    }
    const declared = Number(req.headers['content-length'] ?? 0);
    const slot = uploadGate.tryAcquire(declared > 0 ? declared : (cap ?? 0), {
      maxConcurrent: fileLimit('upload_concurrent_max'),
      maxInflightBytes: fileLimit('upload_inflight_max_mb') * 1024 * 1024,
    });
    if ('refusal' in slot) {
      await refuse(429, 'rate_limited', slot.refusal,
        'Too many large uploads are in progress right now: wait a moment and try again. An admin can raise the limit in Settings > Data > Files and exports limits.');
    }
    const release = (slot as { release: () => void }).release;
    let dir: string | null = null;
    const cleanup = (): void => {
      release();
      if (dir) void fs.rm(dir, { recursive: true, force: true }).catch((err: unknown) => { console.warn('[p1] swallowed error in streaming-upload.ts:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    };
    res.once('close', cleanup);
    try {
      dir = await fs.mkdtemp(join(tmpdir(), 'sham-upload-')); // mode 0700, owned by the API user
      const handler = multer({
        storage: multer.diskStorage({
          destination: dir,
          filename: (_r, _f, cb) => cb(null, randomUUID()),
        }),
        limits: {
          fileSize: cap === null ? Number.POSITIVE_INFINITY : cap + 1024,
          files: 1,
          fields: opts.fields ?? 10,
          parts: opts.parts ?? 12,
          fieldSize: opts.fieldSize ?? 64 * 1024,
          headerPairs: 40,
        },
      }).single('file');
      await new Promise<void>((resolve, reject) => handler(req, res, (err: unknown) => (err ? reject(err as Error) : resolve())));
      if (req.file && dir) {
        // Register the one file the parser wrote into the private dir, discovered
        // from the directory itself (server-side), never from request data.
        const entries = await fs.readdir(dir);
        const name = entries.length === 1 ? (entries[0] ?? '') : '';
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(name)) {
          throw new ProblemException(422, 'file_rejected', { detail: 'The upload is not available.', extra: { reason: 'invalid_upload_path' } });
        }
        tempPaths.set(req.file, join(dir, name));
      }
    } catch (e) {
      cleanup();
      res.removeListener('close', cleanup);
      const code = (e as { code?: string }).code;
      if (code === 'LIMIT_FILE_SIZE') {
        await refuse(413, 'file_too_large', 'file_too_large',
          cap === null ? 'The file is too large.' : `The file is larger than the ${Math.round(cap / 1024 / 1024)} MB limit.`);
      }
      throw new ProblemException(422, 'file_rejected', {
        detail: 'The upload is not a valid single-file form.',
        extra: { reason: 'invalid_upload_form', multer: code ?? null },
        commit: true,
      });
    }
    return next.handle();
  }
}
