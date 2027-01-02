import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const COLORS = ['yellow', 'green', 'blue', 'pink', 'grey'] as const;
const boardBody = z.object({ title: z.string().trim().min(1).max(120) }).strict();
const boardUpdate = boardBody.extend({ version: z.number().int().min(1) }).strict();
const noteFields = {
  body: z.string().trim().min(1).max(300),
  color: z.enum(COLORS).default('yellow'),
  x: z.number().int().min(0).max(5000),
  y: z.number().int().min(0).max(5000),
  parent_id: uuidSchema.nullable().default(null),
};
const noteBody = z.object(noteFields).strict();
const noteUpdate = z.object({ ...noteFields, version: z.number().int().min(1) }).strict();
const settingsBody = z.object({ enabled: z.boolean(), max_notes: z.number().int().min(10).max(1000), reason: z.string().trim().min(3).max(1000) }).strict();

type Ref = { id: string; display_name: string; employee_id: string | null } | null;
export interface WhiteboardNoteDto { id: string; board_id: string; parent_id: string | null; body: string; color: string; x: number; y: number; version: number; updated_at: string; updated_by: Ref }
export interface WhiteboardDto { id: string; title: string; version: number; updated_at: string; updated_by: Ref; note_count: number; notes?: WhiteboardNoteDto[] }
export interface WhiteboardSettingsDto { enabled: boolean; max_notes: number; updated_at: string | null; updated_by: Ref; version: number; can_edit: boolean; can_write: boolean }

/**
 * Whiteboards (migration 8043, N-096 / C-107): a canvas of sticky notes and mind-map branches for rollout planning. Everyone signed in reads; changing needs documents.edit.
 * Boards and notes are hidden, never deleted; nothing is shared by link. A System Admin switches the section and sets the notes per board in Settings (reason, step-up,
 * If-Match, audited).
 */
@Injectable()
export class WhiteboardService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]!.r;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  private id(v: string): string {
    if (!uuidSchema.safeParse(v).success) throw problems.notFound();
    return v;
  }

  settings(): Promise<WhiteboardSettingsDto> {
    return this.run(Prisma.sql`SELECT whiteboard_state() AS r`);
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<WhiteboardSettingsDto> {
    const b = parse(settingsBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.run(Prisma.sql`SELECT admin_set_whiteboard(${b.enabled}::boolean, ${b.max_notes}::int, ${b.reason}::text, ${etag}::int) AS r`);
  }

  async list(): Promise<{ items: WhiteboardDto[] }> {
    return { items: await this.run<WhiteboardDto[]>(Prisma.sql`SELECT wb_list() AS r`) };
  }

  get(id: string): Promise<WhiteboardDto> {
    return this.run(Prisma.sql`SELECT wb_get(${this.id(id)}::uuid) AS r`);
  }

  create(raw: unknown): Promise<WhiteboardDto> {
    const b = parse(boardBody, raw);
    return this.run(Prisma.sql`SELECT wb_board_save(NULL::uuid, ${b.title}::text, NULL::int) AS r`);
  }

  rename(id: string, raw: unknown): Promise<WhiteboardDto> {
    const b = parse(boardUpdate, raw);
    return this.run(Prisma.sql`SELECT wb_board_save(${this.id(id)}::uuid, ${b.title}::text, ${b.version}::int) AS r`);
  }

  hide(id: string): Promise<{ id: string; hidden: boolean }> {
    return this.run(Prisma.sql`SELECT wb_board_hide(${this.id(id)}::uuid) AS r`);
  }

  addNote(boardId: string, raw: unknown): Promise<WhiteboardNoteDto> {
    const b = parse(noteBody, raw);
    return this.run(Prisma.sql`SELECT wb_note_add(${this.id(boardId)}::uuid, ${b.body}::text, ${b.color}::text, ${b.x}::int, ${b.y}::int, ${b.parent_id}::uuid) AS r`);
  }

  updateNote(id: string, raw: unknown): Promise<WhiteboardNoteDto> {
    const b = parse(noteUpdate, raw);
    return this.run(Prisma.sql`SELECT wb_note_update(${this.id(id)}::uuid, ${b.body}::text, ${b.color}::text, ${b.x}::int, ${b.y}::int, ${b.parent_id}::uuid, ${b.version}::int) AS r`);
  }

  hideNote(id: string): Promise<{ id: string; hidden: boolean }> {
    return this.run(Prisma.sql`SELECT wb_note_hide(${this.id(id)}::uuid) AS r`);
  }
}
