import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';
import { sniff } from '../documents/sniff';
import { StorageService, newObjectKey } from '../documents/storage.service';
import { RegistersService } from '../registers/registers.service';
import { dkimAligned, parseSenderAddress } from './sender-address';

const MAX_FILES = 10;
const MAX_EACH_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
const EMAIL_RE = /^[^\s<>@]+@[^\s<>@]+$/;

/**
 * Strips HTML tags in linear time. The /<[^>]*>/g form is quadratic on runs of '<' with no '>' (CodeQL ReDoS):
 * each '<' rescans the rest of the string. A '<' with no closing '>' stays in the text, exactly as the regex leaves it.
 */
function stripTags(html: string): string {
  let out = '';
  let i = 0;
  for (;;) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      out += html.slice(i);
      break;
    }
    out += html.slice(i, lt);
    const gt = html.indexOf('>', lt + 1);
    if (gt === -1) {
      out += html.slice(lt);
      break;
    }
    out += ' ';
    i = gt + 1;
  }
  return out;
}

/** Only the SHA-256 of the token is stored (the token is random, 192 bits, so a bare hash is enough); the token itself is shown once. */
/** Public receive limits (per minute): one source address, and one inbound address. */
const RECEIVE_WINDOW_MS = 60_000;
const RECEIVE_LIMIT_PER_IP = 120;
const RECEIVE_LIMIT_PER_ADDRESS = 600;
function tokenHash(token: string): string { return createHash('sha256').update(token, 'utf8').digest('hex'); }

const saveSchema = z.object({
  id: z.string().uuid().optional(),
  register_key: z.string().trim().min(1).max(60),
  local_part: z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
  title_column: z.string().trim().min(1).max(80),
  body_column: z.string().trim().min(1).max(80),
  site_id: z.string().uuid().nullable().optional(),
  allowed_senders: z.array(z.string().trim().toLowerCase().max(254)).max(50).optional(),
  enabled: z.boolean().optional(),
  rotate: z.boolean().optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

const deleteSchema = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();

const attachmentSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  content_type: z.string().trim().min(1).max(127).optional(),
  content_base64: z.string().min(1).max(MAX_EACH_BYTES * 2),
}).strict();

const receiveSchema = z.object({
  message_id: z.string().trim().min(1).max(500).optional(),
  from: z.string().trim().toLowerCase().max(254),
  subject: z.string().max(500).optional(),
  text: z.string().max(20000).optional(),
  html: z.string().max(100000).optional(),
  attachments: z.array(attachmentSchema).max(MAX_FILES).optional(),
  /** The sender-authentication results the relay saw (pass, fail, neutral, none ...), and the domain that signed the mail (the d= of the DKIM signature). */
  spf: z.string().trim().toLowerCase().max(20).optional(),
  dkim: z.string().trim().toLowerCase().max(20).optional(),
  dkim_domain: z.string().trim().toLowerCase().max(253).optional(),
}).strict();

interface AddressRow {
  id: string; register_key: string; local_part: string; title_column: string; body_column: string;
  site_id: string | null; allowed_senders: string[]; enabled: boolean; owner_id: string;
}

