import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { mapDbError } from '../common/db-errors';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';

/**
 * Soft "… is editing this record" notice (contract 0.15.246, migration 0345; owner request 2026-11-27, research item 17). Advisory only, never
 * a lock. The editor's heartbeat keeps a row fresh (2 minutes); the list shows the other current editors of the entity. Kinds: `record` (a register record) and `task` (a workflow task).
 * Contract 0.15.10461 (migration 10461, C4-5): the five record kinds (site, company, snag, document) join them, a heartbeat can name the
 * field being edited, the caller can hide their own presence, and the list also carries the lock state of the record — the early warning
 * for an editor whose record is being locked while they edit (the draft is kept, never dropped).
 */
@Controller('presence')
export class PresenceController {
  constructor(private readonly db: DbService) {}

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

  private static readonly KINDS = new Set(['record', 'task', 'site', 'company', 'snag', 'document']);
  private static readonly UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  private static args(body: unknown): { kind: string; id: string; field?: string; hidden?: boolean } {
    const b = (body ?? {}) as { kind?: unknown; entity_id?: unknown; field?: unknown; hidden?: unknown };
    if (typeof b.kind !== 'string' || !PresenceController.KINDS.has(b.kind)) throw problems.validation([{ path: '/kind', code: 'invalid' }]);
    if (typeof b.entity_id !== 'string' || !PresenceController.UUID.test(b.entity_id)) throw problems.validation([{ path: '/entity_id', code: 'invalid' }]);
    if (b.field !== undefined && (typeof b.field !== 'string' || b.field.length > 64)) throw problems.validation([{ path: '/field', code: 'invalid' }]);
    if (b.hidden !== undefined && typeof b.hidden !== 'boolean') throw problems.validation([{ path: '/hidden', code: 'invalid' }]);
    return { kind: b.kind, id: b.entity_id, field: b.field as string | undefined, hidden: b.hidden as boolean | undefined };
  }

  @Post('editing')
  @HttpCode(200)
  ping(@Body() body: unknown) {
    const { kind, id, field } = PresenceController.args(body);
    if (field !== undefined) return this.run(Prisma.sql`SELECT edit_presence_ping_field(${kind}::text, ${id}::uuid, ${field}::text) AS r`);
    return this.run(Prisma.sql`SELECT edit_presence_ping(${kind}::text, ${id}::uuid) AS r`);
  }

  @Post('editing/hide')
  @HttpCode(200)
  hide(@Body() body: unknown) {
    const { kind, id, hidden } = PresenceController.args(body);
    return this.run(Prisma.sql`SELECT edit_presence_hide(${kind}::text, ${id}::uuid, ${hidden ?? true}::boolean) AS r`);
  }

  @Post('editing/stop')
  @HttpCode(200)
  stop(@Body() body: unknown) {
    const { kind, id } = PresenceController.args(body);
    return this.run(Prisma.sql`SELECT edit_presence_stop(${kind}::text, ${id}::uuid) AS r`);
  }

  @Get('editing')
  async list(@Query() q: Record<string, unknown>) {
    const { kind, id } = PresenceController.args(q);
    const editors = await this.run<{ id: string; display_name: string; employee_id: string | null; since: string; editing_field: string | null }[]>(
      Prisma.sql`SELECT edit_presence_list(${kind}::text, ${id}::uuid) AS r`,
    );
    const lock = await this.run<{ locked: boolean; reason: string | null; locked_by: string | null; locked_at: string | null }>(
      Prisma.sql`SELECT edit_presence_state(${kind}::text, ${id}::uuid) AS r`,
    );
    return { editors, lock };
  }
}
