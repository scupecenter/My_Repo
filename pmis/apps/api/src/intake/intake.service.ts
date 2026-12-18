import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { RateLimiter } from '../auth/rate-limiter';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { applyContext } from '../common/context';
import { SecurityLocksService } from '../security/security-locks.service';
import { columnToFieldDef, validateAnswers } from '../template-engine/template-engine';
import type { AuthContext } from '../auth/auth.types';
import { uuidSchema } from '../common/zod';
import { StepUpService } from '../auth/step-up.service';
import { AttachmentIntakeGate, AttachmentRejected } from '../documents/attachment-intake';
import { StorageService } from '../documents/storage.service';
import { readFreeLayout } from '../master-import/free-layout';
import { guardXlsx } from '../imports/xlsx-guard';
import { classifyTable, normalizeWord, previewNames, type InboxRules } from '../email-intake/email-intake-classify';

type Json = Record<string, unknown>;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');
// eslint-disable-next-line no-control-regex -- control characters are the point of this check
const PLAIN = /[<>\u0000-\u0008\u000b\u000c\u000e-\u001f]|&(#[0-9]+|#x[0-9a-f]+|[a-z]+);/i;

const formBody = z.object({
  name: z.string().trim().min(1).max(80),
  register_key: z.string().min(1).max(60),
  site_id: z.guid(),
  record_type: z.string().min(1).max(40).nullable().optional(),
  field_codes: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,40}$/)).min(1).max(20),
  fixed: z.record(z.string(), z.union([z.string().max(2000), z.number(), z.boolean()])).optional(),
  intro_en: z.string().trim().max(600).nullable().optional(),
  intro_ar: z.string().trim().max(600).nullable().optional(),
  thanks_en: z.string().trim().max(300).nullable().optional(),
  thanks_ar: z.string().trim().max(300).nullable().optional(),
  expires_at: z.iso.datetime({ offset: true }).nullable().optional(),
  max_per_hour: z.number().int().min(1).max(500).optional(),
  ask_contact: z.boolean().optional(),
}).strict();
const patchBody = formBody.omit({ register_key: true, site_id: true }).partial().extend({ is_active: z.boolean().optional() }).strict();

const submitBody = z.object({
  values: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,40}$/), z.union([z.string().max(4000), z.number(), z.boolean(), z.null()])),
  reporter_name: z.string().trim().max(120).optional(),
  reporter_contact: z.string().trim().max(160).optional(),
  website: z.string().max(200).optional(), // the honeypot: hidden on the page, a person leaves it empty
}).strict();

interface FieldDef { code: string; label_en: string; label_ar: string | null; type: string; required: boolean; options: string[] | null }
interface PeekRow { id: string; owner_id: string; register_key: string; site_id: string; record_type: string | null; fixed: Json; ask_contact: boolean; fields: FieldDef[]; [k: string]: unknown }

/** Migration 0730 (contract tag `intake`): the forms a manager makes. The database checks who may (the owner must hold the create right and be an entry holder). */
@Injectable()
export class IntakeFormsService {
  constructor(private readonly db: DbService, private readonly locks: SecurityLocksService) {}

