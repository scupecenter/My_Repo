import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

export const SCREENSHOT_MAX_BYTES = 600_000; // base64 grows by a third: stays under the 900 KB the database accepts

const CATEGORIES = ['bug', 'data_error', 'access', 'slow', 'suggestion'] as const;
const contextSchema = z.object({
  page_url: z.string().max(500).optional(), register_key: z.string().max(60).optional(), record_id: z.string().max(60).optional(),
  role: z.string().max(80).optional(), browser: z.string().max(300).optional(), client_error_id: z.string().max(80).optional(),
}).strict();
const submitSchema = z.object({ category: z.enum(CATEGORIES), text: z.string().trim().min(3).max(5000), context: z.string().max(4000).optional() }).strict();
const moduleSchema = z.object({ reason: z.string().trim().min(3).max(1000), enabled: z.boolean(), group_id: z.string().uuid().nullable().optional() }).strict();
const setSchema = z.object({ status: z.enum(['open', 'in_progress', 'done', 'rejected']).optional(), reply: z.string().max(5000).optional() }).strict();
const listSchema = z.object({ scope: z.enum(['mine', 'inbox']).default('mine'), status: z.enum(['open', 'in_progress', 'done', 'rejected']).optional() }).strict();
const idSchema = z.string().uuid();

interface ModuleJson { enabled: boolean; group_id: string | null; group_name: string | null; updated_at: string | null; updated_by: string | null; version: number; can_edit: boolean; is_admin: boolean }

/** The image type by its first bytes (the name and the declared type are never trusted). */
export function sniffImage(b: Buffer): 'jpeg' | 'png' | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  return null;
}

/**
 * Support tickets (migration 3400, contract 0.15.3400): in-system problem reports. Every signed-in user submits and reads only their own tickets;
 * the inbox, the status and the reply are for administrators. All rules live in the guarded database functions (support_ticket_*).
 */
@Injectable()
export class SupportTicketsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(j: ModuleJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { enabled: j.enabled, group_id: j.group_id, group_name: j.group_name, updated_at: j.updated_at, updated_by, version: j.version, can_edit: j.can_edit, is_admin: j.is_admin };
  }

  /** GET /settings/support-tickets-module */
  async getModule() {
    const r = await this.db.tx.$queryRaw<{ j: ModuleJson }[]>(Prisma.sql`SELECT support_tickets_module_json() AS j`);
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/support-tickets-module */
  async putModule(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(moduleSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: ModuleJson }[]>(
      Prisma.sql`SELECT admin_set_support_tickets_module(${b.enabled}::boolean, ${b.group_id ?? null}::uuid, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  /** POST /support-tickets (multipart: category, text, context as JSON text, optional file = the screenshot). */
  async submit(raw: unknown, file: { buffer: Buffer; originalname: string } | undefined) {
    const b = parse(submitSchema, raw);
    let ctx: z.infer<typeof contextSchema> = {};
    if (b.context) {
      let j: unknown;
      try { j = JSON.parse(b.context); } catch { throw problems.validation([{ path: '/context', code: 'invalid', message: 'The context must be JSON.' }]); }
      ctx = parse(contextSchema, j);
    }
    let shot: string | null = null;
    if (file) {
      if (file.buffer.length > SCREENSHOT_MAX_BYTES) throw problems.validation([{ path: '/file', code: 'too_large', message: 'The screenshot is too large (at most 600 KB).' }]);
      const kind = sniffImage(file.buffer);
      if (!kind) throw problems.validation([{ path: '/file', code: 'invalid', message: 'The screenshot must be a JPEG or PNG image.' }]);
      shot = `data:image/${kind};base64,${file.buffer.toString('base64')}`;
    }
    const r = await this.db.tx.$queryRaw<{ j: { id: string; thread_id: string } }[]>(
      Prisma.sql`SELECT support_ticket_submit(${b.category}::text, ${b.text}::text, ${JSON.stringify(ctx)}::jsonb, ${shot}::text) AS j`);
    return r[0]!.j;
  }

  /** GET /support-tickets?scope=mine|inbox&status= */
  async list(q: Record<string, unknown>) {
    const p = parse(listSchema, q);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT support_tickets_list(${p.scope}::text, ${p.status ?? null}::text, 200::int) AS j`);
    return r[0]!.j;
  }

  /** GET /support-tickets/:id */
  async get(id: string) {
    if (!idSchema.safeParse(id).success) throw problems.notFound();
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT support_ticket_get(${id}::uuid) AS j`);
    return r[0]!.j;
  }

  /** PUT /support-tickets/:id (administrators): the status and/or the reply. */
  async set(id: string, ifMatch: string | undefined, raw: unknown) {
    if (!idSchema.safeParse(id).success) throw problems.notFound();
    const version = parseIfMatch(ifMatch);
    const b = parse(setSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT support_ticket_set(${id}::uuid, ${b.status ?? null}::text, ${b.reply ?? null}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }
}
