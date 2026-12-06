import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { mapDbError } from '../common/db-errors';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';

/**
 * Soft "… is editing this record" notice (contract 0.15.246, migration 0345; owner request 2026-11-27, research item 17). Advisory only, never
 * a lock. The editor's heartbeat keeps a row fresh (2 minutes); the list shows the other current editors of the entity. Kinds: `record` (a register record) and `task` (a workflow task).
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

  private static readonly KINDS = new Set(['record', 'task']);
  private static readonly UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  private static readonly FIELD = /^[A-Za-z0-9_]{1,64}$/;

  private static args(body: unknown): { kind: string; id: string; field: string | null } {
    const b = (body ?? {}) as { kind?: unknown; entity_id?: unknown; field?: unknown };
    if (typeof b.kind !== 'string' || !PresenceController.KINDS.has(b.kind)) throw problems.validation([{ path: '/kind', code: 'invalid' }]);
    if (typeof b.entity_id !== 'string' || !PresenceController.UUID.test(b.entity_id)) throw problems.validation([{ path: '/entity_id', code: 'invalid' }]);
    if (b.field !== undefined && b.field !== null && (typeof b.field !== 'string' || !PresenceController.FIELD.test(b.field))) throw problems.validation([{ path: '/field', code: 'invalid' }]);
    return { kind: b.kind, id: b.entity_id, field: typeof b.field === 'string' ? b.field : null };
  }

  @Post('editing')
  @HttpCode(200)
  ping(@Body() body: unknown) {
    const { kind, id, field } = PresenceController.args(body);
    return this.run(Prisma.sql`SELECT edit_presence_ping(${kind}::text, ${id}::uuid, ${field}::text) AS r`);
  }

  @Post('editing/stop')
  @HttpCode(200)
  stop(@Body() body: unknown) {
    const { kind, id } = PresenceController.args(body);
    return this.run(Prisma.sql`SELECT edit_presence_stop(${kind}::text, ${id}::uuid) AS r`);
  }

  /** Who is working (0.15.1372, migration 1372, spec docs/plans/specs/who-is-working.md): the roster of one register - the fresh
   *  editors of its records, each with the record they have open. Only records the caller may already read; advisory only. */
  @Get('editing/register')
  async register(@Query() q: Record<string, unknown>) {
    const key = (q ?? {}).key;
    if (typeof key !== 'string' || !/^[A-Za-z0-9_]{1,64}$/.test(key)) throw problems.validation([{ path: '/key', code: 'invalid' }]);
    const editors = await this.run<{ id: string; display_name: string; employee_id: string | null; record_id: string; record_label: string; since: string; away: boolean; field: string | null }[]>(
      Prisma.sql`SELECT edit_presence_register(${key}::text) AS r`,
    );
    return { editors };
  }

  @Get('editing')
  async list(@Query() q: Record<string, unknown>) {
    const { kind, id } = PresenceController.args(q);
    const editors = await this.run<{ id: string; display_name: string; employee_id: string | null; since: string; field: string | null }[]>(
      Prisma.sql`SELECT edit_presence_list(${kind}::text, ${id}::uuid) AS r`,
    );
    return { editors };
  }
}
