import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { AttachmentIntakeGate, AttachmentRejected } from '../documents/attachment-intake';
import { StorageService } from '../documents/storage.service';
import { readFreeLayout } from '../master-import/free-layout';
import { guardXlsx } from '../templates/xlsx-guard';
import type { UploadedFile } from '../templates/upload.interceptor';
import { classifyTable, normalizeWord, previewNames, type InboxRules } from './email-intake-classify';

export interface EmailInboxSettingsDto {
  enabled: boolean; mailbox_address: string; allowed_senders: string[]; max_attachment_mb: number;
  reply_on_reject: boolean; quarantine_on_reject: boolean;
  updated_at: string | null; updated_by: unknown; version: number; can_edit: boolean;
}
export interface EmailInboxLogItem {
  id: string; message_id: string | null; sender: string; filename: string; sheets: string[]; selected_sheet: string | null;
  result: 'staged' | 'preview' | 'quarantined' | 'rejected'; staged_count: number; matched_rules: number;
  reason: string | null; batch: string | null; reply_queued: boolean; received_at: string; preview_count: number;
}
export interface EmailInboxPreview {
  id: string; message_id: string | null; sender: string; filename: string; sheets: string[]; selected_sheet: string | null;
  result: string; staged_count: number; matched_rules: number; reason: string | null; batch: string | null;
  received_at: string; extracted_names: { sheet: string; names: string[] }[];
}

