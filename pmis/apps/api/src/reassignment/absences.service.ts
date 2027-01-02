import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { decodeTypedCursor, encodeCursor, parseLimit } from '../common/cursor';
import { isCalendarDate, oneParam } from '../common/query';
import { DbService } from '../db/db.service';
import { DoorService } from '../platform/db-door';
import { TaskViewService, UserRefDto } from '../documents/task-view.service';
import { TaskViewService } from '../workflow/task-view.service';
import type { UserRefDto } from '../common/user-refs';

const KINDS = ['annual', 'sick', 'emergency', 'other'] as const;
const dateSchema = z.string().refine(isCalendarDate, 'not a calendar date');
const inputSchema = z
  .object({
    user_id: z.guid().optional(),
    kind: z.enum(KINDS),
    from_date: dateSchema,
    to_date: dateSchema,
    note: z.string().max(500).optional(),
  })
  .strict()
  .refine((v) => v.to_date >= v.from_date, { path: ['to_date'], message: 'to_date is before from_date' });
const patchSchema = z
  .object({ kind: z.enum(KINDS).optional(), from_date: dateSchema.optional(), to_date: dateSchema.optional(), note: z.string().max(500).nullable().optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'send at least one field');

export interface AbsenceRow {
  id: string;
  user_id: string;
  kind: string;
  from_date: string;
  to_date: string;
  note: string | null;
  recorded_by: string;
  version: number;
}

export interface AbsenceDto {
  id: string;
  user: UserRefDto;
  kind: string;
  from_date: string;
  to_date: string;
  note: string | null;
  recorded_by: UserRefDto;
  self_recorded: boolean;
  open_task_count: number;
  version: number;
  /** 9919: the approval delegation this absence created, when the settings made one. */
  delegation: {
    id: string | null;
    state: string;
    delegate: UserRefDto | null;
    valid_from: string | null;
    valid_to: string | null;
  } | null;
}

const UNKNOWN: UserRefDto = { id: '00000000-0000-0000-0000-000000000000', display_name: 'Unknown', employee_id: null };

/**
 * Absence records (B12b, migration 0140). Informational: nothing moves when one is recorded. Reads go through rsn_visible_absences (own, the people the
 * caller leads, all for a System Admin); writes through ops_save_absence / ops_delete_absence, which check who may record what and audit before and after.
 */
@Injectable()
export class AbsencesService extends DoorService {
  constructor(db: DbService, private readonly view: TaskViewService) {
    super(db);
  }


  private select(where: Prisma.Sql, tail: Prisma.Sql = Prisma.empty): Promise<AbsenceRow[]> {
    return this.db.tx.$queryRaw<AbsenceRow[]>(Prisma.sql`
      SELECT ab.id::text AS id, ab.user_id::text AS user_id, ab.kind, ab.from_date::text AS from_date, ab.to_date::text AS to_date, ab.note,
        ab.recorded_by::text AS recorded_by, ab.version
      FROM rsn_visible_absences() ab WHERE ${where} ${tail}`);
  }

  async dtos(rows: AbsenceRow[]): Promise<AbsenceDto[]> {
    if (rows.length === 0) return [];
    const people = [...new Set(rows.flatMap((r) => [r.user_id, r.recorded_by]))];
    const refs = await this.view.userRefs(people);
    const owners = [...new Set(rows.map((r) => r.user_id))];
    const links = new Map(
      (await this.db.tx.$queryRaw<{ absence_id: string; delegation_id: string | null; state: string; delegate_user_id: string | null; valid_from: string | null; valid_to: string | null }[]>(
        Prisma.sql`SELECT absence_id::text AS absence_id, delegation_id::text AS delegation_id, state,
                          delegate_user_id::text AS delegate_user_id, valid_from::text AS valid_from, valid_to::text AS valid_to
                     FROM absence_delegations WHERE absence_id = ANY (${rows.map((r) => r.id)}::uuid[])`,
      )).map((c) => [c.absence_id, c]),
    );
    const delegateIds = [...new Set([...links.values()].map((c) => c.delegate_user_id).filter((x): x is string => x !== null))];
    const delegateRefs = delegateIds.length ? await this.view.userRefs(delegateIds) : new Map<string, UserRefDto>();
    const counts = new Map(
      (await this.db.tx.$queryRaw<{ user_id: string; n: number }[]>(Prisma.sql`SELECT user_id::text AS user_id, n FROM rsn_open_task_counts(${owners}::uuid[])`))
        .map((c) => [c.user_id, Number(c.n)]),
    );
    return rows.map((r) => ({
      id: r.id,
      user: refs.get(r.user_id) ?? UNKNOWN,
      kind: r.kind,
      from_date: r.from_date,
      to_date: r.to_date,
      note: r.note,
      recorded_by: refs.get(r.recorded_by) ?? UNKNOWN,
      self_recorded: r.recorded_by === r.user_id,
      open_task_count: counts.get(r.user_id) ?? 0,
      version: r.version,
      delegation: links.has(r.id)
        ? {
            id: links.get(r.id)!.delegation_id,
            state: links.get(r.id)!.state,
            delegate: links.get(r.id)!.delegate_user_id
              ? (delegateRefs.get(links.get(r.id)!.delegate_user_id!) ?? UNKNOWN)
              : null,
            valid_from: links.get(r.id)!.valid_from,
            valid_to: links.get(r.id)!.valid_to,
          }
        : null,
    }));
  }

  async list(_auth: AuthContext, q: Record<string, unknown>): Promise<{ items: AbsenceDto[]; page: { limit: number; next_cursor: string | null } }> {
    const limit = parseLimit(oneParam(q, 'limit'));
    const cursor = decodeTypedCursor(oneParam(q, 'cursor'), ['date', 'uuid']);
    const conds: Prisma.Sql[] = [Prisma.sql`true`];
    const user = oneParam(q, 'user_id');
    if (user !== undefined) {
      if (!this.isUuid(user)) throw this.problems.validation([{ path: '/user_id', code: 'invalid', message: 'user_id is a uuid.' }]);
      conds.push(Prisma.sql`ab.user_id = ${user}::uuid`);
    }
    for (const key of ['active_on', 'from', 'to'] as const) {
      const v = oneParam(q, key);
      if (v === undefined) continue;
      if (!isCalendarDate(v)) throw this.problems.validation([{ path: `/${key}`, code: 'invalid', message: `${key} is a date.` }]);
      if (key === 'active_on') conds.push(Prisma.sql`${v}::date BETWEEN ab.from_date AND ab.to_date`);
      if (key === 'from') conds.push(Prisma.sql`ab.to_date >= ${v}::date`);
      if (key === 'to') conds.push(Prisma.sql`ab.from_date <= ${v}::date`);
    }
    const kind = oneParam(q, 'kind');
    if (kind !== undefined) {
      if (!(KINDS as readonly string[]).includes(kind)) throw this.problems.validation([{ path: '/kind', code: 'invalid', message: 'kind is annual, sick, emergency or other.' }]);
      conds.push(Prisma.sql`ab.kind = ${kind}`);
    }
    if (cursor) conds.push(Prisma.sql`(ab.from_date, ab.id) < (${cursor[0] as string}::date, ${cursor[1] as string}::uuid)`);
    const rows = await this.select(Prisma.join(conds, ' AND '), Prisma.sql`ORDER BY ab.from_date DESC, ab.id DESC LIMIT ${limit + 1}`);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return { items: await this.dtos(page), page: { limit, next_cursor: rows.length > limit && last ? encodeCursor([last.from_date, last.id]) : null } };
  }

  async get(_auth: AuthContext, id: string): Promise<AbsenceDto> {
    if (!this.isUuid(id)) throw this.problems.notFound();
    const [dto] = await this.dtos(await this.select(Prisma.sql`ab.id = ${id}::uuid`));
    if (!dto) throw this.problems.notFound();
    return dto;
  }

  async create(auth: AuthContext, raw: unknown): Promise<AbsenceDto> {
    const b = this.parseBody(inputSchema, raw);
    const id = await this.run<string>(Prisma.sql`SELECT ops_save_absence(NULL::uuid, NULL::int, ${JSON.stringify(b)}::jsonb)::text AS r`);
    return this.get(auth, id);
  }

  async patch(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown): Promise<AbsenceDto> {
    const version = this.versionOf(ifMatch);
    const b = this.parseBody(patchSchema, raw);
    if (!this.isUuid(id)) throw this.problems.notFound();
    await this.run<string>(Prisma.sql`SELECT ops_save_absence(${id}::uuid, ${version}::int, ${JSON.stringify(b)}::jsonb)::text AS r`);
    return this.get(auth, id);
  }

  /** 9919: absence-delegation settings and link counts (the settings themselves save through the registry door). */
  async delegationStatus(_auth: AuthContext): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(
      Prisma.sql`SELECT absence_delegation_status() AS j`);
    return rows[0]?.j ?? {};
  }

  async remove(_auth: AuthContext, id: string, ifMatch: string | undefined): Promise<void> {
    const version = this.versionOf(ifMatch);
    if (!this.isUuid(id)) throw this.problems.notFound();
    await this.run<unknown>(Prisma.sql`SELECT true AS r FROM (SELECT ops_delete_absence(${id}::uuid, ${version}::int)) x`);
  }
}
