import { Injectable } from '@nestjs/common';
import type { ProfileUiPrefs } from '../settings/ui-prefs';
import { Prisma } from '../generated/prisma/client';
import { contentVersion } from '../common/etag';
import { DbService } from '../db/db.service';

export interface PickerItem {
  id: string;
  display_name: string;
  employee_id: string | null;
}

/** 8072: a presence snapshot attached to user refs in connect surfaces while the door is on (absent while it is off). */
interface PresenceRef { status: string; message: string | null; last_active_at?: string | null }

export interface UserRef { id: string; display_name: string; employee_id: string | null; presence?: PresenceRef }
export interface DepartmentRef { id: string; code: string; name_en: string; name_ar: string | null }
export interface GroupRef { id: string; name: string; is_system_admins: boolean }

export interface UserDto extends UserRef {
  email: string;
  status: string;
  locale: string;
  theme: string;
  /** 0130: the stored personal UI design; null = the organization default. */
  ui_brand: 'current' | 'sapphire' | 'executive' | 'field' | 'obsidian' | 'sahara' | 'carbon' | null;
  /** 0130: the design the user sees (ui_effective_brand). */
  brand: 'current' | 'sapphire' | 'executive' | 'field' | 'obsidian' | 'sahara' | 'carbon';
  /** 0241: the stored personal appearance choices; {} = the organization defaults. 0197: may carry the key `sidebar` (the personal side menu). */
  ui_prefs: ProfileUiPrefs;
  /** 0241: the appearance the user sees (ui_effective_prefs: own choices, else the organization defaults). */
  appearance: Record<string, string>;
  is_break_glass: boolean;
  phone: string | null;
  local_sign_in: boolean;
  must_change_password: boolean;
  /** Two-factor (0.5.0): off, pending_enrolment (on, not set up yet) or on. */
  two_factor: 'off' | 'pending_enrolment' | 'on';
  /** 0.6.0: end of the outstanding one-time enrolment code (past = expired), null when none. Never the code. */
  two_factor_enrol_code_expires_at: Date | null;
  /** 0.9.2: an admin enforces two-factor (turned it on, or marked it); the user cannot turn it off. False while it is off. */
  two_factor_enforced: boolean;
  /** 0143: an MFA exemption is in force (the "MFA exempt" badge); detail via GET /users/{id}/mfa-exemption. */
  mfa_exempt: boolean;
  /** 0143: end of the exemption in force; null while exempt = until revoked, and null when not exempt. */
  mfa_exempt_until: Date | null;
  manager: UserRef | null;
  department: DepartmentRef | null;
  last_login_at: Date | null;
  created_at: Date;
  version: number;
  deleted_at: Date | null;
  deleted_by: UserRef | null;
  delete_reason: string | null;
}

export interface PurgedUserDto {
  id: string;
  display_name: string;
  purged_at: Date;
  purged_by: UserRef | null;
  purge_reason: string | null;
  deleted_at: Date | null;
  delete_reason: string | null;
  /** Masked copy of what was released: e-mail (first letter and domain), employee ID, phone (last two digits). */
  identifiers: { email: string | null; employee_id: string | null; phone: string | null };
}

interface UserDbRow {
  id: string;
  email: string;
  display_name: string;
  employee_id: string | null;
  phone: string | null;
  status: string;
  locale: string;
  theme: string;
  ui_brand: string | null;
  brand: string;
  ui_prefs: ProfileUiPrefs;
  appearance: Record<string, string>;
  is_break_glass: boolean;
  last_login_at: Date | null;
  created_at: Date;
  version: string;
  local_sign_in: boolean;
  must_change: boolean;
  tf_required: boolean;
  tf_enrolled: boolean;
  tf_code_expires_at: Date | null;
  tf_enforced: boolean;
  mfa_exempt: boolean | null;
  mfa_exempt_until: Date | null;
  manager_id: string | null;
  manager_name: string | null;
  manager_employee_id: string | null;
  dept_id: string | null;
  dept_code: string | null;
  dept_name_en: string | null;
  dept_name_ar: string | null;
  deleted_at: Date | null;
  delete_reason: string | null;
  deleted_by_id: string | null;
  deleted_by_name: string | null;
  deleted_by_employee_id: string | null;
}

