import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Request, Response } from 'express';
import multer from 'multer';
import { finalize, type Observable } from 'rxjs';
import { capUploadBytes, limit } from './ops-limits';
import { ProblemException } from './problem';

/**
 * ARCH46-24 (upload/AI memory exhaustion): a large upload streams to a private
 * temp file, never into memory. The parser cap is the route hard cap lowered by
 * the upload.max_mb setting, read per request, so an oversize file is refused
 * while it streams (413 file_too_large naming the cap), not after buffering.
 * upload.max_concurrent bounds how many large uploads run at once; the excess
 * is refused 429 instead of queueing bytes in RAM. The temp file is removed
 * when the handler finishes, fails, or the parser refuses the upload.
 * Consumers read the head for type sniffing, hash by streaming, and hand the
 * path to storage.putUploadedFile (virus-scanned, encrypted, streamed).
 */
export interface StreamedFile {
  originalname: string;
  mimetype: string;
  size: number;
  path: string;
}

export interface StreamUploadOptions {
  /** The route hard cap in bytes, or a function read per request (a settings cap). */
  hardBytes: number | (() => number);
  fields?: number;
  parts?: number;
  fieldSize?: number;
}

const uploadDir = (): string => join(tmpdir(), `sham-uploads-${process.pid}`);

let active = 0;
export const activeUploads = (): number => active;

@Injectable()
class StreamUploadInterceptor implements NestInterceptor {
  constructor(private readonly opts: StreamUploadOptions) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { file?: StreamedFile }>();
    const res = http.getResponse<Response>();
    const maxConcurrent = Math.max(1, limit('upload.max_concurrent'));
    if (active >= maxConcurrent) {
      throw new ProblemException(429, 'rate_limited', {
        detail: `Too many uploads at once (at most ${maxConcurrent}); try again in a moment.`,
        extra: { max_concurrent: maxConcurrent },
      });
    }
    const hard = typeof this.opts.hardBytes === 'function' ? this.opts.hardBytes() : this.opts.hardBytes;
    const max = capUploadBytes(hard);
    await fs.mkdir(uploadDir(), { recursive: true, mode: 0o700 });
    const handler = multer({
      storage: multer.diskStorage({
        destination: uploadDir(),
        filename: (_req, _file, cb) => cb(null, randomUUID()),
      }),
      limits: {
        fileSize: max, files: 1,
        fields: this.opts.fields ?? 10, parts: this.opts.parts ?? 12,
        fieldSize: this.opts.fieldSize ?? 65_536, headerPairs: 40,
      },
    }).single('file');
    active += 1;
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      active -= 1;
      const path = req.file?.path;
      if (path) void fs.rm(path, { force: true }).catch((err: unknown) => { console.warn('[p1] swallowed error in stream-upload.ts:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    };
    try {
      await new Promise<void>((resolve, reject) => handler(req, res, (err: unknown) => (err ? reject(err as Error) : resolve())));
    } catch (e) {
      release();
      const code = (e as { code?: string }).code;
      if (code === 'LIMIT_FILE_SIZE') {
        const mb = Math.max(1, Math.round(max / 1024 / 1024));
        throw new ProblemException(413, 'file_too_large', {
          detail: `The file is larger than ${mb} MB.`,
          extra: { max_size_mb: mb },
          errors: [{ path: '/file', code: 'file_too_large', message: `At most ${mb} MB.` }],
        });
      }
      throw new ProblemException(422, 'validation_failed', {
        detail: 'The upload is not a valid single-file form.',
        extra: { reason: code ?? 'invalid_multipart' },
        errors: [{ path: '/file', code: 'invalid', message: 'Send one file as the multipart field "file".' }],
      });
    }
    return next.handle().pipe(finalize(release));
  }
}

/** The streamed upload interceptor for one route: `@UseInterceptors(streamUpload({ hardBytes }))`. */
export function streamUpload(opts: StreamUploadOptions): StreamUploadInterceptor {
  return new StreamUploadInterceptor(opts);
}

/** SHA-256 of a file, streamed in chunks. */
export async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** The first bytes of a file (type sniffing, EXIF/audio headers), never the whole file. */
export async function readFileHead(path: string, bytes = 65_536): Promise<Buffer> {
  const fh = await fs.open(path, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/**
 * The whole file as a Buffer, only when the caller has already size-checked it
 * against a small cap (image stamp burning). Refuses above the cap.
 */
export async function readFileCapped(path: string, maxBytes: number): Promise<Buffer> {
  const st = await fs.stat(path);
  if (st.size > maxBytes) throw new Error(`The file is larger than ${maxBytes} bytes.`);
  return fs.readFile(path);
}

/** An internal caller that already holds small bytes (AI text, an inbound attachment) spools them to the same temp shape; the caller removes the file. */
export async function spoolBuffer(buffer: Buffer, originalname: string): Promise<StreamedFile> {
  await fs.mkdir(uploadDir(), { recursive: true, mode: 0o700 });
  const path = join(uploadDir(), randomUUID());
  await fs.writeFile(path, buffer, { mode: 0o600 });
  return { originalname, mimetype: 'application/octet-stream', size: buffer.length, path };
}

export async function removeStreamed(file: StreamedFile | undefined): Promise<void> {
  if (file) await fs.rm(file.path, { force: true }).catch((err: unknown) => { console.warn('[p1] swallowed error in stream-upload.ts:', err instanceof Error ? err.name : 'unknown'); return undefined; });
}