const addressOrDomain = z.string().trim().max(320).refine(
  (v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.toLowerCase()) || /^@[^@\s]+\.[^@\s]+$/.test(v.toLowerCase()),
  'A full address or @domain.',
);
const putBody = z.object({
  enabled: z.boolean(),
  mailbox_address: z.string().trim().max(320),
  allowed_senders: z.array(addressOrDomain).max(100),
  max_attachment_mb: z.number().int().min(1).max(50),
  reply_on_reject: z.boolean(),
  quarantine_on_reject: z.boolean(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

const receiveFields = z.object({
  token: z.string().max(200),
  message_id: z.string().trim().max(200).nullish(),
  from: z.string().trim().min(3).max(320),
  to: z.string().trim().max(320),
  subject: z.string().max(300).nullish(),
  sheet: z.string().trim().max(200).nullish(),
}).strict();

const sha256Hex = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

const REPLY_REASONS: Record<string, string> = {
  email_inbox_disabled: 'the email inbox is switched off',
  email_inbox_unauthorized: 'the gateway token does not match',
  email_inbox_sender_blocked: 'the sender is not on the allowed-senders list',
  email_inbox_wrong_mailbox: 'the mail was not addressed to the intake mailbox',
  not_xlsx: 'the attachment is not a plain .xlsx workbook',
  macros_not_allowed: 'the workbook contains macros, embedded objects or external links',
  size_or_rows_exceeded: 'the workbook is larger than the allowed size',
  file_too_large: 'the attachment is larger than the allowed size',
  unreadable: 'the workbook could not be read',
  no_usable_tables: 'no table in the workbook could be used (no classified table and no single column of names)',
  malware: 'the attachment contains malware and was not stored',
  scan_unavailable: 'the virus scanner is not available, try again later',
};

/**
 * C5-7 (migration 10520): email as an inbox source. The mail gateway of the dedicated intake mailbox posts each forwarded
 * mail with its spreadsheet attachment here (multipart, the shared token of mail.email_in). The sender is checked against
 * the intake allowlist, the attachment is guarded and read with the free-layout reader, its tables are scored against the
 * imports.inbox rules, classified tables are staged in intake_stage for human review (never auto-accepted), and a table
 * that matched no rule but holds one column of names is kept as a paste preview. Every mail is recorded in the inbox log;
 * a rejected or quarantined attachment is quarantined with an automatic reply that explains the reason.
 */
@Injectable()
export class EmailIntakeService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService, private readonly storage: StorageService) {}

  getSettings(): Promise<EmailInboxSettingsDto> {
    return this.state(Prisma.sql`SELECT imports_email_inbox_state() AS r`);
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<EmailInboxSettingsDto> {
    const { reason, ...body } = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.state(Prisma.sql`SELECT admin_set_imports_email_inbox(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  private async state(sql: Prisma.Sql): Promise<EmailInboxSettingsDto> {
    return (await this.db.tx.$queryRaw<{ r: EmailInboxSettingsDto }[]>(sql))[0]!.r;
  }

  private async call<T>(sql: Prisma.Sql): Promise<T> {
    return (await this.db.tx.$queryRaw<{ r: T }[]>(sql))[0]!.r;
  }

  /** POST /import-intake/email-in (public, gateway token): receive one forwarded mail with its spreadsheet attachment. */
  async receive(rawFields: unknown, file: UploadedFile | undefined) {
    const b = parse(receiveFields, rawFields);
    const cfg = await this.call<{ enabled: boolean; mailbox_address: string; allowed_senders: string[]; max_attachment_mb: number; reply_on_reject: boolean; quarantine_on_reject: boolean }>(
      Prisma.sql`SELECT imports_email_inbox_cfg() AS r`,
    );
    const gate = await this.call<{ ok: boolean; reason: string }>(
      Prisma.sql`SELECT email_inbox_gate(${b.token}::text, ${b.from}::text, ${b.to}::text) AS r`,
    );
    const filename = file?.originalname ?? '';
    const sha = file ? sha256Hex(file.buffer) : createHash('sha256').update('').digest('hex');
    // A redelivery answers the existing log row instead of staging the same names again.
    if (b.message_id) {
      const found = await this.call<{ id: string; result: string; staged_count: number; batch: string | null } | null>(
        Prisma.sql`SELECT email_inbox_log_find(${b.message_id}::text) AS r`,
      );
      if (found) return { log_id: found.id, result: found.result, staged: found.staged_count, preview_names: 0, sheets: [], batch: found.batch, dedup: true };
    }
    const reject = async (reason: string, quarantine: boolean): Promise<{ log_id: string; result: string; staged: number; preview_names: number; sheets: string[]; batch: string | null; reason: string }> => {
      const result = quarantine && cfg.quarantine_on_reject ? 'quarantined' : 'rejected';
      let replyQueued = false;
      if (cfg.reply_on_reject) replyQueued = await this.reply(b.from, b.subject ?? '', filename, reason, b.message_id ?? sha);
      const id = await this.call<string>(Prisma.sql`SELECT email_inbox_log_write(${b.message_id ?? null}::text, ${b.from}::text, ${filename}::text,
        ${sha}::text, '{}'::text[], NULL::text, ${result}::text, 0::int, 0::int, ${reason}::text, '[]'::jsonb, NULL::text, ${replyQueued}::boolean) AS r`);
      return { log_id: id, result, staged: 0, preview_names: 0, sheets: [], batch: null, reason };
    };
    if (!gate.ok) return reject(gate.reason, false);
    if (!file) return reject('not_xlsx', true);
    if (!/\.xlsx$/i.test(filename)) return reject('not_xlsx', true);
    if (file.buffer.length > cfg.max_attachment_mb * 1024 * 1024) return reject('file_too_large', true);
    // File protection item 10: the mail attachment passes the one unified gate before any parsing —
    // magic bytes, the xlsx allowlist at the mailbox size limit, then ProtectedStorage.put (the ClamAV
    // scan point). A refused file is never parsed and never stored; the stored copy is the evidence
    // object of the intake, cleaned by the storage retention purge when it ages out unreferenced.
    let storedKey: string;
    try {
      const accepted = await new AttachmentIntakeGate(this.storage.store).accept({
        source: 'mail', filename, bytes: file.buffer,
        policy: { max_mb: cfg.max_attachment_mb, formats: ['xlsx'] },
      });
      storedKey = accepted.storage_key;
    } catch (e) {
      if (e instanceof AttachmentRejected) {
        const reason = e.reason === 'malware' ? 'malware'
          : e.reason === 'scan_unavailable' ? 'scan_unavailable'
          : e.reason === 'file_too_large' ? 'file_too_large'
          : e.reason === 'source_disabled' ? 'email_inbox_disabled' : 'not_xlsx';
        return reject(reason, true);
      }
      throw e;
    }
    void storedKey;
    const guard = guardXlsx(filename, file.buffer);
    if (!guard.ok) return reject(guard.reason ?? 'not_xlsx', true);
    const layout = readFreeLayout(filename, file.buffer);
    if (!layout.ok) return reject('unreadable', true);
    const rules = await this.call<InboxRules>(Prisma.sql`SELECT email_inbox_rules() AS r`);
    const sheets = layout.sheets.map((s) => s.name);
    const tables = layout.sheets.flatMap((s) => s.tables.map((t) => classifyTable(t, rules)));
    const batch = `email ${new Date().toISOString().slice(0, 16).replace('T', ' ')} ${filename}`;
    let staged = 0;
    let matched = 0;
    const stagedValues = new Set<string>();
    for (const t of tables) {
      if (t.reason !== 'ok' || !t.kind) continue;
      const res = await this.call<{ staged: number; already_known: number; already_waiting: number; skipped: number; batch: string }>(
        Prisma.sql`SELECT email_inbox_stage(${batch}::text, ${t.kind}::text, ${JSON.stringify(t.values.map((v) => ({ value: v, source: 'email' })))}::jsonb) AS r`,
      );
      staged += res.staged;
      matched += 1;
      for (const v of t.values) stagedValues.add(normalizeWord(v));
    }
    const previews = previewNames(tables, stagedValues);
    const previewCount = previews.reduce((n, p) => n + p.names.length, 0);
    const selected = (b.sheet && sheets.includes(b.sheet) ? b.sheet : null) ?? previews[0]?.sheet ?? sheets[0] ?? null;
    if (staged === 0 && previewCount === 0) return reject('no_usable_tables', true);
    const result = staged > 0 ? 'staged' : 'preview';
    const id = await this.call<string>(Prisma.sql`SELECT email_inbox_log_write(${b.message_id ?? null}::text, ${b.from}::text, ${filename}::text,
      ${sha}::text, ${sheets}::text[], ${selected}::text, ${result}::text, ${staged}::int, ${matched}::int, NULL::text,
      ${JSON.stringify(previews)}::jsonb, ${batch}::text, false::boolean) AS r`);
    if (staged > 0) {
      try {
        await this.call<number>(Prisma.sql`SELECT email_inbox_notify_reviewers(${filename}::text, ${staged}::int, ${batch}::text) AS r`);
      } catch {
        // A missed notice never fails the receive; the log row is the record.
      }
    }
    return { log_id: id, result, staged, preview_names: previewCount, sheets, batch, dedup: false };
  }

  /** The automatic reply to a rejected or quarantined mail. Best-effort: a failed reply never fails the receive. */
  private async reply(to: string, subject: string, filename: string, reason: string, dedup: string): Promise<boolean> {
    const why = REPLY_REASONS[reason] ?? reason;
    const body = `Your spreadsheet ${filename} could not be used as an inbox file: ${why}.\n\nSend a plain .xlsx workbook to the intake mailbox from an allowed sender, with one table per sheet whose header row names the kind of names it holds. If the file holds only a list of names, send one column of names.`;
    try {
      const id = await this.call<string | null>(
        Prisma.sql`SELECT email_inbox_reply(${to}::text, ${`Re: ${subject}`.slice(0, 200)}::text, ${body}::text, ${dedup}::text) AS r`,
      );
      return id !== null;
    } catch {
      return false;
    }
  }

  log(result: string | undefined, sender: string | undefined, limit: number | undefined): Promise<{ counts: Record<string, number>; items: EmailInboxLogItem[] }> {
    if (result !== undefined && !['staged', 'preview', 'quarantined', 'rejected'].includes(result)) {
      throw problems.validation([{ path: '/result', code: 'invalid', message: 'result is staged, preview, quarantined or rejected.' }]);
    }
    return this.call(Prisma.sql`SELECT email_inbox_log_json(${result ?? null}::text, ${sender ?? null}::text, ${limit ?? null}::int) AS r`);
  }

  preview(id: string): Promise<EmailInboxPreview> {
    return this.call(Prisma.sql`SELECT email_inbox_preview_one(${parse(uuidSchema, id)}::uuid) AS r`);
  }

  chooseSheet(id: string, raw: unknown): Promise<EmailInboxPreview> {
    const b = parse(z.object({ sheet: z.string().trim().min(1).max(200) }).strict(), raw);
    return this.call(Prisma.sql`SELECT email_inbox_preview_sheet(${parse(uuidSchema, id)}::uuid, ${b.sheet}::text) AS r`);
  }

  /** Stages the selected sheet's preview names into the review queue (the reviewer's own right; the queue decides). */
  async stagePreview(id: string, raw: unknown): Promise<unknown> {
    const b = parse(z.object({ kind: z.enum(['site', 'contractor', 'user']) }).strict(), raw);
    const p = await this.preview(parse(uuidSchema, id));
    const sheet = p.selected_sheet ?? p.sheets[0];
    const names = (p.extracted_names.find((x) => x.sheet === sheet)?.names ?? []).slice(0, 500);
    if (names.length === 0) throw problems.validation([{ path: '/sheet', code: 'invalid', message: 'The selected sheet holds no preview names.' }]);
    const batch = p.batch ?? `email ${p.filename}`;
    return this.call(Prisma.sql`SELECT intake_stage(${b.kind}::text, ${JSON.stringify(names.map((v) => ({ value: v, source: 'email' })))}::jsonb, ${batch}::text) AS r`);
  }
}