/**
 * Columns of the contract's User. local_sign_in and must_change_password come from auth_local_lookup (sham_app cannot read
 * local_credentials). `version` is the microsecond epoch of users.updated_at: an integer that changes with every write to the row.
 */
const USER_SELECT = Prisma.sql`u.id::text AS id, u.email, u.display_name, trim(u.employee_id) AS employee_id, u.phone, u.status::text AS status,
  u.locale, u.theme, u.ui_brand, ui_effective_brand(u.ui_brand) AS brand,
  u.ui_prefs, ui_effective_prefs(u.ui_prefs) AS appearance,
  u.is_break_glass, u.last_login_at, u.created_at,
  (extract(epoch FROM u.updated_at) * 1000000)::bigint::text AS version,
  (l.user_id IS NOT NULL) AS local_sign_in, coalesce(l.must_change, false) AS must_change, tf.required AS tf_required, tf.enrolled AS tf_enrolled, auth_totp_enrol_code_state(u.id) AS tf_code_expires_at, auth_totp_enforced(u.id) AS tf_enforced,
  coalesce(mx.exempt, false) AS mfa_exempt, mx.until AS mfa_exempt_until,
  m.id::text AS manager_id, m.display_name AS manager_name, trim(m.employee_id) AS manager_employee_id,
  dp.id::text AS dept_id, dp.code AS dept_code, dp.name_en AS dept_name_en, dp.name_ar AS dept_name_ar,
  u.deleted_at, u.delete_reason, dby.id::text AS deleted_by_id, dby.display_name AS deleted_by_name, trim(dby.employee_id) AS deleted_by_employee_id`;
const USER_JOINS = Prisma.sql`LEFT JOIN LATERAL auth_local_lookup(u.email) l ON true
  LEFT JOIN LATERAL auth_totp_state(u.id) tf ON true
  LEFT JOIN LATERAL idm_mfa_exemption_state(u.id) mx ON true
  LEFT JOIN users m ON m.id = u.manager_id LEFT JOIN departments dp ON dp.id = u.department_id
  LEFT JOIN users dby ON dby.id = u.deleted_by`;
const USER_FROM = Prisma.sql`FROM users u ${USER_JOINS}`;

const toUserDto = (r: UserDbRow): UserDto => ({
  id: r.id,
  display_name: r.display_name,
  employee_id: r.employee_id,
  email: r.email,
  status: r.status,
  locale: r.locale,
  theme: r.theme,
  ui_brand: r.ui_brand as UserDto['ui_brand'],
  brand: r.brand as UserDto['brand'],
  ui_prefs: r.ui_prefs ?? {},
  appearance: r.appearance ?? {},
  is_break_glass: r.is_break_glass,
  phone: r.phone,
  local_sign_in: r.local_sign_in,
  must_change_password: r.must_change,
  two_factor: !r.tf_required ? 'off' : r.tf_enrolled ? 'on' : 'pending_enrolment',
  two_factor_enrol_code_expires_at: r.tf_required && !r.tf_enrolled ? r.tf_code_expires_at : null,
  two_factor_enforced: r.tf_enforced === true,
  mfa_exempt: r.mfa_exempt === true,
  mfa_exempt_until: r.mfa_exempt === true ? r.mfa_exempt_until : null,
  manager: r.manager_id ? { id: r.manager_id, display_name: r.manager_name ?? '', employee_id: r.manager_employee_id } : null,
  department: r.dept_id ? { id: r.dept_id, code: r.dept_code ?? '', name_en: r.dept_name_en ?? '', name_ar: r.dept_name_ar } : null,
  last_login_at: r.last_login_at,
  created_at: r.created_at,
  version: Number(r.version),
  deleted_at: r.deleted_at,
  deleted_by: r.deleted_by_id ? { id: r.deleted_by_id, display_name: r.deleted_by_name ?? '', employee_id: r.deleted_by_employee_id } : null,
  delete_reason: r.delete_reason,
});

