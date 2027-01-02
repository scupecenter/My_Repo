import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { createWriteStream } from 'node:fs';

/**
 * One owner for writing a zip to a private temp file (jscpd wave 3):
 * the document zip, the media export and the data-reset archive all
 * stream fflate into a 0600 file, surface a zip error after the write
 * finishes, add stream/text entries, de-duplicate entry paths and
 * leave unscanned files out. Callers keep their layout, index and
 * audit behaviour.
 */
export interface ZipFileWriter {
  zip: Zip;
  /** End the zip, wait for the file, and throw a captured zip error. */
  finish(): Promise<void>;
}

export function openZipFile(path: string): ZipFileWriter {
  const out = createWriteStream(path, { mode: 0o600 });
  const done = new Promise<void>((res, rej) => {
    out.on('finish', res);
    out.on('error', rej);
  });
  let zipError: Error | null = null;
  const zip = new Zip((err, chunk, final) => {
    if (err) {
      zipError = err;
      return;
    }
    out.write(Buffer.from(chunk));
    if (final) out.end();
  });
  return {
    zip,
    async finish(): Promise<void> {
      zip.end();
      await done;
      if (zipError) throw zipError;
    },
  };
}

/** Add one streamed entry; `onChunk` observes bytes (counting) without changing them. */
export async function addZipStream(
  zip: Zip,
  path: string,
  stream: AsyncIterable<unknown>,
  onChunk?: (chunk: Buffer) => void,
): Promise<void> {
  const entry = new ZipPassThrough(path);
  zip.add(entry);
  for await (const chunk of stream) {
    if (onChunk) onChunk(chunk as Buffer);
    entry.push(new Uint8Array(chunk as Buffer));
  }
  entry.push(new Uint8Array(0), true);
}

/** Add one in-memory entry (one rendered package) in chunks, compressed as it is pushed, so a bulk zip never holds every entry or the finished archive in memory. */
export async function addZipBytes(zip: Zip, path: string, bytes: Uint8Array): Promise<void> {
  const entry = new ZipDeflate(path, { level: 6 });
  zip.add(entry);
  const CHUNK = 256 * 1024;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    entry.push(bytes.subarray(i, Math.min(bytes.length, i + CHUNK)));
    await new Promise((r) => setImmediate(r));
  }
  entry.push(new Uint8Array(0), true);
}

/** Add one text entry with a UTF-8 BOM, CRLF lines and a trailing CRLF (the index/manifest shape). */
export function addZipText(zip: Zip, path: string, lines: string[]): void {
  const entry = new ZipPassThrough(path);
  zip.add(entry);
  entry.push(new Uint8Array(Buffer.from('\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8')), true);
}

/** First free `folder/name`, suffixing `_2`, `_3`… before the extension; records the path as used. */
export function uniqueZipPath(used: Set<string>, folder: string, name: string): string {
  let path = `${folder}/${name}`;
  for (let n = 2; used.has(path.toLowerCase()); n++) path = `${folder}/${name.replace(/(\.[a-z0-9]+)$/, `_${n}$1`)}`;
  used.add(path.toLowerCase());
  return path;
}

/**
 * Q195: a zip carries only files that passed the virus scan; a file in
 * quarantine (pending_rescan or infected) is left out and listed.
 */
export function scanPartition<T>(rows: T[], states: Map<string, string>, keyOf: (r: T) => string): { skipped: T[]; included: T[] } {
  const skipped = rows.filter((r) => {
    const st = states.get(keyOf(r));
    return st !== undefined && st !== 'clean' && st !== 'legacy';
  });
  const included = rows.filter((r) => !skipped.includes(r));
  return { skipped, included };
}

/** One CSV cell; a leading spreadsheet trigger is quoted so a file name cannot run. */
export const csvCell = (v: unknown): string => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};
