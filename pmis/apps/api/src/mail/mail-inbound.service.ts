import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { decryptSecret, encryptSecret, parseEncKey } from '../auth/totp';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { sniff } from '../documents/sniff';
import { StorageService, newObjectKey } from '../documents/storage.service';
import { RegistersService } from '../registers/registers.service';

const MAX_FILES = 10;
const MAX_EACH_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
const EMAIL_RE = /^[^\s<>@]+@[^\s<>@]+$/;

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
}).strict();

interface AddressRow {
  id: string; register_key: string; local_part: string; title_column: string; body_column: string;
  site_id: string | null; allowed_senders: string[]; secret_enc: string; enabled: boolean; owner_id: string;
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
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private key(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw problems.badRequest('The encryption key is not configured.');
    return k;
  }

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
    const aid = (id ?? b.id ?? randomUUID()) as string;
    const enc = token ? encryptSecret(this.key(), aid, Buffer.from(token, 'utf8')) : null;
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT mail_inbound_address_save(${JSON.stringify({
      id: aid, register_key: b.register_key, local_part: b.local_part, title_column: b.title_column, body_column: b.body_column,
      ...(b.site_id !== undefined ? { site_id: b.site_id } : {}),
      ...(b.allowed_senders !== undefined ? { allowed_senders: b.allowed_senders } : {}),
      ...(enc ? { secret_enc: enc } : {}),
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
  async receive(localPart: string, token: string | undefined, raw: unknown): Promise<{ status: string; message_id: string; record_id: string | null; attachments: number }> {
    const addr = await this.lookup(localPart);
    if (!addr || !addr.enabled || !this.tokenMatches(addr, token)) throw new ProblemException(401, 'unauthorized', { detail: 'Unknown address or token.' });
    const b = parse(receiveSchema, raw);
    if (!EMAIL_RE.test(b.from)) throw problems.validation([{ path: '/from', code: 'invalid', message: 'A valid sender address.' }]);
    const messageId = b.message_id ?? `generated-${randomBytes(12).toString('hex')}`;
    const claimed = await this.db.tx.$queryRaw<{ j: { id: string; duplicate: boolean; status: string } }[]>(
      Prisma.sql`SELECT mail_inbound_claim(${addr.id}::uuid, ${messageId}::text, ${b.from}::text, ${b.subject ?? ''}::text) AS j`);
    const claim = claimed[0]!.j;
    if (claim.duplicate) return { status: 'duplicate', message_id: messageId, record_id: null, attachments: 0 };
    const mid = claim.id;
    try {
      if (!(await this.senderAllowed(addr, b.from))) {
        await this.mark(mid, 'rejected', null, `Sender ${b.from} is not allowed for this address.`);
        return { status: 'rejected', message_id: messageId, record_id: null, attachments: 0 };
      }
      const files = await this.storeAttachments(mid, b.attachments ?? []);
      const recordId = await this.createRecord(addr, b);
      await this.mark(mid, 'created', recordId, null);
      return { status: 'created', message_id: messageId, record_id: recordId, attachments: files };
    } catch (e) {
      const msg = (e instanceof Error ? e.message.split('\n')[0] : undefined) ?? 'failed';
      await this.mark(mid, 'failed', null, msg.slice(0, 500)).catch(() => undefined);
      if (e instanceof ProblemException) throw e;
      this.log.warn(`mail-inbound ${localPart}: ${msg}`);
      throw new ProblemException(422, 'mail_inbound_failed', { detail: msg.slice(0, 300) });
    }
  }

  private async lookup(localPart: string): Promise<AddressRow | null> {
    const r = await this.db.tx.$queryRaw<{ j: AddressRow | null }[]>(Prisma.sql`SELECT mail_inbound_lookup(${localPart}::text) AS j`);
    return r[0]?.j ?? null;
  }

  private tokenMatches(addr: AddressRow, token: string | undefined): boolean {
    if (!token) return false;
    try {
      const expect = decryptSecret(this.key(), addr.id, addr.secret_enc);
      const got = Buffer.from(token, 'utf8');
      return expect.length === got.length && timingSafeEqual(expect, got);
    } catch {
      return false;
    }
  }

  /** An allow-list, when set, is the whole rule; without one, only the address of an active user of the system may file records. */
  private async senderAllowed(addr: AddressRow, from: string): Promise<boolean> {
    if (addr.allowed_senders.length > 0) return addr.allowed_senders.map((s) => s.toLowerCase()).includes(from.toLowerCase());
    const r = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT EXISTS (SELECT 1 FROM public.users WHERE lower(email) = ${from.toLowerCase()}::text AND status = 'active' AND deleted_at IS NULL) AS ok`);
    return r[0]?.ok === true;
  }

  /** Sniff + virus scan + encrypted store, the same pipeline as an upload (storage `put` scans). Runs before the record is created, so a refused file leaves no orphan record. */
  private async storeAttachments(messageId: string, files: { filename: string; content_type?: string; content_base64: string }[]): Promise<number> {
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
      await this.db.tx.$queryRaw(Prisma.sql`SELECT mail_inbound_attachment_add(${messageId}::uuid, ${f.filename}::text, ${sn.mime}::text, ${buf.length}::bigint, ${sha256}::text, ${key}::text)`);
    }
    return files.length;
  }

  /** The record is created as the address owner, through the normal register write path, so every grant, rule and audit of the register applies. */
  private async createRecord(addr: AddressRow, b: z.infer<typeof receiveSchema>): Promise<string> {
    const body = (b.text ?? '').trim() || (b.html ? b.html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : '');
    const auth = { user: { id: addr.owner_id } } as unknown as AuthContext;
    const made = await this.registers.create(auth, addr.register_key, {
      site_id: addr.site_id ?? undefined,
      data: { [addr.title_column]: (b.subject ?? '(no subject)').slice(0, 500), [addr.body_column]: body.slice(0, 20000) },
    });
    const id = (made as { id?: unknown }).id;
    if (typeof id !== 'string') throw new Error('The register did not return the created record.');
    return id;
  }

  private async mark(id: string, status: 'created' | 'failed' | 'rejected' | 'duplicate', recordId: string | null, error: string | null): Promise<void> {
    await this.db.tx.$queryRaw(Prisma.sql`SELECT mail_inbound_mark(${id}::uuid, ${status}::text, ${recordId}::uuid, ${error}::text)`);
  }
}
