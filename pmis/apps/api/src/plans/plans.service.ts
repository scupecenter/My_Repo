import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { sniff } from '../documents/sniff';
import { StorageService, newObjectKey } from '../documents/storage.service';

const MAX_PLAN_BYTES = 50 * 1024 * 1024;
const PLAN_FORMATS: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

/** PM-1 (contract 0.15.9596): plan sheets, pins on snags and simple markups. The DB functions gate the ui.features plan_markup switch. */
@Injectable()
export class PlansService {
  constructor(private readonly db: DbService, private readonly storage: StorageService) {}

  private async call<T>(auth: AuthContext, sql: Prisma.Sql): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT plans_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT plans_call`;
      return rows[0]?.r as T;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT plans_call`;
      if (p.code === 'step_up_required') {
        throw new ProblemException(401, 'step_up_required', { detail: 'Confirm your password to continue.', step_up_method: auth.session.authMethod === 'local' ? 'password' : 'm365' });
      }
      throw p;
    }
  }

  private static split(raw: unknown): { reason: string; rest: Record<string, unknown> } {
    const body = (raw ?? {}) as Record<string, unknown>;
    const { reason, ...rest } = body;
    return { reason: typeof reason === 'string' ? reason : '', rest };
  }

  list(auth: AuthContext, siteId: string): Promise<unknown> {
    if (!uuidSchema.safeParse(siteId).success) throw problems.notFound();
    return this.call(auth, Prisma.sql`SELECT pm_plans_list(${siteId}::uuid) AS r`);
  }

  get(auth: AuthContext, sheetId: string): Promise<unknown> {
    if (!uuidSchema.safeParse(sheetId).success) throw problems.notFound();
    return this.call(auth, Prisma.sql`SELECT pm_plan_get(${sheetId}::uuid) AS r`);
  }

  async create(auth: AuthContext, siteId: string, file: { buffer: Buffer; originalname: string } | undefined, body: Record<string, unknown> | undefined): Promise<unknown> {
    if (!uuidSchema.safeParse(siteId).success) throw problems.notFound();
    if (!file) throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/file', code: 'required', message: 'The plan file.' }] });
    if (file.buffer.length > MAX_PLAN_BYTES) {
      throw new ProblemException(413, 'file_too_large', { detail: 'A plan file may be 50 MB at most.', extra: { max_size_mb: 50 } });
    }
    const sn = sniff(file.buffer, file.originalname);
    if (!sn.ok) throw new ProblemException(422, 'file_rejected', { detail: 'The file could not be read.', extra: { reason: sn.ok === false ? 'unreadable' : 'unreadable' } });
    const ext = sn.ext === 'jpeg' ? 'jpg' : sn.ext;
    if (!PLAN_FORMATS[ext]) {
      throw new ProblemException(422, 'file_rejected', { detail: 'Plans are PDF or PNG, JPEG or WebP images.', errors: [{ path: '/file', code: 'format_not_allowed', message: 'PDF, PNG, JPEG or WebP.' }] });
    }
    const title = typeof body?.title === 'string' ? body.title : '';
    const pageCount = Number.isFinite(Number(body?.page_count)) && Number(body?.page_count) > 0 ? Math.floor(Number(body?.page_count)) : 1;
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const key = newObjectKey('plans');
    await this.storage.store.put(key, file.buffer);
    try {
      const meta = { storage_key: key, mime_type: PLAN_FORMATS[ext], ext, size_bytes: file.buffer.length, sha256, page_count: pageCount };
      return await this.call(auth, Prisma.sql`SELECT pm_plan_create(${siteId}::uuid, ${title}, ${JSON.stringify(meta)}::jsonb, ${''}) AS r`);
    } catch (e) {
      await this.storage.store.remove(key).catch((err: unknown) => { console.warn('[p1] plans.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      throw e;
    }
  }

  archive(auth: AuthContext, sheetId: string, raw: unknown): Promise<unknown> {
    if (!uuidSchema.safeParse(sheetId).success) throw problems.notFound();
    const { reason } = PlansService.split(raw);
    return this.call(auth, Prisma.sql`SELECT pm_plan_archive(${sheetId}::uuid, ${reason}) AS r`);
  }

  /** The plan bytes for the viewer. Region-checked like every read of the sheet. */
  async file(auth: AuthContext, sheetId: string): Promise<{ stream: Readable; mime: string; name: string }> {
    if (!uuidSchema.safeParse(sheetId).success) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ storage_key: string; mime_type: string; title: string; ext: string }[]>(Prisma.sql`
      SELECT storage_key, mime_type, title, ext FROM public.plan_sheets
      WHERE id = ${sheetId}::uuid AND archived_at IS NULL AND public.app_region_check(region_id)
        AND coalesce((public.ui_features_json() #>> '{sections,plan_markup,enabled}')::boolean, false)`);
    const sh = rows[0];
    if (!sh) throw problems.notFound();
    const stream = await this.storage.store.get(sh.storage_key);
    return { stream, mime: sh.mime_type, name: `${sh.title}.${sh.ext}` };
  }

  setPin(auth: AuthContext, sheetId: string, raw: unknown): Promise<unknown> {
    if (!uuidSchema.safeParse(sheetId).success) throw problems.notFound();
    const { reason, rest } = PlansService.split(raw);
    const snagId = typeof rest.snag_id === 'string' ? rest.snag_id : '';
    const x = Number(rest.x); const y = Number(rest.y);
    const page = Number.isFinite(Number(rest.page_no)) ? Math.floor(Number(rest.page_no)) : 1;
    const note = typeof rest.note === 'string' ? rest.note : null;
    return this.call(auth, Prisma.sql`SELECT pm_pin_set(${sheetId}::uuid, ${snagId}::uuid, ${x}::numeric, ${y}::numeric, ${page}, ${note}, ${reason}) AS r`);
  }

  movePin(auth: AuthContext, pinId: string, raw: unknown): Promise<unknown> {
    if (!uuidSchema.safeParse(pinId).success) throw problems.notFound();
    const { reason, rest } = PlansService.split(raw);
    const x = Number(rest.x); const y = Number(rest.y);
    const page = Number.isFinite(Number(rest.page_no)) ? Math.floor(Number(rest.page_no)) : 1;
    return this.call(auth, Prisma.sql`SELECT pm_pin_move(${pinId}::uuid, ${x}::numeric, ${y}::numeric, ${page}, ${reason}) AS r`);
  }

  removePin(auth: AuthContext, pinId: string, raw: unknown): Promise<unknown> {
    if (!uuidSchema.safeParse(pinId).success) throw problems.notFound();
    const { reason } = PlansService.split(raw);
    return this.call(auth, Prisma.sql`SELECT pm_pin_remove(${pinId}::uuid, ${reason}) AS r`);
  }

  addMarkup(auth: AuthContext, sheetId: string, raw: unknown): Promise<unknown> {
    if (!uuidSchema.safeParse(sheetId).success) throw problems.notFound();
    const { reason, rest } = PlansService.split(raw);
    const kind = typeof rest.kind === 'string' ? rest.kind : '';
    const points = JSON.stringify(rest.points ?? []);
    const color = typeof rest.color === 'string' ? rest.color : null;
    const page = Number.isFinite(Number(rest.page_no)) ? Math.floor(Number(rest.page_no)) : 1;
    return this.call(auth, Prisma.sql`SELECT pm_markup_add(${sheetId}::uuid, ${kind}, ${points}::jsonb, ${color}, ${page}, ${reason}) AS r`);
  }

  removeMarkup(auth: AuthContext, markupId: string, raw: unknown): Promise<unknown> {
    if (!uuidSchema.safeParse(markupId).success) throw problems.notFound();
    const { reason } = PlansService.split(raw);
    return this.call(auth, Prisma.sql`SELECT pm_markup_remove(${markupId}::uuid, ${reason}) AS r`);
  }
}
