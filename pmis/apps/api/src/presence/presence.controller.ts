import { Body, Controller, Get, HttpCode, Post, Query, Req } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { mapDbError } from '../common/db-errors';
import { problems } from '../common/problem';
import type { AuthContext } from '../auth/auth.types';
import { DbService } from '../db/db.service';
import { LiveEventsService } from '../live/live-events.service';

/**
 * Soft "… is editing this record" notice (contract 0.15.246, migration 0345; owner request 2026-11-27, research item 17). Advisory only, never
 * a lock. The editor's heartbeat keeps a row fresh (2 minutes); the list shows the other current editors of the entity. Kinds: `record` (a register record) and `task` (a workflow task).
 */
@Controller('presence')
export class PresenceController {
  constructor(private readonly db: DbService, private readonly live: LiveEventsService) {}

  /** The heartbeat repeats every 30 s: it is announced on the live stream once per editor and row a minute and a half, a stop always. */
  private readonly announced = new Map<string, number>();

  /** UX-7: tell the other people who have this row open that the list of editors changed (ids only). A record's register key is read in the caller's own transaction. */
  private async announce(auth: AuthContext | undefined, kind: string, id: string, force: boolean): Promise<void> {
    try {
      const k = `${auth?.user.id ?? ''}:${kind}:${id}`;
      const now = Date.now();
      if (!force && now - (this.announced.get(k) ?? 0) < 90_000) return;
      this.announced.set(k, now);
      if (this.announced.size > 2000) for (const [key, t] of this.announced) if (now - t > 90_000) this.announced.delete(key);
      let key: string | undefined;
      if (kind === 'record') {
        const r = await this.db.tx.$queryRaw<{ register_key: string }[]>(Prisma.sql`SELECT register_key FROM register_records WHERE id = ${id}::uuid LIMIT 1`);
        key = r[0]?.register_key;
        if (!key) return;
      }
      // a moment later, so the request's transaction has committed before the other screens ask again
      const ev = { kind: 'presence' as const, entity: kind as 'record' | 'task', ...(key ? { key } : {}), id, by: auth?.user.id ?? null };
      setTimeout(() => this.live.publish(ev), 400).unref();
    } catch {
      // advisory only: the editors list is still refreshed by its normal poll
    }
  }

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

  private static args(body: unknown): { kind: string; id: string } {
    const b = (body ?? {}) as { kind?: unknown; entity_id?: unknown };
    if (typeof b.kind !== 'string' || !PresenceController.KINDS.has(b.kind)) throw problems.validation([{ path: '/kind', code: 'invalid' }]);
    if (typeof b.entity_id !== 'string' || !PresenceController.UUID.test(b.entity_id)) throw problems.validation([{ path: '/entity_id', code: 'invalid' }]);
    return { kind: b.kind, id: b.entity_id };
  }

  @Post('editing')
  @HttpCode(200)
  async ping(@Body() body: unknown, @Req() req: { auth?: AuthContext }) {
    const { kind, id } = PresenceController.args(body);
    const r = await this.run(Prisma.sql`SELECT edit_presence_ping(${kind}::text, ${id}::uuid) AS r`);
    await this.announce(req.auth, kind, id, false);
    return r;
  }

  @Post('editing/stop')
  @HttpCode(200)
  async stop(@Body() body: unknown, @Req() req: { auth?: AuthContext }) {
    const { kind, id } = PresenceController.args(body);
    const r = await this.run(Prisma.sql`SELECT edit_presence_stop(${kind}::text, ${id}::uuid) AS r`);
    await this.announce(req.auth, kind, id, true);
    return r;
  }

  @Get('editing')
  async list(@Query() q: Record<string, unknown>) {
    const { kind, id } = PresenceController.args(q);
    const editors = await this.run<{ id: string; display_name: string; employee_id: string | null; since: string }[]>(
      Prisma.sql`SELECT edit_presence_list(${kind}::text, ${id}::uuid) AS r`,
    );
    return { editors };
  }
}
