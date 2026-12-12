import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

/**
 * C5-12 (migrations 10550 + 10551, contracts 0.15.10550 / 0.15.10551): "Pin to My Day" and the
 * drag-and-drop reorder of the My Day boxes, saved per user.
 *
 * A pin is (kind, ref_id, source_box): a task/approval is its task uuid; a notification its uuid; a
 * daily-plan row is "YYYY-MM-DD:site_uuid"; a meeting / benefit review / risk escalation is its
 * record uuid. The pairs are closed — a kind only pins from the boxes that show it. The pinned
 * section shows the pins in pin order, each with its source badge; benefit reviews and risk
 * escalations have no source on the server yet, so their pins stay unresolved until it lands.
 *
 * The service never takes a user id from the body: every call passes the session user to the SQL
 * functions, so a caller can only ever touch their own pins and prefs. Resolution happens in SQL
 * (my_day_pin_resolve_json): a pin whose item is gone, hidden by a lost right/region, or sourceless
 * comes back resolved:false with its reason — never leaked, never silently dropped.
 */
export const MY_DAY_PIN_KINDS = ['task', 'approval', 'notification', 'daily_plan', 'meeting', 'benefit_review', 'risk_escalation'] as const;
export type MyDayPinKind = (typeof MY_DAY_PIN_KINDS)[number];

export const MY_DAY_BOX_KEYS = [
  'late', 'due_today', 'awaiting', 'followed', 'daily_plan', 'inbox', 'meetings',
  'gate_decisions', 'pmo_approvals', 'benefit_reviews', 'risk_escalations',
] as const;
export type MyDayBoxKey = (typeof MY_DAY_BOX_KEYS)[number];

/** The boxes each kind may pin from (the boxes that show it). */
export const PIN_SOURCE_BOXES: Record<MyDayPinKind, MyDayBoxKey[]> = {
  task: ['late', 'due_today'],
  approval: ['awaiting', 'gate_decisions', 'pmo_approvals'],
  notification: ['inbox'],
  daily_plan: ['daily_plan'],
  meeting: ['meetings'],
  benefit_review: ['benefit_reviews'],
  risk_escalation: ['risk_escalations'],
};

const pinRef = z.object({ kind: z.enum(MY_DAY_PIN_KINDS), ref_id: z.string().min(1).max(100) }).strict();

const postSchema = z
  .discriminatedUnion('op', [
    z.object({ op: z.literal('add'), kind: z.enum(MY_DAY_PIN_KINDS), ref_id: z.string().min(1).max(100), source_box: z.enum(MY_DAY_BOX_KEYS) }).strict(),
    z.object({ op: z.literal('remove'), kind: z.enum(MY_DAY_PIN_KINDS), ref_id: z.string().min(1).max(100) }).strict(),
    z.object({ op: z.literal('reorder'), pins: z.array(pinRef).max(50) }).strict(),
  ])
  .superRefine((b, ctx) => {
    if (b.op === 'add') {
      if (!PIN_SOURCE_BOXES[b.kind].includes(b.source_box)) {
        ctx.addIssue({ code: 'custom', path: ['source_box'], message: `A ${b.kind} pins from ${PIN_SOURCE_BOXES[b.kind].join(' or ')}, not ${b.source_box}.` });
      }
      const uuidKinds: MyDayPinKind[] = ['task', 'approval', 'notification', 'meeting', 'benefit_review', 'risk_escalation'];
      if (uuidKinds.includes(b.kind) && !uuidSchema.safeParse(b.ref_id).success) {
        ctx.addIssue({ code: 'custom', path: ['ref_id'], message: 'ref_id is the uuid of the pinned item.' });
      }
      if (b.kind === 'daily_plan' && !/^\d{4}-\d{2}-\d{2}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(b.ref_id)) {
        ctx.addIssue({ code: 'custom', path: ['ref_id'], message: 'ref_id is YYYY-MM-DD:site_uuid for a daily-plan row.' });
      }
    }
    if (b.op === 'reorder') {
      const seen = new Set(b.pins.map((p) => `${p.kind}:${p.ref_id}`));
      if (seen.size !== b.pins.length) ctx.addIssue({ code: 'custom', path: ['pins'], message: 'Each pin appears once in the new order.' });
      for (const [i, p] of b.pins.entries()) {
        if (p.kind !== 'daily_plan' && !uuidSchema.safeParse(p.ref_id).success) {
          ctx.addIssue({ code: 'custom', path: ['pins', i, 'ref_id'], message: 'ref_id is the uuid of the pinned item.' });
        }
        if (p.kind === 'daily_plan' && !/^\d{4}-\d{2}-\d{2}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.ref_id)) {
          ctx.addIssue({ code: 'custom', path: ['pins', i, 'ref_id'], message: 'ref_id is YYYY-MM-DD:site_uuid for a daily-plan row.' });
        }
      }
    }
  });