export interface AssignmentDto {
  id: string;
  user: UserRef;
  role: { id: string; code: string; name_en: string; name_ar: string | null };
  permission_level: string;
  team: string;
  region_ids: 'all' | number[];
  module_keys: 'all' | string[];
  /** Project scope (12312): 'all' = explicit delegated portfolio authority, a list = those projects only, [] = none (fail closed). */
  project_ids: 'all' | string[];
  /** Projects the person is a member of (12312): authority is membership AND scoped assignment, so Settings previews the intersection before saving. */
  member_project_ids: string[];
  profile_ids: string[];
  is_primary: boolean;
  valid_from: Date;
  valid_to: Date | null;
  is_active_now: boolean;
  assigned_by?: UserRef;
  assigned_at: Date;
  version: number;
}

export const ASSIGNMENT_INCLUDE = {
  role: true,
  regions: true,
  modules: true,
  projects: true,
  UserRoleAssignmentProfile: true,
  assigner: { select: { id: true, display_name: true, employee_id: true } },
  user: { select: { id: true, display_name: true, employee_id: true } },
} satisfies Prisma.UserRoleAssignmentInclude;

export type AssignmentRow = Prisma.UserRoleAssignmentGetPayload<{ include: typeof ASSIGNMENT_INCLUDE }>;

/**
 * Assignments have no version column: the version is an integer derived from everything an edit can change, so
 * bulk-update and bulk-end detect a row that changed since it was read (If-Match style, per item).
 */
export function assignmentVersion(a: AssignmentRow): number {
  return contentVersion([
    a.permission_level, a.team, a.valid_from.toISOString(), a.valid_to?.toISOString() ?? null, a.all_regions, a.all_modules, a.is_primary,
    a.all_projects, a.projects.map((x) => x.project_id).sort(),
    a.regions.map((r) => r.region_id).sort((x, y) => x - y), a.modules.map((m) => m.module_key).sort(),
    a.UserRoleAssignmentProfile.map((p) => p.profile_id).sort(),
  ]);
}

export function toAssignmentDto(a: AssignmentRow, now: Date, memberProjectIds: string[] = []): AssignmentDto {
  return {
    id: a.id,
    user: { id: a.user.id, display_name: a.user.display_name, employee_id: a.user.employee_id?.trim() ?? null },
    role: { id: a.role.id, code: a.role.code, name_en: a.role.name_en, name_ar: a.role.name_ar },
    permission_level: a.permission_level,
    team: a.team,
    region_ids: a.all_regions ? 'all' : a.regions.map((r) => r.region_id).sort((x, y) => x - y),
    module_keys: a.all_modules ? 'all' : a.modules.map((m) => m.module_key).sort(),
    project_ids: a.all_projects ? 'all' : a.projects.map((x) => x.project_id).sort(),
    member_project_ids: [...memberProjectIds].sort((a, b) => a.localeCompare(b)),
    profile_ids: a.UserRoleAssignmentProfile.map((p) => p.profile_id).sort(),
    is_primary: a.is_primary,
    valid_from: a.valid_from,
    valid_to: a.valid_to,
    is_active_now: a.valid_from <= now && (a.valid_to === null || a.valid_to > now),
    assigned_by: a.assigner ? { id: a.assigner.id, display_name: a.assigner.display_name, employee_id: a.assigner.employee_id?.trim() ?? null } : undefined,
    assigned_at: a.assigned_at,
    version: assignmentVersion(a),
  };
}

export interface UserFilter {
  /** The compiled + Filter tree of the screen `users` (over the alias `u`), or null. */
  adv?: Prisma.Sql | null;
  q?: string;
  status?: string;
  roleId?: string;
  regionId?: number;
  groupId?: string;
  /** true: only soft-deleted users (GET /users/deleted); otherwise soft-deleted users are left out. */
  deleted?: boolean;
}

@Injectable()
export class UsersRepo {
  constructor(private readonly db: DbService) {}

  /** A user by id. A permanently deleted user (migration 0089, a tombstone kept only for history) is never found: every admin action on it answers 404. */
  async find(id: string): Promise<UserDto | null> {
    const rows = await this.db.tx.$queryRaw<UserDbRow[]>(Prisma.sql`SELECT ${USER_SELECT} ${USER_FROM} WHERE u.id = ${id}::uuid AND u.purged_at IS NULL`);
    return rows[0] ? toUserDto(rows[0]) : null;
  }

