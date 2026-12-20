import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { checkIfMatch, contentVersion } from '../common/etag';
import { FieldError, problems, ProblemException } from '../common/problem';
import { boolParam, Query } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { MODULES, TOP_LEVEL_KEYS, rightsFromGrants } from '../permissions/catalogue';
import { customModuleDefs, customModuleKeys } from '../permissions/custom-modules';

const reason = z.string().trim().min(3).max(1000);
/** Role capabilities (migration 0055, Q165): who reads the whole Audit Log, and who reads it as a Team Lead (their modules and regions). */
const ROLE_CAPABILITIES = ['audit_full_reader', 'team_lead'] as const;
const regionId = z.number().int().min(1).max(99);
const regionScope = z.union([z.literal('all'), z.array(regionId).max(99)]);
const moduleScope = z.union([z.literal('all'), z.array(z.string().min(1).max(60)).max(100)]);

const DASHBOARD_TABS = ['pmo', 'cw', 'te'] as const;

const inputSchema = z.object({
  code: z.string().regex(/^[A-Z][A-Z0-9_]{1,40}$/),
  name_en: z.string().trim().min(2).max(200),
  name_ar: z.string().trim().max(200).optional(),
  description_en: z.string().max(2000).optional(),
  description_ar: z.string().max(2000).optional(),
  // Deprecated (owner decision 2026-10-29: roles are flat). Still accepted so an old client keeps working, but only as null.
  parent_role_id: z.guid().nullable().optional(),
  default_profile_id: z.guid().nullable().optional(),
  default_region_ids: regionScope.optional(),
  default_module_keys: moduleScope.optional(),
  can_hold_matrix_levels: z.boolean(),
  reason,
}).strict();

const patchSchema = z.object({
  /** 0500 (D51): the code is editable; the database checks format, uniqueness and the built-in lock, and audits role_code_changed. */
  code: z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,40}$/).optional(),
  name_en: z.string().trim().min(2).max(200).optional(),
  name_ar: z.string().trim().max(200).optional(),
  description_en: z.string().max(2000).optional(),
  description_ar: z.string().max(2000).optional(),
  default_profile_id: z.guid().nullable().optional(),
  default_region_ids: regionScope.optional(),
  default_module_keys: moduleScope.optional(),
  can_hold_matrix_levels: z.boolean().optional(),
  is_active: z.boolean().optional(),
  // 0.12.3 (Q165): managed capabilities; System Admin only, checked again in the database (idm_role_set_capabilities)
  capabilities: z.array(z.enum(ROLE_CAPABILITIES)).max(2).optional(),
  // 0.15.80 (0163): what holders of the role see of the Dashboard; System Admin only, checked again in the database
  dashboard_tabs: z.array(z.enum(DASHBOARD_TABS)).min(1).max(3).optional(),
  hide_messages_inbox: z.boolean().optional(),
  reason,
}).strict();

interface RoleRefDto {
  id: string;
  code: string;
  name_en: string;
  name_ar: string | null;
}

export interface RoleDto extends RoleRefDto {
  description_en: string | null;
  description_ar: string | null;
  default_profile_id: string | null;
  default_region_ids: 'all' | number[];
  default_module_keys: 'all' | string[];
  can_hold_matrix_levels: boolean;
  capabilities: string[];
  dashboard_tabs: string[];
  hide_messages_inbox: boolean;
  is_active: boolean;
  active_assignment_count: number;
  /** Announcements aimed at this role (gap 23). Counted as a use of the role. */
  announcement_count: number;
  version: number;
}

export interface RoleResponsibilityDto {
  module_key: string;
  module_name_en: string;
  actions: string[];
  screens: { key: string; name_en: string }[];
  /** The role that owns this responsibility: the role itself, read from main's roles. */
  owner_role: { id: string; code: string; name_en: string };
}

export interface RoleResponsibilitiesDto {
  role: RoleRefDto;
  default_profile: { id: string; code: string; name_en: string } | null;
  responsibilities: RoleResponsibilityDto[];
  rights: string[];
  capabilities: string[];
  dashboard_tabs: string[];
}

const ROLE_INCLUDE = { default_regions: true, default_modules: true } satisfies Prisma.RoleInclude;
type RoleRow = Prisma.RoleGetPayload<{ include: typeof ROLE_INCLUDE }>;

const ref = (r: { id: string; code: string; name_en: string; name_ar: string | null }): RoleRefDto => ({
  id: r.id, code: r.code, name_en: r.name_en, name_ar: r.name_ar,
});