  private static token(): { token: string; hash: string; hint: string } {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: sha256Hex(token), hint: token.slice(-4) };
  }

  private async guard<T>(name: string, fn: () => Promise<T>): Promise<T> {
    await this.db.tx.$executeRaw(Prisma.sql`SAVEPOINT ${Prisma.raw(name)}`);
    try {
      const r = await fn();
      await this.db.tx.$executeRaw(Prisma.sql`RELEASE SAVEPOINT ${Prisma.raw(name)}`);
      return r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw(Prisma.sql`ROLLBACK TO SAVEPOINT ${Prisma.raw(name)}`);
      throw p;
    }
  }

  async list(): Promise<Json> {
    const r = await this.db.tx.$queryRaw<{ j: Json }[]>(Prisma.sql`SELECT intake_forms_json() AS j`);
    return r[0]!.j;
  }

  private async one(id: string): Promise<Json> {
    const items = ((await this.list()).items as Json[]) ?? [];
    const f = items.find((x) => x.id === id);
    if (!f) throw new ProblemException(404, 'not_found', { detail: 'The form does not exist or is not visible to you.' });
    return f;
  }

  async create(rawBody: unknown): Promise<Json> {
    const b = parse(formBody, rawBody);
    this.plain(b);
    await this.locks.assertSharingAllowed();
    const t = IntakeFormsService.token();
    const id = await this.guard('intake_save', async () => {
      const r = await this.db.tx.$queryRaw<{ r: string }[]>(Prisma.sql`SELECT intake_form_save(NULL::uuid, NULL::int, ${JSON.stringify(b)}::jsonb, ${t.hash}::text, ${t.hint}::text)::text AS r`);
      return r[0]!.r;
    });
    return { ...(await this.one(id)), token: t.token };
  }

  async update(id: string, ifMatch: string | undefined, rawBody: unknown): Promise<Json> {
    const version = parseIfMatch(ifMatch);
    const b = parse(patchBody, rawBody);
    this.plain(b);
    if (b.is_active === true) await this.locks.assertSharingAllowed();
    await this.guard('intake_save', () => this.db.tx.$queryRaw(Prisma.sql`SELECT intake_form_save(${id}::uuid, ${version}::int, ${JSON.stringify(b)}::jsonb, NULL::text, NULL::text)`));
    return this.one(id);
  }

  /** A new link: the old one stops working at once. The token is in this answer only. */
  async replaceLink(id: string, ifMatch: string | undefined): Promise<Json> {
    const version = parseIfMatch(ifMatch);
    await this.locks.assertSharingAllowed();
    const t = IntakeFormsService.token();
    await this.guard('intake_save', () => this.db.tx.$queryRaw(Prisma.sql`SELECT intake_form_save(${id}::uuid, ${version}::int, '{}'::jsonb, ${t.hash}::text, ${t.hint}::text)`));
    return { ...(await this.one(id)), token: t.token };
  }

  async remove(id: string): Promise<void> {
    await this.guard('intake_del', () => this.db.tx.$queryRaw(Prisma.sql`SELECT intake_form_delete(${id}::uuid)`));
  }

  async submissions(id: string): Promise<Json> {
    const r = await this.guard('intake_subs', () => this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT intake_submissions_json(${id}::uuid) AS j`));
    return { items: r[0]!.j };
  }

  private plain(b: Json): void {
    const bad: { path: string; code: string; message: string }[] = [];
    for (const k of ['name', 'intro_en', 'intro_ar', 'thanks_en', 'thanks_ar']) {
      const v = b[k];
      if (typeof v === 'string' && PLAIN.test(v)) bad.push({ path: `/${k}`, code: 'markup_not_allowed', message: 'Write plain text: the characters < and > and HTML entities are not accepted.' });
    }
    if (bad.length) throw new ProblemException(422, 'validation_failed', { detail: 'Check the form.', errors: bad });
  }
}

/** The public side (no session). Every failure that could tell a stranger something answers the same 404. */
@Injectable()
export class PublicIntakeService {
  constructor(private readonly db: DbService, private readonly limiter: RateLimiter, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private static gone(): ProblemException {
    return new ProblemException(404, 'not_found', { detail: 'This form is not available. Ask the person who sent you the link.' });
  }

  private async peek(token: string): Promise<PeekRow | null> {
    if (!TOKEN_RE.test(token)) return null;
    const r = await this.db.client.$queryRaw<{ j: PeekRow | null }[]>(Prisma.sql`SELECT intake_form_peek(${sha256Hex(token)}::text) AS j`);
    return r[0]?.j ?? null;
  }

  private sender(ip: string | null, formId: string): string {
    return createHmac('sha256', this.config.logHmacKey).update(`intake:${formId}:${ip ?? 'unknown'}`).digest('hex');
  }

  /** What the page needs: the name, the texts and the asked fields. Never the site, the register, the owner or any record. */
  async form(token: string, ip: string | null): Promise<Json> {
    const wait = await this.limiter.hit(`intake:peek:${ip ?? 'unknown'}`, 60, 60_000);
    if (wait) throw problems.rateLimited(wait);
    const f = await this.peek(token);
    if (!f) throw PublicIntakeService.gone();
    return {
      name: f.name, intro_en: f.intro_en, intro_ar: f.intro_ar, ask_contact: f.ask_contact,
      fields: f.fields.map((x) => ({ code: x.code, label_en: x.label_en, label_ar: x.label_ar, type: x.type, required: x.required, options: x.options })),
    };
  }

  async submit(token: string, ip: string | null, ua: string | null, raw: unknown): Promise<Json> {
    const wait = await this.limiter.hit(`intake:submit:${ip ?? 'unknown'}`, 10, 3_600_000);
    if (wait) throw problems.rateLimited(wait);
    const b = parse(submitBody, raw);
    const f = await this.peek(token);
    if (!f) throw PublicIntakeService.gone();
    const thanks = { ok: true, thanks_en: f.thanks_en ?? null, thanks_ar: f.thanks_ar ?? null };
    if (b.website && b.website.trim() !== '') return thanks; // honeypot: a bot filled the hidden field; it is told it worked and nothing is written
    const data = this.clean(f, b.values);
    const sender = this.sender(ip, f.id);
    const sec = await this.db.client.$queryRaw<{ w: number }[]>(Prisma.sql`SELECT intake_quota_wait(${f.id}::uuid, ${sender}::text) AS w`);
    if (sec[0] && sec[0].w > 0) throw problems.rateLimited(sec[0].w);
    try {
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, { ip, userAgent: ua, requestId: null, via: 'api', userId: f.owner_id });
        await this.db.runIn(tx, async () => {
          const rid = await this.db.tx.$queryRaw<{ r: string }[]>(Prisma.sql`SELECT reg_save_record(${f.register_key}::text, NULL::uuid, NULL::int, ${f.site_id}::uuid, ${f.record_type}::text,
            ${JSON.stringify(data)}::jsonb, NULL::jsonb, NULL::uuid, false)::text AS r`);
          await this.db.tx.$executeRaw(Prisma.sql`SELECT intake_submission_log(${f.id}::uuid, ${rid[0]!.r}::uuid, ${sender}::text, ${b.reporter_name ?? null}::text, ${f.ask_contact ? b.reporter_contact ?? null : null}::text)`);
        });
      }, { maxWait: 10_000, timeout: 30_000 });
    } catch (e) {
      if (e instanceof ProblemException && e.getStatus() === 422) throw e;
      // the owner lost the right, the register changed, the site is gone: the sender learns nothing about why
      const p = mapDbError(e);
      if (p && p.getStatus() === 422) throw p;
      throw PublicIntakeService.gone();
    }
    return thanks;
  }

  /**
   * Only the asked fields count (a hidden or unknown key is dropped), each checked by its type through the one
   * template/form engine (10900); the form's own presets are laid over them. Coercions the public page relies on
   * (a number typed as text, yes/no words, list choice) and the plain-text rule stay exactly as before.
   */
  private clean(f: PeekRow, values: Record<string, string | number | boolean | null>): Json {
    const coerced: Record<string, unknown> = {};
    const plainErrors: { path: string; code: string; message: string }[] = [];
    for (const fd of f.fields) {
      const v = values[fd.code];
      if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) continue;
      if (fd.type === 'number') coerced[fd.code] = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
      else if (fd.type === 'yes_no') coerced[fd.code] = typeof v === 'boolean' ? v : v === 'yes' ? true : v === 'no' ? false : v;
      else {
        const text = String(v).trim();
        if (PLAIN.test(text)) plainErrors.push({ path: `/values/${fd.code}`, code: 'markup_not_allowed', message: 'Write plain text.' });
        coerced[fd.code] = text;
      }
    }
    const defs = f.fields.map((fd) => columnToFieldDef({
      code: fd.code, label_en: fd.label_en, label_ar: fd.label_ar ?? '',
      type: fd.type === 'yes_no' ? 'yesno' : fd.type === 'list' ? 'choice' : fd.type,
      required: fd.required, options: fd.options ?? [],
    }));
    const errors = validateAnswers(defs, coerced, { pathPrefix: '/values' })
      .filter((e) => e.code !== 'unknown_field')
      .map((e) => {
        const fd = f.fields.find((x) => e.path === `/values/${x.code}`);
        return fd?.type === 'list' && e.code === 'invalid'
          ? { path: e.path, code: 'not_in_list', message: 'Choose one of the options.' }
          : e;
      })
      .filter((e) => !plainErrors.some((p) => p.path === e.path));
    const all = [...plainErrors, ...errors];
    if (all.length) throw new ProblemException(422, 'validation_failed', { detail: 'Check the form.', errors: all });
    const out: Json = { ...coerced };
    const today = new Date().toISOString().slice(0, 10);
    for (const [k, v] of Object.entries(f.fixed ?? {})) out[k] = v === '@today' ? today : v;
    return out;
  }
}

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

const sha256BufferHex = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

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
  async receive(rawFields: unknown, file: { originalname: string; size: number; load: () => Promise<Buffer> } | undefined) {
    const b = parse(receiveFields, rawFields);
    const cfg = await this.call<{ enabled: boolean; mailbox_address: string; allowed_senders: string[]; max_attachment_mb: number; reply_on_reject: boolean; quarantine_on_reject: boolean }>(
      Prisma.sql`SELECT imports_email_inbox_cfg() AS r`,
    );
    const gate = await this.call<{ ok: boolean; reason: string }>(
      Prisma.sql`SELECT email_inbox_gate(${b.token}::text, ${b.from}::text, ${b.to}::text) AS r`,
    );
    const filename = file?.originalname ?? '';
    // The attachment bytes are read only after the gate below passes (Strix 2026-12-18):
    // until then the file is a temp file on disk, so an unauthenticated caller forces no
    // memory allocation. sha is filled in once the bytes are loaded.
    let sha = createHash('sha256').update('').digest('hex');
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
    if (file.size > cfg.max_attachment_mb * 1024 * 1024) return reject('file_too_large', true);
    const buffer = await file.load();
    sha = sha256BufferHex(buffer);
    // A redelivery answers the existing log row instead of staging the same names again.
    if (b.message_id) {
      const found = await this.call<{ id: string; result: string; staged_count: number; batch: string | null } | null>(
        Prisma.sql`SELECT email_inbox_log_find(${b.message_id}::text) AS r`,
      );
      if (found) return { log_id: found.id, result: found.result, staged: found.staged_count, preview_names: 0, sheets: [], batch: found.batch, dedup: true };
    }
    // File protection item 10: the mail attachment passes the one unified gate before any parsing —
    // magic bytes, the xlsx allowlist at the mailbox size limit, then ProtectedStorage.put (the ClamAV
    // scan point). A refused file is never parsed and never stored; the stored copy is the evidence
    // object of the intake, cleaned by the storage retention purge when it ages out unreferenced.
    let storedKey: string;
    try {
      const accepted = await new AttachmentIntakeGate(this.storage.store).accept({
        source: 'mail', filename, bytes: buffer,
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
    const guard = guardXlsx(filename, buffer);
    if (!guard.ok) return reject(guard.reason ?? 'not_xlsx', true);
    const layout = readFreeLayout(filename, buffer);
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