export interface MyDayPinDto {
  kind: MyDayPinKind;
  ref_id: string;
  source_box: MyDayBoxKey;
  position: number;
  resolved: boolean;
  reason: 'gone' | 'no_access' | 'no_source' | null;
  label: string | null;
  link: string | null;
  state: string | null;
  level_kind: 'review' | 'approve' | null;
}

export interface MyDayPinsDto {
  pins: MyDayPinDto[];
  pins_limit: number;
  count: number;
}

@Injectable()
export class MyDayPinsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  /** The region scope the pin resolution reads under (null = every region; [] = none). */
  private async scope(auth: AuthContext): Promise<{ sites: number[] | null; approvals: number[] | null }> {
    const [sites, approvals] = await Promise.all([this.access.regions('sites', 'view'), this.access.regions('approvals', 'view')]);
    return { sites, approvals };
  }

  async pins(auth: AuthContext): Promise<MyDayPinsDto> {
    const s = await this.scope(auth);
    const rows = await this.db.tx.$queryRaw<{ j: MyDayPinsDto }[]>(
      Prisma.sql`SELECT my_day_pins_json(${auth.user.id}::uuid, ${s.sites}::int[], ${s.approvals}::int[], ${auth.state.isAdmin}::boolean) AS j`,
    );
    return rows[0]?.j ?? { pins: [], pins_limit: 20, count: 0 };
  }

  async post(auth: AuthContext, raw: unknown): Promise<MyDayPinsDto> {
    const b = parse(postSchema, raw);
    const s = await this.scope(auth);
    const me = auth.user.id;
    if (b.op === 'add') {
      const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(
        Prisma.sql`SELECT my_day_pin_add(${me}::uuid, ${b.kind}, ${b.ref_id}, ${b.source_box}, ${s.sites}::int[], ${s.approvals}::int[], ${auth.state.isAdmin}::boolean) AS j`,
      );
      const j = rows[0]?.j ?? {};
      if (j.limited === true) {
        throw problems.validation([{ path: '/pins', code: 'too_many', message: `At most ${j.pins_limit as number} pins in My Day. Unpin one first.` }]);
      }
      if (j.resolved === false) {
        const reason = j.reason as string;
        throw new ProblemException(422, 'validation_failed', {
          detail: reason === 'no_source' ? 'That PMO item has no source on the server yet.' : 'That item is gone or not visible to you.',
          errors: [{ path: '/ref_id', code: reason === 'no_source' ? 'invalid' : 'not_found', message: reason === 'no_source' ? 'This item cannot be pinned yet.' : 'That item is gone or not visible to you.' }],
        });
      }
    } else if (b.op === 'remove') {
      await this.db.tx.$queryRaw(Prisma.sql`SELECT my_day_pin_remove(${me}::uuid, ${b.kind}, ${b.ref_id})`);
    } else {
      const ok = await this.db.tx.$queryRaw<{ ok: boolean }[]>(
        Prisma.sql`SELECT my_day_pins_reorder(${me}::uuid, ${JSON.stringify(b.pins)}::jsonb) AS ok`,
      );
      if (ok[0]?.ok !== true) {
        throw problems.validation([{ path: '/pins', code: 'invalid', message: 'The new order must hold exactly the pins you have now.' }]);
      }
    }
    return this.pins(auth);
  }
}

const prefsSchema = z
  .object({ box_order: z.array(z.enum(MY_DAY_BOX_KEYS)).max(MY_DAY_BOX_KEYS.length) })
  .strict()
  .refine((b) => new Set(b.box_order).size === b.box_order.length, { path: ['box_order'], message: 'Each box appears once in the order.' });

export interface MyDayPrefsDto {
  box_order: MyDayBoxKey[];
}

@Injectable()
export class MyDayPrefsService {
  constructor(private readonly db: DbService) {}

  async prefs(auth: AuthContext): Promise<MyDayPrefsDto> {
    const rows = await this.db.tx.$queryRaw<{ j: MyDayPrefsDto }[]>(
      Prisma.sql`SELECT my_day_prefs_json(${auth.user.id}::uuid) AS j`,
    );
    return rows[0]?.j ?? { box_order: [] };
  }

  async save(auth: AuthContext, raw: unknown): Promise<MyDayPrefsDto> {
    const b = parse(prefsSchema, raw);
    const rows = await this.db.tx.$queryRaw<{ j: { ok: boolean; code?: string; box_order?: MyDayBoxKey[] } }[]>(
      Prisma.sql`SELECT my_day_prefs_set(${auth.user.id}::uuid, ${JSON.stringify(b.box_order)}::jsonb) AS j`,
    );
    const j = rows[0]?.j;
    if (!j?.ok) {
      throw problems.validation([{ path: '/box_order', code: 'invalid', message: `The box order was refused (${j?.code ?? 'invalid'}).` }]);
    }
    return { box_order: j.box_order ?? [] };
  }
}