@Injectable()
export class RolesService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  /** GET /roles: one flat list in the admin's order (sort, then name). There is no main/sub-role nesting. */
  async list(q: Query): Promise<{ items: RoleDto[] }> {
    const includeInactive = boolParam(q, 'include_inactive') ?? false;
    const rows = await this.db.tx.role.findMany({
      where: includeInactive ? {} : { is_active: true },
      include: ROLE_INCLUDE,
      orderBy: [{ sort: 'asc' }, { name_en: 'asc' }, { id: 'asc' }],
    });
    return { items: await this.toDtos(rows) };
  }

  async get(id: string): Promise<RoleDto> {
    const r = await this.find(id);
    if (!r) throw problems.notFound();
    return r;
  }

  /**
   * K-4 (DAY1-18): GET /roles/{id}/responsibilities — every responsibility of the role, each linked to its record
   * and screen. The role's default profile carries the grants; each grant is enriched with the catalogue module
   * (name and screens, custom modules included), so a responsibility is shown where it is used. A role without a
   * default profile carries no responsibilities. N-052 is not here: it is carried by open #759.
   */
  async responsibilities(auth: AuthContext, id: string): Promise<RoleResponsibilitiesDto> {
    await this.access.requireAnyModuleView(auth, ['admin.roles', 'admin.users']);
    const role = await this.find(id);
    if (!role) throw problems.notFound();
    const owner = { id: role.id, code: role.code, name_en: role.name_en };
    const empty: RoleResponsibilitiesDto = { role: ref(role), default_profile: null, responsibilities: [], rights: [], capabilities: role.capabilities, dashboard_tabs: role.dashboard_tabs };
    if (!role.default_profile_id) return empty;
    const profile = await this.db.tx.permissionProfile.findUnique({ where: { id: role.default_profile_id }, select: { id: true, code: true, name_en: true } });
    if (!profile) return empty;
    const grants = await this.db.tx.permissionGrant.findMany({ where: { profile_id: profile.id }, select: { module_key: true, action: true } });
    const custom = await customModuleDefs(this.db, true);
    const byModule = new Map<string, Set<string>>();
    for (const g of grants) {
      const set = byModule.get(g.module_key) ?? new Set<string>();
      set.add(g.action as string);
      byModule.set(g.module_key, set);
    }
    const responsibilities = [...byModule.entries()]
      .map(([key, actions]) => {
        const mod = MODULES.find((m) => m.key === key) ?? custom.find((m) => m.key === key);
        return { module_key: key, module_name_en: mod?.name_en ?? key, actions: [...actions].sort(), screens: mod?.screens ?? [], owner_role: owner };
      })
      .sort((a, b) => a.module_key.localeCompare(b.module_key));
    return {
      role: ref(role),
      default_profile: { id: profile.id, code: profile.code, name_en: profile.name_en },
      responsibilities,
      rights: rightsFromGrants(grants.map((g) => ({ module_key: g.module_key, action: g.action as string }))),
      capabilities: role.capabilities,
      dashboard_tabs: role.dashboard_tabs,
    };
  }

  async create(auth: AuthContext, raw: unknown): Promise<RoleDto> {
    await this.access.requireAdmin('roles', 'create');
    await this.stepUp.require(auth);
    const b = parse(inputSchema, raw);
    await this.checkReferences(b.parent_role_id ?? null, b.default_profile_id ?? null, b.default_module_keys);
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT idm_role_save(NULL::uuid, ${b.code}::text, ${b.name_en}::text, ${b.name_ar ?? null}::text,
      ${b.description_en ?? null}::text, ${b.description_ar ?? null}::text, NULL::uuid, NULL::"TeamKind", ${b.default_profile_id ?? null}::uuid,
      ${b.default_region_ids === 'all'}::boolean, ${b.default_module_keys === 'all'}::boolean, ${b.can_hold_matrix_levels}::boolean, NULL::int, NULL::boolean,
      ${b.reason}::text)::text AS id`);
    const id = rows[0]!.id;
    if (b.default_region_ids !== undefined || b.default_module_keys !== undefined) {
      await this.setDefaults(id, listOf(b.default_region_ids), listOf(b.default_module_keys), b.reason);
    }
    await this.db.tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
    return this.get(id);
  }

  async update(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown): Promise<RoleDto> {
    await this.access.requireAdmin('roles', 'edit');
    if (ifMatch === undefined || ifMatch.trim() === '') checkIfMatch(undefined, ''); // 428 first
    await this.stepUp.require(auth);
    const b = parse(patchSchema, raw);
    if (Object.keys(b).length < 2) throw problems.validation([{ path: '/', code: 'min_properties', message: 'Send at least one field to change, with the reason.' }]);
    const cur = await this.find(id);
    if (!cur) throw problems.notFound();
    checkIfMatch(ifMatch, cur.version);
    const { capabilities, dashboard_tabs, hide_messages_inbox, ...rest } = b;
    if (capabilities !== undefined && !auth.state.isAdmin) {
      throw new ProblemException(403, 'delegate_forbidden', { detail: 'Only a System Admin sets the capabilities of a role (they decide who reads the Audit Log).' });
    }
    if ((dashboard_tabs !== undefined || hide_messages_inbox !== undefined) && !auth.state.isAdmin) {
      throw new ProblemException(403, 'delegate_forbidden', { detail: 'Only a System Admin sets what a role sees of the dashboard and the menu.' });
    }
    if (capabilities !== undefined) {
      await this.db.tx.$queryRaw(Prisma.sql`SELECT idm_role_set_capabilities(${id}::uuid, ${capabilities}::text[], ${b.reason}::text)`);
    }
    if (dashboard_tabs !== undefined || hide_messages_inbox !== undefined) {
      await this.db.tx.$queryRaw(Prisma.sql`SELECT idm_role_set_dashboard_access(${id}::uuid, ${dashboard_tabs ?? cur.dashboard_tabs}::text[],
        ${hide_messages_inbox ?? cur.hide_messages_inbox}::boolean, ${b.reason}::text)`);
    }
    if ((capabilities !== undefined || dashboard_tabs !== undefined || hide_messages_inbox !== undefined) && Object.keys(rest).length < 2) return this.get(id); // only these changed

    if (b.is_active === false && cur.is_active) {
      // current and scheduled assignments both count: a scheduled row would start under an inactive role
      const open = await this.db.tx.userRoleAssignment.count({ where: { role_id: id, OR: [{ valid_to: null }, { valid_to: { gt: new Date() } }] } });
      if (open > 0) {
        throw new ProblemException(409, 'role_in_use', {
          detail: `The role has ${open} assignment(s) that have not ended. End them first; a role is deactivated, never deleted while assigned.`,
        });
      }
    }
    await this.checkReferences(null, b.default_profile_id ?? null, b.default_module_keys);

    const regionsGiven = b.default_region_ids !== undefined;
    const modulesGiven = b.default_module_keys !== undefined;
    const allRegions = regionsGiven ? b.default_region_ids === 'all' : cur.default_region_ids === 'all';
    const allModules = modulesGiven ? b.default_module_keys === 'all' : cur.default_module_keys === 'all';
    // idm_role_save overwrites the optional columns, so every value not in the patch is passed back unchanged.
    await this.db.tx.$executeRaw(Prisma.sql`SELECT idm_role_save(${id}::uuid, ${b.code ?? cur.code}::text, ${b.name_en ?? cur.name_en}::text,
      ${b.name_ar !== undefined ? b.name_ar : cur.name_ar}::text, ${b.description_en !== undefined ? b.description_en : cur.description_en}::text,
      ${b.description_ar !== undefined ? b.description_ar : cur.description_ar}::text, NULL::uuid, NULL::"TeamKind",
      ${b.default_profile_id !== undefined ? b.default_profile_id : cur.default_profile_id}::uuid, ${allRegions}::boolean, ${allModules}::boolean,
      ${b.can_hold_matrix_levels ?? cur.can_hold_matrix_levels}::boolean, NULL::int, ${b.is_active ?? cur.is_active}::boolean, ${b.reason}::text)`);
    if (regionsGiven || modulesGiven) {
      await this.setDefaults(
        id,
        regionsGiven ? listOf(b.default_region_ids) : cur.default_region_ids === 'all' ? [] : cur.default_region_ids,
        modulesGiven ? listOf(b.default_module_keys) : cur.default_module_keys === 'all' ? [] : cur.default_module_keys,
        b.reason,
      );
    }
    await this.db.tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
    return this.get(id);
  }

  /** GET /roles/{id}/impact (12311): what a delete/disable would touch, before the admin confirms. */
  async impact(auth: AuthContext, id: string) {
    await this.access.requireAnyModuleView(auth, ['admin.roles', 'admin.users']);
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT positions_role_impact(${id}::uuid) AS j`);
    return rows[0]!.j;
  }

  /** DELETE /roles/{id} (12311): safe delete only — the database refuses while assigned or referenced; disable via PATCH is_active=false instead. No silent change to an existing assignment. */
  async remove(auth: AuthContext, id: string, raw: unknown): Promise<void> {
    await this.access.requireAdmin('roles', 'delete');
    await this.stepUp.require(auth);
    const b = parse(z.object({ reason }).strict(), raw);
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    await this.db.tx.$executeRaw(Prisma.sql`SELECT idm_role_delete(${id}::uuid, ${b.reason}::text)`);
  }

  private async setDefaults(id: string, regions: number[], modules: string[], why: string): Promise<void> {
    await this.db.tx.$executeRaw(Prisma.sql`SELECT idm_role_set_defaults(${id}::uuid, ${regions}::int[], ${modules}::text[], ${why}::text)`);
  }

  private async checkReferences(parent: string | null, profile: string | null, modules: 'all' | string[] | undefined): Promise<void> {
    const errors: FieldError[] = [];
    if (parent) errors.push({ path: '/parent_role_id', code: 'not_supported', message: 'Roles are flat: a role cannot have a parent role.' });
    if (profile && (await this.db.tx.permissionProfile.count({ where: { id: profile } })) === 0) {
      errors.push({ path: '/default_profile_id', code: 'not_found', message: 'No such permission profile.' });
    }
    if (Array.isArray(modules)) {
      const custom = await customModuleKeys(this.db);
      modules.forEach((m, i) => { if (!TOP_LEVEL_KEYS.has(m) && !custom.has(m)) errors.push({ path: `/default_module_keys/${i}`, code: 'unknown_module', message: `Unknown module ${m}.` }); });
    }
    if (errors.length > 0) throw problems.validation(errors);
  }

  private async find(id: string): Promise<RoleDto | null> {
    if (!uuidSchema.safeParse(id).success) return null;
    const row = await this.db.tx.role.findUnique({ where: { id }, include: ROLE_INCLUDE });
    if (!row) return null;
    return (await this.toDtos([row]))[0] ?? null;
  }

  private async toDtos(rows: RoleRow[]): Promise<RoleDto[]> {
    if (rows.length === 0) return [];
    const counts = await this.db.tx.$queryRaw<{ role_id: string; n: bigint }[]>(Prisma.sql`SELECT role_id::text AS role_id, count(*) AS n FROM user_role_assignments
      WHERE role_id = ANY(${rows.map((r) => r.id)}::uuid[]) AND valid_from <= now() AND (valid_to IS NULL OR valid_to > now()) GROUP BY role_id`);
    const count = new Map(counts.map((c) => [c.role_id, Number(c.n)]));
    const annCounts = await this.db.tx.$queryRaw<{ role_id: string; n: bigint }[]>(Prisma.sql`SELECT target_id::text AS role_id, count(*) AS n FROM announcement_targets
      WHERE kind = 'role' AND target_id = ANY(${rows.map((r) => r.id)}::uuid[]) GROUP BY target_id`);
    const annCount = new Map(annCounts.map((c) => [c.role_id, Number(c.n)]));
    const access = new Map((await this.db.tx.$queryRaw<{ id: string; dashboard_tabs: string[]; hide_messages_inbox: boolean }[]>(Prisma.sql`
      SELECT id::text AS id, dashboard_tabs, hide_messages_inbox FROM roles WHERE id = ANY(${rows.map((r) => r.id)}::uuid[])`)).map((c) => [c.id, c]));
    const caps = new Map((await this.db.tx.$queryRaw<{ id: string; capabilities: string[] }[]>(Prisma.sql`
      SELECT id::text AS id, capabilities FROM roles WHERE id = ANY(${rows.map((r) => r.id)}::uuid[])`)).map((c) => [c.id, [...c.capabilities].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))]));
    return rows.map((r) => {
      const regions = r.default_regions.map((x) => x.region_id).sort((a, b) => a - b);
      const modules = r.default_modules.map((x) => x.module_key).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
      return {
        ...ref(r),
        description_en: r.description_en,
        description_ar: r.description_ar,
        default_profile_id: r.default_profile_id,
        default_region_ids: r.default_all_regions ? 'all' : regions,
        default_module_keys: r.default_all_modules ? 'all' : modules,
        can_hold_matrix_levels: r.can_hold_matrix_levels,
        capabilities: caps.get(r.id) ?? [],
        dashboard_tabs: [...(access.get(r.id)?.dashboard_tabs ?? ['cw', 'pmo', 'te'])].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)),
        hide_messages_inbox: access.get(r.id)?.hide_messages_inbox ?? false,
        is_active: r.is_active,
        active_assignment_count: count.get(r.id) ?? 0,
        announcement_count: annCount.get(r.id) ?? 0,
        version: contentVersion([r.code, r.name_en, r.name_ar, r.description_en, r.description_ar, r.team, r.default_profile_id,
          r.default_all_regions, r.default_all_modules, r.can_hold_matrix_levels, r.sort, r.is_active, regions, modules, caps.get(r.id) ?? [], access.get(r.id)?.dashboard_tabs ?? [], access.get(r.id)?.hide_messages_inbox ?? false]),
      };
    });
  }
}

const listOf = <T>(v: 'all' | T[] | undefined): T[] => (Array.isArray(v) ? v : []);
