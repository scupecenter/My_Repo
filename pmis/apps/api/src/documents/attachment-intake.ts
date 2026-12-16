import { createHash } from 'node:crypto';
import { canonicalExt, sniff } from './sniff';
import { newObjectKey } from './storage.service';

/**
 * The one gate every attachment from outside the system passes before it is
 * stored (file protection item 10, 2026-12-16): mail, Jira, ERP, calendar
 * and e-signature attachments — and any future source — enter through
 * `AttachmentIntakeGate.accept()` and nowhere else. The gate checks, in
 * order: the source is enabled in settings, the size limit, the magic bytes
 * (sniff.ts, never the typed name), the format allowlist of the source, and
 * only then stores the bytes through `ProtectedStorage.put()` — the existing
 * ClamAV scan point, which refuses malware before anything is written and
 * encrypts what it stores. There is no parallel pipeline: a new source adds
 * one enum value and one settings row, not a new storage path. The guard
 * test (test/attachment-intake.test.ts) fails when code outside the storage
 * layer writes attachment bytes directly.
 */
export const ATTACHMENT_SOURCES = ['mail', 'jira', 'erp', 'calendar', 'esign', 'other'] as const;
export type AttachmentSource = (typeof ATTACHMENT_SOURCES)[number];

export interface AttachmentSourcePolicy {
  enabled: boolean;
  max_mb: number;
  /** Canonical extensions the source may bring; empty means the sniff allowlist alone decides. */
  formats: string[];
}

const DOC_FORMATS = ['pdf', 'jpg', 'png', 'webp', 'heic', 'xlsx', 'docx', 'pptx', 'txt', 'eml', 'msg'];

/** Defaults until an admin saves the setting (intake.attachments): every source on, 25 MB, document formats. */
export const ATTACHMENT_INTAKE_DEFAULTS: Record<AttachmentSource, AttachmentSourcePolicy> = {
  mail: { enabled: true, max_mb: 25, formats: [...DOC_FORMATS] },
  jira: { enabled: true, max_mb: 25, formats: [...DOC_FORMATS] },
  erp: { enabled: true, max_mb: 25, formats: [...DOC_FORMATS] },
  calendar: { enabled: true, max_mb: 25, formats: [...DOC_FORMATS] },
  esign: { enabled: true, max_mb: 25, formats: ['pdf'] },
  other: { enabled: true, max_mb: 25, formats: [...DOC_FORMATS] },
};

let current: Partial<Record<AttachmentSource, AttachmentSourcePolicy>> = {};

/** Replaces the policy cache with the values the database returned; a malformed source keeps its default. */
export function applyAttachmentIntakeSettings(values: Record<string, unknown>): void {
  const next: Partial<Record<AttachmentSource, AttachmentSourcePolicy>> = {};
  for (const source of ATTACHMENT_SOURCES) {
    const v = values[source] as Partial<AttachmentSourcePolicy> | undefined;
    if (!v || typeof v !== 'object') continue;
    const d = ATTACHMENT_INTAKE_DEFAULTS[source];
    next[source] = {
      enabled: typeof v.enabled === 'boolean' ? v.enabled : d.enabled,
      max_mb: typeof v.max_mb === 'number' && Number.isInteger(v.max_mb) && v.max_mb >= 1 && v.max_mb <= 200 ? v.max_mb : d.max_mb,
      formats: Array.isArray(v.formats) ? v.formats.filter((x): x is string => typeof x === 'string').map(canonicalExt) : d.formats,
    };
  }
  current = next;
}

export function attachmentPolicy(source: AttachmentSource): AttachmentSourcePolicy {
  return current[source] ?? ATTACHMENT_INTAKE_DEFAULTS[source];
}

export function resetAttachmentIntakeSettings(): void {
  current = {};
}

export type AttachmentRejectReason =
  | 'source_disabled' | 'empty' | 'file_too_large' | 'executable' | 'archive' | 'macro'
  | 'script' | 'html' | 'unknown_type' | 'format_not_allowed' | 'malware' | 'scan_unavailable';

export class AttachmentRejected extends Error {
  constructor(readonly reason: AttachmentRejectReason, readonly detail: string) {
    super(detail);
    this.name = 'AttachmentRejected';
  }
}

export interface AcceptedAttachment {
  source: AttachmentSource;
  /** Random storage key (newObjectKey); nothing in it comes from the sender. */
  storage_key: string;
  ext: string;
  mime: string;
  size_bytes: number;
  sha256: string;
}

/** The slice of ProtectedStorage the gate needs; put() is the ClamAV scan point. */
export interface AttachmentStore {
  put(key: string, body: Buffer): Promise<void>;
}

const MB = 1024 * 1024;

export class AttachmentIntakeGate {
  constructor(private readonly store: AttachmentStore) {}

  /**
   * Checks and stores one external attachment. `policy` overrides the saved
   * setting for a caller with a narrower rule (the mail inbox accepts xlsx
   * only, at its own size limit) — the checks and the scan are the same.
   * Throws AttachmentRejected; nothing is stored for a refused file.
   */
  async accept(input: {
    source: AttachmentSource;
    filename: string;
    bytes: Buffer;
    policy?: Partial<AttachmentSourcePolicy>;
  }): Promise<AcceptedAttachment> {
    const policy: AttachmentSourcePolicy = { ...attachmentPolicy(input.source), ...input.policy };
    if (!policy.enabled) throw new AttachmentRejected('source_disabled', `Attachments from ${input.source} are switched off in Settings.`);
    if (input.bytes.length === 0) throw new AttachmentRejected('empty', 'The attachment is empty.');
    if (input.bytes.length > policy.max_mb * MB) {
      throw new AttachmentRejected('file_too_large', `The attachment is larger than ${policy.max_mb} MB.`);
    }
    const sniffed = sniff(input.bytes, input.filename);
    if (!sniffed.ok) throw new AttachmentRejected(sniffed.reason, sniffed.detail);
    const formats = policy.formats.map(canonicalExt);
    if (formats.length > 0 && !formats.includes(sniffed.ext)) {
      throw new AttachmentRejected('format_not_allowed', `A ${sniffed.ext} attachment is not accepted from ${input.source}.`);
    }
    const key = newObjectKey(input.source === 'mail' ? 'imports' : 'docs');
    try {
      await this.store.put(key, input.bytes); // ClamAV scan + encryption inside ProtectedStorage.put
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'file_rejected') throw new AttachmentRejected('malware', 'The attachment contains malware and was not stored.');
      if (code === 'malware_scan_unavailable') throw new AttachmentRejected('scan_unavailable', 'The virus scanner is not available: try again later.');
      throw e;
    }
    return {
      source: input.source,
      storage_key: key,
      ext: sniffed.ext,
      mime: sniffed.mime,
      size_bytes: input.bytes.length,
      sha256: createHash('sha256').update(input.bytes).digest('hex'),
    };
  }
}
