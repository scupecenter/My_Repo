import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const COLOR = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const coord = z.number().min(-4000).max(4000);
const width = z.number().min(1).max(24);
const point = z.object({ x: coord, y: coord }).strict();
const element = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pen'), color: COLOR, width, points: z.array(point).min(2).max(5000) }).strict(),
  z.object({ kind: z.literal('line'), color: COLOR, width, x1: coord, y1: coord, x2: coord, y2: coord }).strict(),
  z.object({ kind: z.literal('arrow'), color: COLOR, width, x1: coord, y1: coord, x2: coord, y2: coord }).strict(),
  z.object({ kind: z.literal('rect'), color: COLOR, width, x1: coord, y1: coord, x2: coord, y2: coord }).strict(),
  z.object({ kind: z.literal('ellipse'), color: COLOR, width, x1: coord, y1: coord, x2: coord, y2: coord }).strict(),
  z.object({ kind: z.literal('text'), color: COLOR, x: coord, y: coord, size: z.number().min(8).max(96), text: z.string().min(1).max(300) }).strict(),
]);
const docSchema = z.object({ elements: z.array(element).max(2000) }).strict();
const saveSchema = z.object({
  id: uuidSchema.nullable().optional(),
  title: z.string().trim().min(1).max(80),
  doc: docSchema,
}).strict();
const settingsPut = z.object({ enabled: z.boolean(), reason: z.string().trim().min(3).max(300) }).strict();

export interface WhiteboardDto { id: string; title: string; doc: { elements: unknown[] }; created_at: string; updated_at: string }
export interface WhiteboardListDto { items: WhiteboardDto[]; enabled: boolean }
export interface WhiteboardSettingsDto { enabled: boolean; version: number; updated_at: string | null; can_edit: boolean }

/**
 * FT-37 (migration 8075): the whiteboard — a personal visual canvas. The database returns only the caller's own; there is nothing shared
 * and nothing public. While the whiteboard.enabled setting is off, saving fails feature_disabled; the boards stay stored.
 */
@Injectable()
export class WhiteboardsService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  list(): Promise<WhiteboardListDto> {
    return this.run<WhiteboardListDto>(Prisma.sql`SELECT wb_list() AS r`);
  }

  open(id: string): Promise<WhiteboardDto> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.run(Prisma.sql`SELECT wb_open(${id}::uuid) AS r`);
  }

  save(body: unknown): Promise<WhiteboardDto> {
    const b = parse(saveSchema, body);
    return this.run(Prisma.sql`SELECT wb_save(${b.id ?? null}::uuid, ${b.title}::text, ${JSON.stringify(b.doc)}::jsonb) AS r`);
  }

  archive(id: string): Promise<WhiteboardDto> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.run(Prisma.sql`SELECT wb_archive(${id}::uuid) AS r`);
  }

  settings(): Promise<WhiteboardSettingsDto> {
    return this.run<WhiteboardSettingsDto>(Prisma.sql`SELECT wb_settings_state() AS r`);
  }

  async setEnabled(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<WhiteboardSettingsDto> {
    const b = parse(settingsPut, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.run(Prisma.sql`SELECT admin_set_whiteboard_enabled(${b.enabled}::boolean, ${b.reason}::text, ${etag}::int) AS r`);
  }
}
