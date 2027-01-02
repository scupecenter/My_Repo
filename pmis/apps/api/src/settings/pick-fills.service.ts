import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { problems } from '../common/problem';

const code = z.string().trim().min(1).max(60);
const row = z.object({ register_key: code, link_field: code, field: code, source_field: code, enabled: z.boolean() }).strict();
const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), rows: z.array(row).max(100) }).strict();
const KEY = /^[a-z][a-z0-9_]{0,40}$/;

interface CfgJson {
  rows: unknown[];
  version: number;
  updated_at: string | null;
  updated_by: string | null;
  registers: { register_key: string; fields: { code: string; label_en: string; label_ar: string | null }[]; links: { field: string; target_register: string }[] }[];
}

/**
 * Migration 8013 (C3-03): Fill on pick (setting pick.fills, OFF until rows exist). Reads of the setting need the Settings screen (admin.settings view); the write goes through
 * admin_save_pick_fills (System Admin or admin.settings edit, reason, If-Match, validated, audited). The reader returns only the configured source fields of the picked record.
 */
@Injectable()
export class PickFillsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async dto(j: CfgJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { rows: j.rows, registers: j.registers, version: j.version, updated_at: j.updated_at, updated_by };
  }

  /** GET /settings/pick-fills */
  async get(auth: AuthContext) {
    await this.access.requireModuleView(auth, 'admin.settings');
    const r = await this.db.tx.$queryRaw<{ j: CfgJson }[]>`SELECT pick_fills_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/pick-fills */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: CfgJson }[]>(Prisma.sql`
      SELECT admin_save_pick_fills(${JSON.stringify({ rows: b.rows })}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }

  /** GET /registers/{key}/pick-fill/{field}?entity_id=: the configured values of the picked record, for the empty fields of the form, and the derived values (F11) the link will show after save. */
  async values(_auth: AuthContext, key: string, field: string, q: Record<string, unknown>): Promise<{ values: Record<string, unknown>; preview: Record<string, unknown> }> {
    if (!KEY.test(key)) throw problems.validation([{ path: '/key', code: 'invalid', message: 'A register key.' }]);
    if (!KEY.test(field)) throw problems.validation([{ path: '/field', code: 'invalid', message: 'A field code.' }]);
    const id = typeof q.entity_id === 'string' ? q.entity_id : '';
    if (!z.string().uuid().safeParse(id).success) throw problems.validation([{ path: '/entity_id', code: 'invalid', message: 'entity_id is a uuid.' }]);
    await this.access.requireRegions(key, 'view');
    const links = await this.db.tx.$queryRaw<{ r: { field: string; target_register: string }[] }[]>(Prisma.sql`SELECT register_links_of(${key}::text) AS r`);
    const link = (links[0]?.r ?? []).find((l) => l.field === field);
    if (!link) throw problems.notFound('link');
    if (link.target_register) await this.access.requireRegions(link.target_register, 'view');
    const r = await this.db.tx.$queryRaw<{ v: Record<string, unknown> }[]>(Prisma.sql`SELECT pick_fill_values(${key}::text, ${field}::text, ${id}::uuid) AS v`);
    const d = await this.db.tx.$queryRaw<{ v: Record<string, unknown> }[]>(Prisma.sql`SELECT pick_derive_preview(${key}::text, ${field}::text, ${id}::uuid) AS v`);
    return { values: r[0]?.v ?? {}, preview: d[0]?.v ?? {} };
  }
}
