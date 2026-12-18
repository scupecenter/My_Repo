import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { loadSharp } from '../common/thumbs';
import { parseEncKey } from '../common/totp';
import type { ScanConfig } from '../config/config';
import { ClamdScanner, ScannerUnavailable, type Scanner } from './clamav';

/**
 * Quarantine protection (file protection item 7, Ahmed 2026-12-16): bytes that wait unscanned or undecided
 * never sit in the database in the clear, and no scan verdict is ever taken from a client's word.
 *
 * - Held inbound files: scanned with clamd on receipt, then sealed AES-256-GCM (key = TOTP_ENC_KEY, the same
 *   server key the inbound secrets use; authenticated data binds source + content hash, so a ciphertext moved
 *   to another row does not open). Attach opens, verifies the hash, and only then enters the normal upload.
 * - Identity bytea (logo, login backgrounds): sniffed, metadata-stripped, scanned, and sealed the same way;
 *   reads open transparently and legacy plaintext rows still read until their next upload reseals them.
 * - Marketplace releases: the package bytes themselves are uploaded, hashed server-side (the fingerprint),
 *   scanned with clamd, and stored encrypted through ProtectedStorage; scan_status is derived from that real
 *   verdict, never accepted from the request.
 *
 * Settings are the `files.quarantine` object of migration 12241 (door /settings/file-protection); the
 * defaults below match its SQL defaults.
 */
export interface QuarantineSettings {
  inbound_encrypt_at_rest: boolean;
  inbound_scan_on_receive: boolean;
  inbound_scan_failure: 'hold_unscanned' | 'reject';
  quarantine_retention_days: number;
  quarantine_key_rotation_days: number;
  identity_scan_required: boolean;
  identity_strip_metadata: boolean;
  marketplace_require_package_scan: boolean;
  marketplace_max_package_mb: number;
  marketplace_scan_failure: 'scan_pending' | 'scan_fail';
}

export const QUARANTINE_DEFAULTS: QuarantineSettings = {
  inbound_encrypt_at_rest: true,
  inbound_scan_on_receive: true,
  inbound_scan_failure: 'hold_unscanned',
  quarantine_retention_days: 30,
  quarantine_key_rotation_days: 365,
  identity_scan_required: true,
  identity_strip_metadata: true,
  marketplace_require_package_scan: true,
  marketplace_max_package_mb: 512,
  marketplace_scan_failure: 'scan_pending',
};

export function quarantineSettings(raw: unknown): QuarantineSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = QUARANTINE_DEFAULTS;
  const bool = (v: unknown, dv: boolean): boolean => (typeof v === 'boolean' ? v : dv);
  const num = (v: unknown, dv: number, lo: number, hi: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dv;
  return {
    inbound_encrypt_at_rest: bool(r.inbound_encrypt_at_rest, d.inbound_encrypt_at_rest),
    inbound_scan_on_receive: bool(r.inbound_scan_on_receive, d.inbound_scan_on_receive),
    inbound_scan_failure: r.inbound_scan_failure === 'reject' ? 'reject' : d.inbound_scan_failure,
    quarantine_retention_days: num(r.quarantine_retention_days, d.quarantine_retention_days, 1, 3650),
    quarantine_key_rotation_days: num(r.quarantine_key_rotation_days, d.quarantine_key_rotation_days, 30, 3650),
    identity_scan_required: bool(r.identity_scan_required, d.identity_scan_required),
    identity_strip_metadata: bool(r.identity_strip_metadata, d.identity_strip_metadata),
    marketplace_require_package_scan: bool(r.marketplace_require_package_scan, d.marketplace_require_package_scan),
    marketplace_max_package_mb: num(r.marketplace_max_package_mb, d.marketplace_max_package_mb, 1, 512), // hard ceiling: the upload gate streams at most 512 MB to disk, one at a time (Strix 2026-12-18)
    marketplace_scan_failure: r.marketplace_scan_failure === 'scan_fail' ? 'scan_fail' : d.marketplace_scan_failure,
  };
}

export class QuarantineError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'QuarantineError';
    this.code = code;
  }
}

// ------------------------------------------------------------------ sealing
/** Envelope: 'SHQ1' | iv(12) | tag(16) | ciphertext. The magic makes sealed vs legacy-plain unambiguous. */
export const SEAL_MAGIC = Buffer.from('SHQ1', 'latin1');
export const isSealed = (bytes: Buffer): boolean => bytes.length > 4 + 12 + 16 && bytes.subarray(0, 4).equals(SEAL_MAGIC);

export function quarantineKey(totpEncKey: string): Buffer {
  const k = parseEncKey(totpEncKey);
  if (!k) throw new QuarantineError('encryption_key_missing', 'The server encryption key is not configured: the file was not stored.');
  return k;
}

export function sealBytes(key: Buffer, aad: string, plain: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([SEAL_MAGIC, iv, c.getAuthTag(), ct]);
}

