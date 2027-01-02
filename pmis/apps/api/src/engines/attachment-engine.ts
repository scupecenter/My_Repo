/**
 * Attachment Engine (one owner): the single registry of attachment owner
 * patterns and the one scan/retention/delete policy every pattern obeys.
 * The 9 historical patterns keep their owner tables (they are domain
 * records, not parallel attachment stores); what is unified is the policy:
 * bytes always go through StorageService (S3/MinIO or local, AES-256-GCM
 * envelope), every upload is ClamAV-scanned fail-closed, retention and
 * delete emit `attachment.deleted` / `attachment.retention_due` on the one
 * outbox, and no pattern may store bytes or decide scan failure itself.
 * Connect message attachments reuse this engine (same storage keys under
 * the `chat` prefix, same scan gate) instead of a Connect-only path.
 */
export interface AttachmentOwnerPattern {
  pattern: string;
  ownerTable: string;
  storagePrefix: 'docs' | 'forms' | 'exports' | 'imports' | 'chat';
  retentionDays: number | null;
}

export const ATTACHMENT_OWNER_PATTERNS: AttachmentOwnerPattern[] = [
  { pattern: 'document', ownerTable: 'company_documents', storagePrefix: 'docs', retentionDays: null },
  { pattern: 'blank_form', ownerTable: 'document_blank_forms', storagePrefix: 'forms', retentionDays: null },
  { pattern: 'connect_message', ownerTable: 'message_attachments', storagePrefix: 'chat', retentionDays: null },
  { pattern: 'mail_message', ownerTable: 'mail_message_attachments', storagePrefix: 'docs', retentionDays: 365 },
  { pattern: 'kb_article', ownerTable: 'kb_article_files', storagePrefix: 'docs', retentionDays: null },
  { pattern: 'field_photo', ownerTable: 'field_form_photos', storagePrefix: 'docs', retentionDays: null },
  { pattern: 'import_upload', ownerTable: 'import_uploads', storagePrefix: 'imports', retentionDays: 90 },
  { pattern: 'inbound_file', ownerTable: 'inbound_files', storagePrefix: 'imports', retentionDays: 90 },
  { pattern: 'data_reset_file', ownerTable: 'data_reset_request_files', storagePrefix: 'exports', retentionDays: 30 },
];

export function attachmentPattern(pattern: string): AttachmentOwnerPattern {
  const found = ATTACHMENT_OWNER_PATTERNS.find((p) => p.pattern === pattern);
  if (!found) throw new Error(`unknown attachment pattern: ${pattern}`);
  return found;
}

/**
 * The one scan policy: fail-closed. A missing/unreachable scanner or a
 * non-verdict refuses the upload (503); `fail_open` is no longer honoured
 * anywhere. Returns the refusal, or null when the upload may proceed.
 */
export function scanRefusal(input: { scannerConfigured: boolean; verdict: 'clean' | 'infected' | 'unavailable' | null }): { status: number; code: string } | null {
  if (!input.scannerConfigured || input.verdict === 'unavailable' || input.verdict === null) {
    return { status: 503, code: 'malware_scan_unavailable' };
  }
  if (input.verdict === 'infected') return { status: 422, code: 'file_rejected' };
  return null;
}

/** Retention decision for one object, shared by every pattern's purge job. */
export function retentionDue(pattern: string, createdAt: Date, now: Date, legalHold: boolean): boolean {
  if (legalHold) return false;
  const days = attachmentPattern(pattern).retentionDays;
  if (days === null) return false;
  return now.getTime() - createdAt.getTime() >= days * 86_400_000;
}
