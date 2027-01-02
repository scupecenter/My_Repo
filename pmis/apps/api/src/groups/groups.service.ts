import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { SyslogService } from '../auth/syslog.service';
import { UserStateService } from '../auth/user-state.service';
import { decodeCursor, encodeCursor, likePattern, parseLimit } from '../common/cursor';
import { mapDbError } from '../common/db-errors';
import { checkIfMatch, contentVersion } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

const reasonSchema = z.string().trim().min(3).max(1000);
/** 0143: POST /groups (contract createGroup). Name 2..120, description up to 500, members optional (up to 500). */
const createSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().max(500).optional(),
  member_ids: z.array(z.guid()).max(500).optional(),
  reason: reasonSchema,
}).strict();
const endSchema = z.object({ ends_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), reason: reasonSchema }).strict();
const addSchema = z.object({ user_ids: z.array(z.guid()).min(1).max(500), reason: reasonSchema }).strict();
/** Item 251: PATCH /groups/{id} (contract updateGroup). At least one of name, description, is_active, plus a reason. */
const updateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().max(500).nullable().optional(),
  is_active: z.boolean().optional(),
  reason: reasonSchema,
}).strict().refine((b) => b.name !== undefined || b.description !== undefined || b.is_active !== undefined,
  { message: 'Send at least one of name, description or is_active.' });

interface GroupRow {
  id: string;
  name: string;
  description: string | null;
  is_system_admins: boolean;
  is_active: boolean;
  member_count: bigint;
  matrix_cell_count: bigint;
}

export interface GroupDto {
  id: string;
  name: string;
  is_system_admins: boolean;
  description: string | null;
  is_active: boolean;
  member_count: number;
  matrix_cell_count: number;
  version: number;
}

export interface GroupDetailDto extends GroupDto {
  members: { user: { id: string; display_name: string; employee_id: string | null }; status: string; added_at: Date; ends_on: string | null }[];
}

interface BulkIssue { ref: string; code: string; message?: string }
export interface BulkResultDto {
  bulk_action_id: string;
  done: { id: string }[];
  skipped: BulkIssue[];
  failed: BulkIssue[];
}

const GROUP_SELECT = Prisma.sql`g.id::text AS id, g.name, g.description, g.is_system_admins, g.is_active,
  (SELECT count(*) FROM group_members gm WHERE gm.group_id = g.id) AS member_count,
  (SELECT count(DISTINCT a.cell_id) FROM matrix_cell_assignees a WHERE a.kind = 'group' AND a.ref_id = g.id) AS matrix_cell_count`;

const toGroup = (r: GroupRow): GroupDto => ({
  id: r.id,
  name: r.name,
  is_system_admins: r.is_system_admins,
  description: r.description,
  is_active: r.is_active,
  member_count: Number(r.member_count),
  matrix_cell_count: Number(r.matrix_cell_count),
  // groups have no version column: the version is derived from the fields PATCH can change
  // (name, description, active). Membership is deliberately excluded: adding or removing a
  // member (for the System Admins group, every newly bootstrapped admin) must not stale an
  // ETag a client just read, or a refused deactivation answers 412 instead of 409 last_admin.
  version: contentVersion([r.name, r.description, r.is_active]),
});

