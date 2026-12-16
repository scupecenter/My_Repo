/**
 * The one client-side check before a file is sent (file protection item 8,
 * 2026-12-16). Every upload surface — document slots, snag photos, field
 * photos — runs this same check with its own limits, so a file the server
 * would refuse for size, emptiness or format is refused in the browser with
 * the same words everywhere. The server still checks the bytes themselves
 * (magic bytes, virus scan); this check never replaces it.
 */
export interface UploadLimits {
  /** Largest accepted size in megabytes; undefined or 0 means no client cap. */
  maxMb?: number | null;
  /** Accepted extensions (with or without dot, any case); empty means any. */
  formats?: readonly string[] | null;
}

export type UploadPrecheckResult =
  | { ok: true }
  | { ok: false; code: 'too_large' | 'empty' | 'format_not_allowed'; maxMb?: number; formats?: string[] };

const MB = 1024 * 1024;

/** jpeg and jpg are one format; tif and tiff are one format. */
export const canonicalUploadExt = (ext: string): string => {
  const e = ext.toLowerCase().replace(/^\./, '');
  return e === 'jpeg' ? 'jpg' : e === 'tif' ? 'tiff' : e;
};

const extOf = (name: string): string => canonicalUploadExt(name.split('.').pop() ?? '');

/**
 * Checks size, emptiness and format of one file against the surface limits.
 * A camera file with no extension is judged by its MIME type, so a native
 * capture (image/jpeg) passes a jpg slot and fails a pdf slot.
 */
export function checkUpload(file: { name: string; size: number; type?: string }, limits: UploadLimits): UploadPrecheckResult {
  if (file.size === 0) return { ok: false, code: 'empty' };
  const maxMb = limits.maxMb ?? 0;
  if (maxMb > 0 && file.size > maxMb * MB) return { ok: false, code: 'too_large', maxMb };
  const formats = (limits.formats ?? []).map(canonicalUploadExt).filter(Boolean);
  if (formats.length > 0) {
    const ext = extOf(file.name);
    const mimeExt = file.type ? canonicalUploadExt(file.type.split('/').pop() ?? '') : '';
    const named = file.name.includes('.') && ext !== '';
    if (named ? !formats.includes(ext) && !formats.includes(mimeExt) : !formats.includes(mimeExt)) {
      return { ok: false, code: 'format_not_allowed', formats };
    }
  }
  return { ok: true };
}
