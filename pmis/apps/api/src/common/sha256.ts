import { createHash } from 'node:crypto';

/** The one SHA-256 hex digest (jscpd wave 3) for upload fingerprints and import file hashes. */
export const sha256Hex = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');

/** The idempotency fingerprint of an uploaded file, null when no file was sent. */
export const fileFingerprint = (file: { buffer: Buffer } | undefined): string | null =>
  file ? sha256Hex(file.buffer) : null;