/** Email-in (FT-15, contract 0.15.4267, migration 4267): a per-register inbound address turns a forwarded mail into a register record. */
@Injectable()
export class MailInboundService {
  private readonly log = new Logger('MailInbound');

  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly registers: RegistersService,
    private readonly storage: StorageService,
    private readonly limiter: RateLimiter,
  ) {}

  /** GET /settings/integrations/mail-inbound (System Admin). The token is never returned. */
  async list(auth: AuthContext) {
    await this.access.requireAdmin('admin.settings', 'view');
    void auth;
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT mail_inbound_addresses_json() AS j`);
    return r[0]!.j as { items: unknown[] };
  }

  /** POST /settings/integrations/mail-inbound and PUT .../:id. A fresh token is returned only when one is created or rotated. */
  async save(auth: AuthContext, id: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    void auth;
    const b = parse(saveSchema, raw);
    if (id && b.id && b.id !== id) throw problems.validation([{ path: '/id', code: 'invalid', message: 'The id in the body must match the URL.' }]);
    if (b.allowed_senders) for (const s of b.allowed_senders) if (!EMAIL_RE.test(s)) throw problems.validation([{ path: '/allowed_senders', code: 'invalid', message: 'A valid email address.' }]);
    const creating = !id && !b.id;
    const token = creating || b.rotate ? randomBytes(24).toString('base64url') : null;
    const aid = id ?? b.id;
    // D4 (the #838 inbound-email decision): only the SHA-256 of the token is stored, never the token itself.
    const hash = token ? createHash('sha256').update(token, 'utf8').digest('hex') : null;
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT mail_inbound_address_save(${JSON.stringify({
      // A create omits the id (the database generates it); sending a fresh id would read as an edit of a missing row.
      ...(!creating ? { id: aid } : {}),
      register_key: b.register_key, local_part: b.local_part, title_column: b.title_column, body_column: b.body_column,
      ...(b.site_id !== undefined ? { site_id: b.site_id } : {}),
      ...(b.allowed_senders !== undefined ? { allowed_senders: b.allowed_senders } : {}),
      ...(hash ? { token_hash: hash } : {}),
      ...(b.enabled !== undefined ? { enabled: b.enabled } : {}),
      reason: b.reason,
    })}::jsonb) AS j`);
    const row = r[0]!.j;
    return token ? { ...row, token } : row;
  }

  /** POST /settings/integrations/mail-inbound/:id/delete (System Admin, audited). */
  async remove(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    void auth;
    const b = parse(deleteSchema, raw);
    const u = parse(uuidSchema, id);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT mail_inbound_address_delete(${u}::uuid, ${b.reason}::text) AS j`);
    return r[0]!.j as { items: unknown[] };
  }

  /** GET /settings/integrations/mail-inbound/:id/messages (System Admin). */
  async messages(auth: AuthContext, id: string) {
    await this.access.requireAdmin('admin.settings', 'view');
    void auth;
    const u = parse(uuidSchema, id);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT mail_inbound_messages_json(${u}::uuid, 50::int) AS j`);
    return r[0]!.j as { items: unknown[] };
  }

  // ------------------------------------------------------------------ the receive endpoint
  /**
   * POST /mail/inbound/:localPart (public: the per-address token is the credential). Never throws a stack: a rejected mail is
   * recorded as rejected/failed and answered, so the relay does not retry a mail that will never be accepted.
   */
  async receive(localPart: string, token: string | undefined, raw: unknown, ip: string | null = null): Promise<{ status: string; message_id: string; record_id: string | null; attachments: number }> {
    // The path is public and reaches the database, so the limits come first: per source address, then per inbound address (before any lookup).
    const ipWait = await this.limiter.hit(`mailin:ip:${ip ?? 'unknown'}`, RECEIVE_LIMIT_PER_IP, RECEIVE_WINDOW_MS);
    if (ipWait) throw problems.rateLimited(ipWait);
    const addrWait = await this.limiter.hit(`mailin:addr:${localPart.toLowerCase().slice(0, 64)}`, RECEIVE_LIMIT_PER_ADDRESS, RECEIVE_WINDOW_MS);
    if (addrWait) throw problems.rateLimited(addrWait);
    const addr = await this.lookup(localPart, token);
    if (!addr || !addr.enabled) throw new ProblemException(401, 'unauthorized', { detail: 'Unknown address or token.' });
    const b = parse(receiveSchema, raw);
    if (!EMAIL_RE.test(b.from)) throw problems.validation([{ path: '/from', code: 'invalid', message: 'A valid sender address.' }]);
    const messageId = b.message_id ?? `generated-${randomBytes(12).toString('hex')}`;
    // The claim commits immediately, so a retried Message-ID is a duplicate even when the first attempt failed.
    const claimed = await this.inDoor((tx) => tx.$queryRaw<{ j: { id: string; duplicate: boolean; status: string } }[]>(
      Prisma.sql`SELECT mail_inbound_claim(${addr.id}::uuid, ${messageId}::text, ${b.from}::text, ${b.subject ?? ''}::text) AS j`));
    const claim = claimed[0]!.j;
    if (claim.duplicate) return { status: 'duplicate', message_id: messageId, record_id: null, attachments: 0 };
    const mid = claim.id;
    try {
      // The endpoint is public, so there is no request transaction — and the register write path uses savepoints.
      // The processing runs in its own transaction, in the address owner's context (the record is created as the owner),
      // the same shape as the public password-reset flow. The failure mark stays outside it, so a failed mail keeps its row.
      return await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, { userId: addr.owner_id, via: 'api', ip: null, userAgent: null, requestId: null });
        return this.db.runIn(tx, async () => {
          // The record is made as the address owner: the owner must still be an active person now, not only when the address was made.
          if (!(await this.ownerActive(addr.owner_id))) {
            await this.mark(tx, addr.owner_id, mid, 'rejected', null, 'The owner of this address is not an active user.');
            return { status: 'rejected', message_id: messageId, record_id: null, attachments: 0 };
          }
          // SEC-PL-3443: the From of a mail is only a claim. SPF and DKIM must pass, and the DKIM signer (d=) must be the sender's own domain (or its parent / subdomain); anything else is rejected (fails closed).
          if (!(b.spf === 'pass' && b.dkim === 'pass' && dkimAligned(parseSenderAddress(b.from)?.domain, b.dkim_domain))) {
            await this.mark(tx, addr.owner_id, mid, 'rejected', null, 'Sender authentication (SPF and DKIM aligned with the sender domain) did not pass.');
            return { status: 'rejected', message_id: messageId, record_id: null, attachments: 0 };
          }
          if (!(await this.senderAllowed(addr, b.from))) {
            await this.mark(tx, addr.owner_id, mid, 'rejected', null, `Sender ${b.from} is not allowed for this address.`);
            return { status: 'rejected', message_id: messageId, record_id: null, attachments: 0 };
          }
          const files = await this.storeAttachments(tx, addr.owner_id, mid, b.attachments ?? []);
          const recordId = await this.createRecord(addr, b);
          await this.mark(tx, addr.owner_id, mid, 'created', recordId, null);
          return { status: 'created', message_id: messageId, record_id: recordId, attachments: files };
        });
      }, { maxWait: 10_000, timeout: 30_000 });
    } catch (e) {
      const msg = (e instanceof Error ? e.message.split('\n')[0] : undefined) ?? 'failed';
      await this.mark(undefined, undefined, mid, 'failed', null, msg.slice(0, 500)).catch((err: unknown) => { this.log.warn('[p1] mail-inbound.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      if (e instanceof ProblemException) throw e;
      this.log.warn(`mail-inbound ${localPart}: ${msg}`);
      throw new ProblemException(422, 'mail_inbound_failed', { detail: msg.slice(0, 300) });
    }
  }

  /** The database compares the token hash and answers only on a match: the hash never reaches the API process. */
  private async lookup(localPart: string, token: string | undefined): Promise<AddressRow | null> {
    if (!token) return null;
    const r = await this.db.tx.$queryRaw<{ j: AddressRow | null }[]>(
      Prisma.sql`SELECT mail_inbound_lookup(${localPart}::text, ${tokenHash(token)}::text) AS j`);
    return r[0]?.j ?? null;
  }

  private async ownerActive(ownerId: string): Promise<boolean> {
    const r = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT EXISTS (SELECT 1 FROM public.users WHERE id = ${ownerId}::uuid AND status = 'active' AND deleted_at IS NULL) AS ok`);
    return r[0]?.ok === true;
  }

  /** An allow-list, when set, is the whole rule; without one, only the address of an active user of the system may file records. */
  private async senderAllowed(addr: AddressRow, from: string): Promise<boolean> {
    if (addr.allowed_senders.length > 0) return addr.allowed_senders.map((s) => s.toLowerCase()).includes(from.toLowerCase());
    const r = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT EXISTS (SELECT 1 FROM public.users WHERE lower(email) = ${from.toLowerCase()}::text AND status = 'active' AND deleted_at IS NULL) AS ok`);
    return r[0]?.ok === true;
  }

  /** Sniff + virus scan + encrypted store, the same pipeline as an upload (storage `put` scans). Runs before the record is created, so a refused file leaves no orphan record. */
  private async storeAttachments(tx: Prisma.TransactionClient, ownerId: string, messageId: string, files: { filename: string; content_type?: string; content_base64: string }[]): Promise<number> {
    let total = 0;
    for (const f of files) {
      const buf = Buffer.from(f.content_base64, 'base64');
      if (buf.length === 0 || buf.length > MAX_EACH_BYTES) throw problems.validation([{ path: '/attachments', code: 'invalid', message: `Attachment ${f.filename} is empty or larger than 10 MB.` }]);
      total += buf.length;
      if (total > MAX_TOTAL_BYTES) throw problems.validation([{ path: '/attachments', code: 'invalid', message: 'Attachments total more than 25 MB.' }]);
      const sn = sniff(buf, f.filename);
      if (!sn.ok) throw new ProblemException(422, 'file_rejected', { detail: sn.detail, extra: { reason: sn.reason }, errors: [{ path: '/attachments', code: sn.reason, message: sn.detail }] });
      const sha256 = createHash('sha256').update(buf).digest('hex');
      const key = newObjectKey('docs');
      await this.storage.store.put(key, buf);
      // $executeRaw: the function returns a value the caller discards, and a bare SELECT would make Prisma deserialize the result column.
      await this.inDoor((t) => t.$executeRaw(Prisma.sql`SELECT mail_inbound_attachment_add(${messageId}::uuid, ${f.filename}::text, ${sn.mime}::text, ${buf.length}::bigint, ${sha256}::text, ${key}::text)`), tx, ownerId);
    }
    return files.length;
  }

  /**
   * The record is created as the address owner, through reg_save_record — the same database write registers.create calls — so every grant,
   * rule and audit of the register applies. The read-back that registers.create adds is skipped: a public endpoint has no session to build
   * a full auth for, and the mail flow only needs the created record id (the payment guard only fires for Paid invoices, which a mail
   * carrying only a title and a body can never create).
   */
  private async createRecord(addr: AddressRow, b: z.infer<typeof receiveSchema>): Promise<string> {
    const body = (b.text ?? '').trim() || (b.html ? stripTags(b.html).replace(/\s+/g, ' ').trim() : '');
    const auth = { user: { id: addr.owner_id } } as unknown as AuthContext;
    const data = { [addr.title_column]: (b.subject ?? '(no subject)').slice(0, 500), [addr.body_column]: body.slice(0, 20000) };
    const id = await this.registers.call<string>(auth, Prisma.sql`SELECT reg_save_record(${addr.register_key}::text, NULL::uuid, NULL::int,
      ${addr.site_id ?? null}::uuid, NULL::text, ${JSON.stringify(data)}::jsonb, NULL::jsonb, NULL::uuid, false)::text AS r`);
    if (typeof id !== 'string') throw new Error('The register did not return the created record.');
    return id;
  }

  private async mark(tx: Prisma.TransactionClient | undefined, ownerId: string | undefined, id: string, status: 'created' | 'failed' | 'rejected' | 'duplicate', recordId: string | null, error: string | null): Promise<void> {
    // $executeRaw, not $queryRaw: mail_inbound_mark RETURNS void, and Prisma cannot deserialize a void column.
    await this.inDoor((t) => t.$executeRaw(Prisma.sql`SELECT mail_inbound_mark(${id}::uuid, ${status}::text, ${recordId}::uuid, ${error}::text)`), tx, ownerId);
  }

  /**
   * The claim, mark and attachment doors open only inside the signed mail_inbound job context (migration 4267, review audit batch 6): the public receive flow
   * has no signed-in caller, and the token has been checked before any of them runs. With an open transaction (the processing one, in the owner's context)
   * the job context is applied for the one call and the owner's context is put back after it; without one, a short transaction of its own commits at once.
   */
  private async inDoor<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>, outer?: Prisma.TransactionClient, ownerId?: string): Promise<T> {
    if (!outer) {
      return this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('mail_inbound'));
        return fn(tx);
      });
    }
    await applyContext(outer, jobContext('mail_inbound'));
    try {
      return await fn(outer);
    } finally {
      await applyContext(outer, { userId: ownerId, via: 'api', ip: null, userAgent: null, requestId: null });
    }
  }
}