/** Opens a sealed envelope; legacy plaintext (no magic) is returned as it is, for rows written before item 7. */
export function openBytes(key: Buffer, aad: string, stored: Buffer): Buffer {
  if (!isSealed(stored)) return stored;
  try {
    const d = createDecipheriv('aes-256-gcm', key, stored.subarray(4, 16), { authTagLength: 16 });
    d.setAAD(Buffer.from(aad, 'utf8'));
    d.setAuthTag(stored.subarray(16, 32));
    return Buffer.concat([d.update(stored.subarray(32)), d.final()]);
  } catch {
    throw new QuarantineError('quarantine_open_failed', 'The held file could not be opened (wrong key or tampered bytes): it was not used.');
  }
}

export const sha256Hex = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

// ------------------------------------------------------------------ scanning
export type ScanOutcome =
  | { status: 'clean'; signature: null }
  | { status: 'infected'; signature: string }
  | { status: 'unscanned'; signature: null; reason: string };

export function scannerFromConfig(scan: ScanConfig): Scanner | null {
  if (scan.mode !== 'clamd') return null;
  return new ClamdScanner({ socket: scan.socket, host: scan.host, port: scan.port, timeoutMs: scan.timeoutMs });
}

/** A real clamd verdict. No scanner configured or clamd unreachable is 'unscanned', never a silent pass. */
export async function scanBytes(scanner: Scanner | null, bytes: Buffer): Promise<ScanOutcome> {
  if (!scanner) return { status: 'unscanned', signature: null, reason: 'malware scan is off (MALWARE_SCAN)' };
  try {
    const v = await scanner.scan(bytes);
    return v.infected ? { status: 'infected', signature: v.signature ?? 'unknown' } : { status: 'clean', signature: null };
  } catch (e) {
    if (e instanceof ScannerUnavailable) return { status: 'unscanned', signature: null, reason: e.message };
    throw e;
  }
}

/** The same verdict for a package streamed from disk: the bytes never enter process memory whole. */
export async function scanStream(scanner: Scanner | null, open: () => import('node:stream').Readable): Promise<ScanOutcome> {
  if (!scanner) return { status: 'unscanned', signature: null, reason: 'malware scan is off (MALWARE_SCAN)' };
  try {
    const v = await scanner.scan(open());
    return v.infected ? { status: 'infected', signature: v.signature ?? 'unknown' } : { status: 'clean', signature: null };
  } catch (e) {
    if (e instanceof ScannerUnavailable) return { status: 'unscanned', signature: null, reason: e.message };
    throw e;
  }
}

// ------------------------------------------------------------------ identity assets
/**
 * Identity image preparation: strip metadata by re-encode (SVG: drop metadata/title/desc/comments), scan the
 * result, seal it. Returns the bytes to store in ui_assets.bytes. When identity_scan_required is on and no
 * real verdict can be had, the upload is refused rather than stored unscanned.
 */
export async function prepareIdentityAsset(
  key: Buffer, aad: string, bytes: Buffer, ext: string, scanner: Scanner | null, s: QuarantineSettings,
): Promise<{ stored: Buffer; scan: ScanOutcome }> {
  let clean = bytes;
  if (s.identity_strip_metadata) {
    if (ext === 'svg') {
      const text = bytes.toString('utf8')
        .replace(/<metadata[\s>][\s\S]*?<\/metadata\s*>/gi, '')
        .replace(/<title[\s>][\s\S]*?<\/title\s*>/gi, '')
        .replace(/<desc[\s>][\s\S]*?<\/desc\s*>/gi, '')
        .replace(/<!--[\s\S]*?-->/g, '');
      if (/<script[\s>]|\son[a-z]+\s*=|javascript:/i.test(text)) {
        throw new QuarantineError('svg_active_content', 'The SVG carries active content: it was not stored.');
      }
      clean = Buffer.from(text, 'utf8');
    } else {
      const sharp = await loadSharp();
      if (!sharp) throw new QuarantineError('sanitizer_unavailable', 'The image processor is not available on this server: the image was not stored.');
      try {
        let img = sharp(bytes, { failOn: 'error', limitInputPixels: 25_000_000 }).rotate();
        if (ext === 'jpg') img = img.jpeg({ quality: 92, mozjpeg: true });
        else if (ext === 'png') img = img.png({ compressionLevel: 9 });
        else if (ext === 'webp') img = img.webp({ quality: 92 });
        else throw new QuarantineError('format_not_allowed', 'Choose a PNG, JPEG, SVG or WebP image.');
        clean = await img.toBuffer();
      } catch (e) {
        if (e instanceof QuarantineError) throw e;
        throw new QuarantineError('image_unreadable', 'The image could not be processed safely: it was not stored.');
      }
    }
  }
  const scan = await scanBytes(scanner, clean);
  if (scan.status === 'infected') {
    throw new QuarantineError('malware', `The virus scan found malware (${scan.signature}): the image was not stored.`);
  }
  if (scan.status === 'unscanned' && s.identity_scan_required) {
    throw new QuarantineError('malware_scan_unavailable', `The virus scanner is not available (${scan.reason}): the image was not stored. Turn the scan on, or switch identity_scan_required off in Settings > File protection.`);
  }
  return { stored: sealBytes(key, aad, clean), scan };
}