  /** The tombstone of a permanently deleted user (0089): name and the masked identifiers only. */
  async findPurged(id: string): Promise<PurgedUserDto | null> {
    const rows = await this.db.tx.$queryRaw<{ id: string; display_name: string; purged_at: Date; purge_reason: string | null; purged_identifiers: Record<string, string | null> | null;
      by_id: string | null; by_name: string | null; by_emp: string | null; deleted_at: Date | null; delete_reason: string | null }[]>(Prisma.sql`
      SELECT u.id::text AS id, u.display_name, u.purged_at, u.purge_reason, u.purged_identifiers, u.deleted_at, u.delete_reason,
             b.id::text AS by_id, b.display_name AS by_name, trim(b.employee_id) AS by_emp
        FROM users u LEFT JOIN users b ON b.id = u.purged_by WHERE u.id = ${id}::uuid AND u.purged_at IS NOT NULL`);
    const r = rows[0];
    if (!r) return null;
    return {
      id: r.id, display_name: r.display_name, purged_at: r.purged_at, purge_reason: r.purge_reason,
      purged_by: r.by_id ? { id: r.by_id, display_name: r.by_name ?? '', employee_id: r.by_emp } : null,
      deleted_at: r.deleted_at, delete_reason: r.delete_reason,
      identifiers: { email: r.purged_identifiers?.email ?? null, employee_id: r.purged_identifiers?.employee_id ?? null, phone: r.purged_identifiers?.phone ?? null },
    };
  }

  /** Why a soft-deleted user cannot be restored right now: another live account holds the e-mail, employee ID or phone (0089). null = restorable. */
  async restoreBlockers(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db.tx.$queryRaw<{ id: string; reason: string }[]>(Prisma.sql`
      SELECT u.id::text AS id, CASE
          WHEN EXISTS (SELECT 1 FROM users o WHERE o.id <> u.id AND lower(o.email) = lower(u.email)) THEN 'email_in_use'
          WHEN u.employee_id IS NOT NULL AND EXISTS (SELECT 1 FROM users o WHERE o.id <> u.id AND o.employee_id = u.employee_id) THEN 'employee_id_in_use'
          WHEN u.phone IS NOT NULL AND EXISTS (SELECT 1 FROM users o WHERE o.id <> u.id AND o.phone = u.phone) THEN 'phone_in_use'
        END AS reason
        FROM users u WHERE u.id = ANY(${ids}::uuid[])`);
    return new Map(rows.filter((r) => r.reason !== null).map((r) => [r.id, r.reason]));
  }