@Injectable()
export class GroupsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly states: UserStateService,
    private readonly syslog: SyslogService,
  ) {}

  async list(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: GroupDto[]; page: { limit: number; next_cursor: string | null; total: number } }> {
    await this.access.requireModuleView(auth, 'admin.groups');
    const str = (k: string): string | undefined => {
      const v = q[k];
      if (v === undefined) return undefined;
      if (typeof v !== 'string') throw problems.validation([{ path: `/${k}`, code: 'invalid', message: `${k} must be a single value.` }]);
      return v;
    };
    const limit = parseLimit(str('limit'));
    const cursor = decodeCursor(str('cursor'), 2);
    const text = str('q')?.trim();
    const where = text ? Prisma.sql`g.name ILIKE ${likePattern(text)}` : Prisma.sql`true`;
    const page = cursor ? Prisma.sql`AND (g.name, g.id::text) > (${cursor[0] as string}, ${cursor[1] as string})` : Prisma.empty;
    const rows = await this.db.tx.$queryRaw<GroupRow[]>(Prisma.sql`SELECT ${GROUP_SELECT} FROM groups g WHERE ${where} ${page}
      ORDER BY g.name, g.id::text LIMIT ${limit + 1}`);
    const total = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`SELECT count(*) AS n FROM groups g WHERE ${where}`);
    const items = rows.slice(0, limit).map(toGroup);
    const last = rows[limit - 1];
    return { items, page: { limit, next_cursor: rows.length > limit && last ? encodeCursor([last.name, last.id]) : null, total: Number(total[0]?.n ?? 0) } };
  }

  async detail(id: string): Promise<GroupDetailDto | null> {
    if (!uuidSchema.safeParse(id).success) return null;
    const rows = await this.db.tx.$queryRaw<GroupRow[]>(Prisma.sql`SELECT ${GROUP_SELECT} FROM groups g WHERE g.id = ${id}::uuid`);
    const row = rows[0];
    if (!row) return null;
    const members = await this.db.tx.groupMember.findMany({
      where: { group_id: id },
      include: { user: { select: { id: true, display_name: true, employee_id: true, status: true } } },
      orderBy: [{ user: { display_name: 'asc' } }, { user_id: 'asc' }],
    });
    return {
      ...toGroup(row),
      members: members.map((m) => ({
        user: { id: m.user.id, display_name: m.user.display_name, employee_id: m.user.employee_id?.trim() ?? null },
        status: m.user.status,
        added_at: m.added_at,
        ends_on: m.ends_on ? m.ends_on.toISOString().slice(0, 10) : null,
      })),
    };
  }

  async get(auth: AuthContext, id: string): Promise<GroupDetailDto> {
    await this.access.requireModuleView(auth, 'admin.groups');
    const d = await this.detail(id);
    if (!d) throw problems.notFound();
    return d;
  }

  /**
   * POST /groups (0143, idm_group_create): groups.create for all regions and step-up; members also need groups.edit for all regions and go through
   * idm_group_add_member (nobody adds themselves, no pending member, the post-state ceiling). Atomic: one refused member refuses the whole create.
   */
  async create(auth: AuthContext, raw: unknown): Promise<GroupDetailDto> {
    const body = parse(createSchema, raw);
    await this.access.requireAdmin('groups', 'create');
    const members = [...new Set(body.member_ids ?? [])];
    if (members.length > 0) await this.access.requireAdmin('groups', 'edit');
    if (members.includes(auth.user.id)) throw new ProblemException(403, 'self_beneficiary', { detail: 'You cannot add yourself to a group.' });
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>`
      SELECT idm_group_create(${body.name}::text, ${body.description ?? null}::text, ${members}::uuid[], ${body.reason}::text)::text AS id`;
    await this.db.tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
    const id = rows[0]!.id;
    this.states.invalidate(...members);
    await this.syslog.write('info', 'group_created', { group: id, members: members.length }, auth.user.id);
    const d = await this.detail(id);
    if (!d) throw new ProblemException(500, 'internal_error', {});
    return d;
  }

  /**
   * Item 251: PATCH /groups/{id} — rename, describe or deactivate through the existing
   * idm_group_save door (the contract named a non-existent idm_group_update). Step-up and
   * If-Match on the content version; deactivating the System Admins group is refused with
   * 409 last_admin before anything is written.
   */
  async update(auth: AuthContext, groupId: string, ifMatch: string | undefined, raw: unknown): Promise<GroupDetailDto> {
    const body = parse(updateSchema, raw);
    await this.access.requireAdmin('groups', 'edit');
    await this.stepUp.require(auth);
    const current = await this.detail(groupId);
    if (!current) throw problems.notFound();
    checkIfMatch(ifMatch, current.version);
    if (current.is_system_admins && body.is_active === false) {
      throw new ProblemException(409, 'last_admin', { detail: 'The System Admins group cannot be deactivated: at least one active System Admin must remain.' });
    }
    await this.db.tx.$executeRaw`
      SELECT idm_group_save(${groupId}::uuid, ${body.name ?? current.name}::text,
        ${body.description !== undefined ? body.description : current.description}::text,
        ${body.is_active ?? current.is_active}::boolean, ${body.reason}::text)`;
    await this.db.tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
    this.states.invalidate(...current.members.map((m) => m.user.id));
    await this.syslog.write('info', 'group_updated', { group: groupId, is_active: body.is_active ?? current.is_active }, auth.user.id);
    const d = await this.detail(groupId);
    if (!d) throw new ProblemException(500, 'internal_error', {});
    return d;
  }

  /** One user at a time inside a savepoint: a refusal for one user does not undo the others. */
  async addMembers(auth: AuthContext, groupId: string, raw: unknown): Promise<BulkResultDto> {
    const body = parse(addSchema, raw);
    await this.access.requireAdmin('groups', 'edit');
    await this.stepUp.require(auth);
    if (!uuidSchema.safeParse(groupId).success || !(await this.groupExists(groupId))) throw problems.notFound();

    const result: BulkResultDto = { bulk_action_id: randomUUID(), done: [], skipped: [], failed: [] };
    for (const userId of [...new Set(body.user_ids)]) {
      const u = await this.db.tx.user.findUnique({ where: { id: userId }, select: { status: true } });
      if (!u) {
        result.failed.push({ ref: userId, code: 'not_found', message: 'No such user.' });
        continue;
      }
      if (u.status === 'pending_assignment') {
        result.failed.push({ ref: userId, code: 'pending_assignment', message: 'A pending user cannot join a group.' });
        continue;
      }
      const member = await this.db.tx.groupMember.findUnique({ where: { group_id_user_id: { group_id: groupId, user_id: userId } } });
      if (member) {
        result.skipped.push({ ref: userId, code: 'already_assigned', message: 'Already a member.' });
        continue;
      }
      await this.db.tx.$executeRaw`SAVEPOINT bulk_item`;
      try {
        await this.db.tx.$executeRaw`SELECT idm_group_add_member(${groupId}::uuid, ${userId}::uuid, ${body.reason}::text)`;
        await this.db.tx.$executeRaw`RELEASE SAVEPOINT bulk_item`;
        result.done.push({ id: userId });
      } catch (e) {
        await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT bulk_item`;
        const p = mapDbError(e);
        if (!p) throw e;
        result.failed.push({ ref: userId, code: p.code, message: p.opts.detail });
      }
    }
    this.states.invalidate(...result.done.map((d) => d.id));
    return result;
  }

  async removeMember(auth: AuthContext, groupId: string, userId: string, rawReason: unknown): Promise<void> {
    await this.access.requireAdmin('groups', 'edit');
    const parsedReason = reasonSchema.safeParse(rawReason);
    if (!parsedReason.success) throw problems.validation([{ path: '/reason', code: 'invalid', message: 'reason is required (3 to 1000 characters).' }]);
    const reason = parsedReason.data;
    await this.stepUp.require(auth);
    if (!uuidSchema.safeParse(groupId).success || !uuidSchema.safeParse(userId).success || !(await this.groupExists(groupId))) throw problems.notFound();
    const member = await this.db.tx.groupMember.findUnique({ where: { group_id_user_id: { group_id: groupId, user_id: userId } } });
    if (!member) throw problems.notFound('That user is not a member of the group.');
    await this.db.tx.$executeRaw`SELECT idm_group_remove_member(${groupId}::uuid, ${userId}::uuid, ${reason}::text)`;
    // The last-admin rule is a deferred constraint; check it now so the answer is 409 last_admin and nothing is committed.
    await this.db.tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
    this.states.invalidate(userId);
    await this.syslog.write('info', 'group_member_removed', { group: groupId, user: userId }, auth.user.id);
  }

  /** Item 15: the optional end date of a membership; it drives the end reminder only and removes nobody. */
  async setMemberEnd(auth: AuthContext, groupId: string, userId: string, raw: unknown): Promise<void> {
    const body = parse(endSchema, raw);
    await this.access.requireAdmin('groups', 'edit');
    await this.stepUp.require(auth);
    if (!uuidSchema.safeParse(groupId).success || !uuidSchema.safeParse(userId).success || !(await this.groupExists(groupId))) throw problems.notFound();
    const member = await this.db.tx.groupMember.findUnique({ where: { group_id_user_id: { group_id: groupId, user_id: userId } } });
    if (!member) throw problems.notFound('That user is not a member of the group.');
    if (body.ends_on !== null) {
      const today = (await this.db.tx.$queryRaw<{ d: string }[]>`SELECT cal_today()::text AS d`)[0]?.d ?? '';
      if (Number.isNaN(Date.parse(body.ends_on)) || body.ends_on < today) throw problems.validation([{ path: '/ends_on', code: 'must_be_future', message: 'The end date cannot be in the past.' }]);
    }
    await this.db.tx.$executeRaw`SELECT idm_group_set_member_end(${groupId}::uuid, ${userId}::uuid, ${body.ends_on}::date, ${body.reason}::text)`;
    await this.syslog.write('info', 'group_member_end_set', { group: groupId, user: userId }, auth.user.id);
  }

  private async groupExists(id: string): Promise<boolean> {
    return (await this.db.tx.group.count({ where: { id } })) > 0;
  }
}
