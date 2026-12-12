import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

/**
 * C5-14 (migration 10561, contract 0.15.10561): bulk actions from inside the My Day page.
 *
 * The allowed set is decided here, once, and the contract enforces it: approve and start stay in
 * their full screens and are NOT actions of this endpoint — asking for them is a 422. What remains:
 * - mentions box: mark_read (unread mentions), snooze (hide until a date);
 * - followed box: mark_read (drops the followed change from the box), snooze.
 * Every action runs through the same visibility rules as the single-item calls (own in-app rows
 * only, and a notification that points at a module/region the caller can no longer read stays
 * hidden), and every call writes ONE audit row (action + box + counts + ids). Rows the caller
 * cannot see are skipped and counted, never an error and never leaked.
 */
const BOXES = ['mentions', 'followed'] as const;
const KIND: Record<(typeof BOXES)[number], string> = { mentions: 'mention', followed: 'followed_change' };
const ACTIONS = ['mark_read', 'snooze'] as const;

const bulkSchema = z
  .object({
    box: z.enum(BOXES),
    action: z.enum(ACTIONS),
    ids: z.array(uuidSchema).min(1).max(200),
    until: z.union([z.string().datetime({ offset: true }), z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.null()]).optional(),
  })
  .strict()
  .refine((b) => b.action !== 'snooze' || b.until !== undefined, { path: ['until'], message: 'snooze needs until.' });

export interface MyDayBulkResult {
  box: (typeof BOXES)[number];
  action: (typeof ACTIONS)[number];
  requested: number;
  applied: number;
  skipped: number;
}

@Injectable()
export class MyDayBulkService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  /** The same visibility as the notifications inbox, as data for the engine door: own rows, and a module/region taken away later hides the row. */
  private async visibleModules(me: string): Promise<{ module: string; regions: number[] | null }[]> {
    const mods = await this.db.tx.$queryRaw<{ m: string }[]>(Prisma.sql`SELECT DISTINCT n.module_key AS m FROM notifications n WHERE n.user_id = ${me}::uuid AND n.module_key IS NOT NULL`);
    const out: { module: string; regions: number[] | null }[] = [];
    for (const { m } of mods) {
      const regs = await this.access.regions(m, 'view');
      if (regs === null || regs.length > 0) out.push({ module: m, regions: regs });
    }
    return out;
  }

  async bulk(auth: AuthContext, raw: unknown): Promise<MyDayBulkResult> {
    const b = parse(bulkSchema, raw);
    const me = auth.user.id;
    const j = await this.db.tx.$queryRaw<{ j: { sections?: { my_day?: { bulk_max_items?: unknown } } } }[]>(Prisma.sql`SELECT ui_features_json() AS j`);
    const capRaw = Number(j[0]?.j?.sections?.my_day?.bulk_max_items);
    const cap = Number.isInteger(capRaw) && capRaw >= 1 && capRaw <= 200 ? capRaw : 50;
    if (b.ids.length > cap) throw problems.validation([{ path: '/ids', code: 'too_many', message: `At most ${cap} items in one bulk action.` }]);
    const modules = await this.visibleModules(me);
    const kind = KIND[b.box];
    let until: string | null = null;
    if (b.action === 'snooze') {
      // The snooze rule of the single-item call: a datetime, or a plain date (the start of that day in
      // Tripoli time); the notifications door enforces future/within-a-year.
      const at = /^\d{4}-\d{2}-\d{2}$/.test(b.until as string)
        ? Prisma.sql`(${b.until as string}::date)::timestamp AT TIME ZONE 'Africa/Tripoli'`
        : Prisma.sql`${b.until as string}::timestamptz`;
      const ok = await this.db.tx.$queryRaw<{ at: string; ok: boolean }[]>(Prisma.sql`SELECT ${at} AS at, (${at} > now() AND ${at} <= now() + interval '1 year') AS ok`);
      if (!ok[0]?.ok) throw new ProblemException(422, 'validation_failed', { detail: 'The snooze date must be in the future and within one year.', errors: [{ path: '/until', code: 'invalid', message: 'Choose a later date, within one year.' }] });
      until = ok[0].at;
    }
    // One notifications engine: the write + audit live in notifications_bulk_mark; My Day only consumes it.
    const rows = await this.db.tx.$queryRaw<{ n: number }[]>(
      Prisma.sql`SELECT notifications_bulk_mark(${kind}::text, ${b.ids}::uuid[], ${b.action}::text, ${until}::timestamptz, ${JSON.stringify(modules)}::jsonb) AS n`);
    const applied = rows[0]?.n ?? 0;
    const result: MyDayBulkResult = { box: b.box, action: b.action, requested: b.ids.length, applied, skipped: b.ids.length - applied };
    return result;
  }
}