  async list(filter: UserFilter, limit: number, after: [string, string] | null, like: string | null): Promise<{ rows: UserDto[]; total: number }> {
    // Soft-deleted users (B14) are listed only by listDeleted.
    // Permanently deleted users (0089) are tombstones kept for history: they are listed nowhere.
    const where: Prisma.Sql[] = [filter.deleted ? Prisma.sql`u.deleted_at IS NOT NULL AND u.purged_at IS NULL` : Prisma.sql`u.deleted_at IS NULL`];
    // The pattern arrives normalised (search_norm, by the caller, as global search does): match the indexed search text so the
    // users_search_trgm GIN index (0098) serves the filter, and the phone with the same normalisation (users_phone_search_trgm, 8614).
    // LIKE, not ILIKE: both sides are already normalised to lower case.
    if (like) where.push(Prisma.sql`(search_user_text(u.display_name, u.email, u.employee_id) LIKE ${like} OR search_norm(u.phone) LIKE ${like})`);
    if (filter.status) where.push(Prisma.sql`u.status = ${filter.status}::"UserStatus"`);
    if (filter.groupId) where.push(Prisma.sql`EXISTS (SELECT 1 FROM group_members gm WHERE gm.user_id = u.id AND gm.group_id = ${filter.groupId}::uuid)`);
    if (filter.roleId) {
      where.push(Prisma.sql`EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.user_id = u.id AND a.role_id = ${filter.roleId}::uuid
        AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now()))`);
    }
    if (filter.regionId !== undefined) {
      where.push(Prisma.sql`EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.user_id = u.id AND a.valid_from <= now()
        AND (a.valid_to IS NULL OR a.valid_to > now())
        AND (a.all_regions OR EXISTS (SELECT 1 FROM user_role_assignment_regions r WHERE r.assignment_id = a.id AND r.region_id = ${filter.regionId}::int)))`);
    }
    if (filter.adv) where.push(Prisma.sql`(${filter.adv})`);
    const base = Prisma.join(where, ' AND ');
    const page = after ? Prisma.sql`AND (u.display_name, u.id::text) > (${after[0]}, ${after[1]})` : Prisma.empty;
    // Page the user rows first and join the per-row lookups (sign-in, 2FA, MFA exemption) for that page only: the filters only
    // reference users u (the count below runs on users alone), so the result and the sort are the same, but the cost no longer grows
    // with the total number of users.
    const rows = await this.db.tx.$queryRaw<UserDbRow[]>(Prisma.sql`SELECT ${USER_SELECT}
      FROM (SELECT u.* FROM users u WHERE ${base} ${page} ORDER BY u.display_name, u.id::text LIMIT ${limit + 1}) u
      ${USER_JOINS} ORDER BY u.display_name, u.id::text`);
    const total = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`SELECT count(*) AS n FROM users u WHERE ${base}`);
    return { rows: rows.map(toUserDto), total: Number(total[0]?.n ?? 0) };
  }

  /**
   * Name picker: active users only, id, name and employee ID, at most 20 per page (GET /users/picker). Any signed-in user
   * may call it, so it never matches on email: a substring match would let anyone discover addresses letter by letter.
   */
  async picker(like: string, roleId: string | undefined, after: [string, string] | null): Promise<PickerItem[]> {
    const role = roleId
      ? Prisma.sql`AND EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.user_id = u.id AND a.role_id = ${roleId}::uuid
          AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now()))`
      : Prisma.empty;
    const page = after ? Prisma.sql`AND (u.display_name, u.id::text) > (${after[0]}, ${after[1]})` : Prisma.empty;
    const rows = await this.db.tx.$queryRaw<{ id: string; display_name: string; employee_id: string | null }[]>(Prisma.sql`
      SELECT u.id::text AS id, u.display_name, u.employee_id FROM users u
      WHERE u.status = 'active' AND NOT u.is_break_glass
        AND (u.display_name ILIKE ${like} OR u.employee_id ILIKE ${like}) ${role} ${page}
      ORDER BY u.display_name, u.id::text LIMIT 21`);
    return rows.map((r) => ({ id: r.id, display_name: r.display_name, employee_id: r.employee_id?.trim() ?? null }));
  }

  async groupsOf(userId: string): Promise<GroupRef[]> {
    const rows = await this.db.tx.groupMember.findMany({
      where: { user_id: userId, group: { is_active: true } },
      include: { group: true },
      orderBy: { group: { name: 'asc' } },
    });
    return rows.map((m) => ({ id: m.group.id, name: m.group.name, is_system_admins: m.group.is_system_admins }));
  }

  /** Assignments that have not ended (current and scheduled), primary first; `includeEnded` adds the ended ones. */
  async assignmentsOf(userId: string, includeEnded = false): Promise<AssignmentDto[]> {
    const now = new Date();
    const rows = await this.db.tx.userRoleAssignment.findMany({
      where: { user_id: userId, ...(includeEnded ? {} : { OR: [{ valid_to: null }, { valid_to: { gt: now } }] }) },
      include: ASSIGNMENT_INCLUDE,
      orderBy: [{ is_primary: 'desc' }, { assigned_at: 'asc' }, { id: 'asc' }],
    });
    const members = await this.db.tx.$queryRaw<{ project_id: string }[]>(Prisma.sql`
      SELECT project_id::text AS project_id FROM project_members WHERE user_id = ${userId}::uuid`);
    const memberIds = members.map((m) => m.project_id);
    return rows.map((a) => toAssignmentDto(a, now, memberIds));
  }
}
