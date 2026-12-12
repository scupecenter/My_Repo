import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { oneParam, Query } from '../common/query';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { MODULES } from '../permissions/catalogue';
import { accountStatus } from '../workflow/task-view.service';

const reason = z.string().trim().min(3).max(1000);
const code = z.string().trim().min(1).max(60);

const patchSchema = z.object({
  workflow_version: z.number().int().min(1).optional(),
  stage_levels: z.array(z.object({ stage_code: code, approval_levels: z.number().int().refine((n) => n === 2, 'The number of levels is fixed at 2: L1 Data Entry and L2 Data Reviewer & Approver.') }).strict()).max(100).optional(),
  cells: z.array(z.object({
    stage_code: code,
    task_code: code.nullish(),
    level: z.number().int().min(1).max(3),
    region_id: z.number().int().min(1).max(99).nullish(),
    rule: z.enum(['any_one', 'all_members']),
    assignees: z.array(z.object({ kind: z.enum(['user', 'role', 'group']), ref_id: z.guid() }).strict()).max(100),
  }).strict()).max(300).optional(),
  reason,
}).strict().refine((b) => (b.stage_levels?.length ?? 0) + (b.cells?.length ?? 0) > 0, { message: 'Change at least one cell or level count.', path: [] });

interface UserRefDto { id: string; display_name: string; employee_id: string | null }
interface AssigneeDto {
  kind: 'user' | 'role' | 'group'; ref_id: string; label: string; employee_id: string | null;
  user_id?: string; account_status?: 'active' | 'deactivated' | 'deleted'; member_count?: number;
}
interface CellDto {
  id: string; stage_code: string; task_code: string | null; level: number; level_kind: 'entry' | 'review' | 'approve'; level_code: 'L1' | 'L2'; used: boolean; region_id: number | null;
  rule: 'any_one' | 'all_members'; assignees: AssigneeDto[]; skip_preview: UserRef[]; updated_at: Date | null;
}
type UserRef = UserRefDto;
interface SkipCaseDto {
  task_code: string | null; user: UserRefDto; from_level_kind: 'entry' | 'review'; from_level_code: 'L1' | 'L2'; skipped_level_kinds: ('review' | 'approve')[]; skipped_level_codes: 'L2'[]; self_approval: boolean; region_ids: number[];
}
/** Who holds what in the row's default cells: L1 only, L2 only, or both (a person holding both approves their own submission, B5). */
export interface HolderDto { kind: 'user' | 'role' | 'group'; ref_id: string; label: string; employee_id: string | null; levels: ('L1' | 'L2')[]; both: boolean }
export interface MatrixRowDto {
  kind: 'stage' | 'register' | 'dismantle'; register_key: string | null; code: string; name_en: string; name_ar: string | null; approval_levels: number;
  used_levels: number[]; holders: HolderDto[]; region_ids_with_cells: number[]; task_counts?: { not_submitted: number; in_flight: number };
  preview: { single_level: boolean; skips: SkipCaseDto[] }; cells: CellDto[];
}
export type CoverageStatus = 'ok' | 'empty' | 'no_active_holder';
export interface MatrixCoverageRow {
  kind: string; code: string; name_en: string; name_ar: string | null; module: string; gaps: number;
  cells: { region_id: number; level_code: 'L1' | 'L2'; source: 'region' | 'default' | 'none'; assignees: number; holders: number; status: CoverageStatus }[];
}
export interface MatrixCoverageDto {
  workflow_version: number; as_of: string; regions: { id: number; code: string; name_en: string; name_ar: string | null }[];
  summary: { cells: number; ok: number; empty: number; no_active_holder: number; coverage_percent: number };
  gate: { enabled: boolean; min_percent: number; block_publish: boolean; passing: boolean }; rows: MatrixCoverageRow[];
  /** 0702 (L8): modules with registers and no permission grant in any profile, so nobody can open them until an admin grants them. */
  modules_without_grants: { module_key: string; name_en: string; registers: { register_key: string; name_en: string; name_ar: string | null }[] }[];
}
interface CoverageSqlRow { kind: string; code: string; name_en: string; name_ar: string | null; module: string; ord: number; region_id: number; level: number; source: 'region' | 'default' | 'none'; assignees: number; holders: number }
export interface MatrixDto { workflow_version: number; version: number; stages: MatrixRowDto[] }

interface BaseRow { key: string; stage_id: string | null; code: string; kind: 'stage' | 'register' | 'dismantle'; name_en: string; name_ar: string | null; approval_levels: number }
interface CellRow {
  id: string; stage_id: string | null; register_key: string | null; task_code: string | null; level: number; rule: 'any_one' | 'all_members'; region_id: number | null; updated_at: Date | null;
}
interface AssigneeRow {
  cell_id: string; kind: 'user' | 'role' | 'group'; ref_id: string; label: string; employee_id: string | null; status: string | null; deleted: boolean | null; member_count: bigint | null;
}
interface PreviewRow { o_row: string; o_task: string | null; o_region: number; o_user: string; o_from: 'entry' | 'review'; o_skipped: ('review' | 'approve')[]; o_final: boolean }

const LEVEL_KIND = ['entry', 'review', 'approve'] as const;
/** Two fixed levels (owner decision 2026-11-01, converted in 0050): L1 is cell level 1 and L2 is cell level 3. Cell level 2 (the old review cell) is retired and only kept for history. */
export const usedLevels = (): number[] => [1, 3];

/** The people, roles and groups named in the default L1 cell (level 1) and the default L2 cell (level 3), each with the levels they hold. */
function holdersOf(defaults: CellRow[], byCell: Map<string, AssigneeDto[]>): HolderDto[] {
  const out = new Map<string, HolderDto>();
  for (const [level, code] of [[1, 'L1'], [3, 'L2']] as const) {
    const cell = defaults.find((c) => c.level === level);
    for (const a of cell ? (byCell.get(cell.id) ?? []) : []) {
      const k = `${a.kind}:${a.ref_id}`;
      const h = out.get(k) ?? { kind: a.kind, ref_id: a.ref_id, label: a.label, employee_id: a.employee_id, levels: [], both: false };
      h.levels.push(code);
      h.both = h.levels.length === 2;
      out.set(k, h);
    }
  }
  return [...out.values()];
}

/** Responsibility Matrix (contract tag `matrix`, P1-BE-12): reads follow the caller's regions; the only writer is the SECURITY DEFINER function matrix_save. */
@Injectable()
export class MatrixService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  /** View on the matrix screen, or the right to edit it (a delegate of matrix.edit needs no profile). */
  private async requireRead(auth: AuthContext): Promise<void> {
    if (await this.access.hasGrant(auth, 'admin.matrix', 'view')) return;
    if (await this.access.isAdmin('matrix', 'edit')) return;
    throw new ProblemException(403, 'module_forbidden', { detail: 'You cannot use the Responsibility Matrix.' });
  }

  private async workflowOf(requested: number | undefined): Promise<{ id: string; version: number } | undefined> {
    const rows = requested
      ? await this.db.tx.$queryRaw<{ id: string; version: number }[]>(Prisma.sql`SELECT id::text AS id, version FROM workflow_definitions WHERE version = ${requested}::int`)
      : await this.db.tx.$queryRaw<{ id: string; version: number }[]>(Prisma.sql`SELECT id::text AS id, version FROM workflow_definitions WHERE id = active_workflow_id()`);
    return rows[0];
  }

  /** GET /matrix */
  async get(auth: AuthContext, q: Query): Promise<MatrixDto> {
    await this.requireRead(auth);
    const wv = oneParam(q, 'workflow_version');
    const rg = oneParam(q, 'region_id');
    if (wv !== undefined && !/^[1-9][0-9]{0,8}$/.test(wv)) throw problems.validation([{ path: '/workflow_version', code: 'invalid', message: 'workflow_version is a positive integer.' }]);
    let region: number | undefined;
    if (rg !== undefined) {
      region = /^[0-9]{1,3}$/.test(rg) ? Number(rg) : NaN;
      const ok = Number.isInteger(region) && (await this.db.tx.$queryRaw<{ id: number }[]>(Prisma.sql`SELECT id FROM regions WHERE id = ${region}::int`)).length > 0;
      if (!ok) throw problems.validation([{ path: '/region_id', code: 'invalid', message: 'Unknown region.' }]);
    }
    const wf = await this.workflowOf(wv ? Number(wv) : undefined);
    if (!wf) throw problems.notFound('The workflow version does not exist.');
    return this.read(wf, region);
  }

  private async read(wf: { id: string; version: number }, region: number | undefined): Promise<MatrixDto> {
    const tx = this.db.tx;
    const stages = await tx.$queryRaw<BaseRow[]>(Prisma.sql`
      SELECT 'S:' || s.id::text AS key, s.id::text AS stage_id, s.code, 'stage' AS kind, s.name_en, s.name_ar, s.approval_levels
      FROM stage_definitions s WHERE s.workflow_id = ${wf.id}::uuid AND s.is_active ORDER BY s.seq`);
    const registers = await tx.$queryRaw<BaseRow[]>(Prisma.sql`
      SELECT 'R:' || m.register_key AS key, NULL::text AS stage_id, m.register_key AS code, m.kind, m.name_en, m.name_ar, m.approval_levels
      FROM register_definitions m WHERE m.is_active ORDER BY (m.kind = 'dismantle'), m.sort_order, m.register_key COLLATE "C"`);
    const bases = [...stages, ...registers];

    const cells = await tx.$queryRaw<CellRow[]>(Prisma.sql`
      SELECT c.id::text AS id, c.stage_id::text AS stage_id, c.register_key, td.code AS task_code, c.level, c.rule::text AS rule, c.region_id, c.updated_at
      FROM matrix_cells c
      LEFT JOIN task_definitions td ON td.id = c.task_def_id
      WHERE (c.stage_id IN (SELECT id FROM stage_definitions WHERE workflow_id = ${wf.id}::uuid) OR c.register_key IS NOT NULL)
        AND (c.region_id IS NULL ${region !== undefined ? Prisma.sql`OR c.region_id = ${region}::int` : Prisma.empty})
      ORDER BY c.level, (td.code IS NOT NULL), (c.region_id IS NOT NULL), td.code COLLATE "C", c.region_id, c.id`);
    const regional = await tx.$queryRaw<{ key: string; regions: number[] }[]>(Prisma.sql`
      SELECT CASE WHEN c.register_key IS NOT NULL THEN 'R:' || c.register_key ELSE 'S:' || c.stage_id::text END AS key, array_agg(DISTINCT c.region_id ORDER BY c.region_id) AS regions
      FROM matrix_cells c WHERE c.region_id IS NOT NULL GROUP BY 1`);
    const ids = cells.map((c) => c.id);
    const assignees = ids.length
      ? await tx.$queryRaw<AssigneeRow[]>(Prisma.sql`
          SELECT a.cell_id::text AS cell_id, a.kind::text AS kind, a.ref_id::text AS ref_id, coalesce(u.display_name, ro.name_en, g.name, '') AS label,
                 u.employee_id, u.status::text AS status, (u.deleted_at IS NOT NULL) AS deleted,
                 CASE a.kind
                   WHEN 'role' THEN (SELECT count(DISTINCT ua.user_id) FROM user_role_assignments ua WHERE ua.role_id = a.ref_id AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now()))
                   WHEN 'group' THEN (SELECT count(*) FROM group_members gm WHERE gm.group_id = a.ref_id)
                 END AS member_count
          FROM matrix_cell_assignees a
          LEFT JOIN users u ON a.kind = 'user' AND u.id = a.ref_id
          LEFT JOIN roles ro ON a.kind = 'role' AND ro.id = a.ref_id
          LEFT JOIN groups g ON a.kind = 'group' AND g.id = a.ref_id
          WHERE a.cell_id = ANY(${ids}::uuid[]) ORDER BY coalesce(u.display_name, ro.name_en, g.name, '') COLLATE "C", a.ref_id`)
      : [];
    const preview = await tx.$queryRaw<PreviewRow[]>(Prisma.sql`
      SELECT o_row, o_task, o_region, o_user::text AS o_user, o_from, o_skipped, o_final FROM matrix_preview(${wf.version}::int) ORDER BY o_row COLLATE "C", o_task COLLATE "C" NULLS FIRST, o_region, o_user`);
    const userIds = [...new Set(preview.map((p) => p.o_user))];
    const users = userIds.length
      ? await tx.$queryRaw<{ id: string; display_name: string; employee_id: string | null }[]>(Prisma.sql`
          SELECT id::text AS id, display_name, employee_id FROM users WHERE id = ANY(${userIds}::uuid[])`)
      : [];
    const userRef = new Map<string, UserRefDto>(users.map((u) => [u.id, { id: u.id, display_name: u.display_name, employee_id: u.employee_id?.trim() ?? null }]));
    const counts = await tx.$queryRaw<{ stage_id: string; not_submitted: bigint; in_flight: bigint }[]>(Prisma.sql`
      SELECT td.stage_id::text AS stage_id,
             count(*) FILTER (WHERE ti.path_frozen_at IS NULL AND td.approval_levels IS NULL) AS not_submitted,
             count(*) FILTER (WHERE ti.path_frozen_at IS NOT NULL) AS in_flight
      FROM task_instances ti JOIN task_definitions td ON td.id = ti.task_def_id
      WHERE td.workflow_id = ${wf.id}::uuid AND ti.state NOT IN ('approved', 'na', 'skipped')
      GROUP BY td.stage_id`);

    const byCell = new Map<string, AssigneeDto[]>();
    for (const a of assignees) {
      const dto: AssigneeDto = { kind: a.kind, ref_id: a.ref_id, label: a.label, employee_id: a.kind === 'user' ? (a.employee_id?.trim() ?? null) : null };
      if (a.kind === 'user') {
        dto.user_id = a.ref_id;
        dto.account_status = accountStatus(a.status, a.deleted);
      } else {
        dto.member_count = Number(a.member_count ?? 0);
      }
      const list = byCell.get(a.cell_id) ?? [];
      list.push(dto);
      byCell.set(a.cell_id, list);
    }

    const rows: MatrixRowDto[] = bases.map((b) => {
      const mine = cells.filter((c) => (b.stage_id ? c.stage_id === b.stage_id : c.register_key === b.code));
      const pv = preview.filter((p) => p.o_row === b.code); // stage codes are upper case, register keys lower case: a code names one row
      const skips = new Map<string, SkipCaseDto>();
      for (const p of pv) {
        const u = userRef.get(p.o_user);
        if (!u) continue;
        const key = [p.o_task ?? '', p.o_user, p.o_from, p.o_skipped.join('>'), p.o_final].join('|');
        const e = skips.get(key) ?? { task_code: p.o_task, user: u, from_level_kind: p.o_from, from_level_code: 'L1' as const, skipped_level_kinds: p.o_skipped, skipped_level_codes: p.o_skipped.map(() => 'L2' as const), self_approval: p.o_final, region_ids: [] };
        e.region_ids.push(p.o_region);
        skips.set(key, e);
      }
      const skipCases = [...skips.values()];
      const defaults = mine.filter((c) => c.task_code === null && c.region_id === null);
      const others = mine.filter((c) => !(c.task_code === null && c.region_id === null));
      const used = usedLevels();
      const toCell = (c: CellRow): CellDto => {
        const kind = LEVEL_KIND[c.level - 1] ?? 'approve';
        const sp = new Map<string, UserRefDto>();
        for (const s of skipCases) {
          if (s.task_code === c.task_code && s.from_level_kind === kind && (c.region_id === null || s.region_ids.includes(c.region_id))) sp.set(s.user.id, s.user);
        }
        return {
          id: c.id, stage_code: b.code, task_code: c.task_code, level: c.level, level_kind: kind, level_code: c.level === 1 ? 'L1' : 'L2', used: used.includes(c.level), region_id: c.region_id, rule: c.rule,
          assignees: byCell.get(c.id) ?? [], skip_preview: [...sp.values()], updated_at: c.updated_at,
        };
      };
      const row: MatrixRowDto = {
        kind: b.kind, register_key: b.kind === 'stage' ? null : b.code, code: b.code, name_en: b.name_en, name_ar: b.name_ar, approval_levels: b.approval_levels,
        used_levels: used, holders: holdersOf(defaults, byCell), region_ids_with_cells: regional.find((r) => r.key === b.key)?.regions ?? [],
        preview: { single_level: b.approval_levels === 1, skips: skipCases },
        cells: [...defaults, ...others].map(toCell),
      };
      if (b.stage_id) {
        const n = counts.find((c) => c.stage_id === b.stage_id);
        row.task_counts = { not_submitted: Number(n?.not_submitted ?? 0), in_flight: Number(n?.in_flight ?? 0) };
      }
      return row;
    });

    const rev = await tx.$queryRaw<{ revision: number }[]>(Prisma.sql`SELECT revision FROM matrix_state WHERE id`);
    return { workflow_version: wf.version, version: rev[0]?.revision ?? 1, stages: rows };
  }

  /** PATCH /matrix (step-up, If-Match, reason) */
  async patch(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<MatrixDto> {
    await this.access.requireAdmin('matrix', 'edit');
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(patchSchema, raw);

    const dupLevels = new Set<string>();
    const errors: { path: string; code: string; message: string }[] = [];
    (b.stage_levels ?? []).forEach((l, i) => {
      if (dupLevels.has(l.stage_code)) errors.push({ path: `/stage_levels/${i}/stage_code`, code: 'duplicate', message: 'This row appears twice.' });
      dupLevels.add(l.stage_code);
    });
    const dupCells = new Set<string>();
    (b.cells ?? []).forEach((c, i) => {
      const k = [c.stage_code, c.task_code ?? '', c.level, c.region_id ?? ''].join('|');
      if (dupCells.has(k)) errors.push({ path: `/cells/${i}`, code: 'duplicate', message: 'This cell appears twice.' });
      dupCells.add(k);
    });
    if (errors.length > 0) throw problems.validation(errors);

    const wf = await this.workflowOf(b.workflow_version);
    if (!wf) {
      if (b.workflow_version) throw problems.validation([{ path: '/workflow_version', code: 'unknown_version', message: 'No such workflow version.' }]);
      throw problems.notFound('There is no published workflow version.');
    }
    const levels = (b.stage_levels ?? []).map((l) => ({ code: l.stage_code, approval_levels: l.approval_levels }));
    const cells = (b.cells ?? []).map((c) => ({
      code: c.stage_code, task_code: c.task_code ?? null, level: c.level, region_id: c.region_id ?? null, rule: c.rule, assignees: c.assignees,
    }));
    await this.db.tx.$queryRaw(Prisma.sql`
      SELECT matrix_save(${wf.version}::int, ${version}::int, ${JSON.stringify(levels)}::jsonb, ${JSON.stringify(cells)}::jsonb, ${b.reason}::text)`);
    return this.read(wf, undefined);
  }

  /** DELETE /matrix/cells/{cell_id} (step-up, If-Match, reason as a query parameter): deletes a region or task override cell; the row default applies again (Q86). */
  async deleteCell(auth: AuthContext, rawId: string, ifMatch: string | undefined, q: Query): Promise<MatrixDto> {
    await this.access.requireAdmin('matrix', 'edit');
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const why = parse(reason, oneParam(q, 'reason') ?? '');
    const id = z.guid().safeParse(rawId);
    if (!id.success) throw problems.notFound('No such matrix cell.');
    const wf = await this.workflowOf(undefined);
    if (!wf) throw problems.notFound('There is no published workflow version.');
    await this.db.tx.$queryRaw(Prisma.sql`SELECT matrix_delete_cell(${version}::int, ${id.data}::uuid, ${why}::text)`);
    return this.read(wf, undefined);
  }

  /**
   * GET /matrix/coverage (0.15.94): which cells of the active workflow have nobody to act. Read only. For every stage row and register row, every region and
   * both levels (L1, L2), the cell that decides is found as the engine finds it (region cell before the default cell, `wf_cell` and `reg_cell_row`), and the
   * people it reaches are counted as `wf_eligible` counts them: named active users, active roles through current assignments with enough level, the region and
   * the module of the row, and members of active groups. `empty` = the deciding cell has no assignee or there is no cell; `no_active_holder` = it names
   * someone but nobody active can act. System Admin or a delegate of the matrix (the counts read assignments of every region).
   */
  async coverage(auth: AuthContext, q: Query): Promise<MatrixCoverageDto> {
    void auth;
    if (!(await this.access.isAdmin('matrix', 'view')) && !(await this.access.isAdmin('matrix', 'edit'))) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'A System Admin or a delegate of the Responsibility Matrix is needed.' });
    }
    return this.coverageFor(oneParam(q, 'workflow_version'));
  }

  /** The coverage computation itself (no caller gate): the publish door and the gate settings read it too. */
  async coverageFor(wv: string | undefined): Promise<MatrixCoverageDto> {
    if (wv !== undefined && !/^[1-9][0-9]{0,8}$/.test(wv)) throw problems.validation([{ path: '/workflow_version', code: 'invalid', message: 'workflow_version is a positive integer.' }]);
    const wf = await this.workflowOf(wv ? Number(wv) : undefined);
    if (!wf) throw problems.notFound('The workflow version does not exist.');
    const tx = this.db.tx;
    const regions = await tx.$queryRaw<{ id: number; code: string; name_en: string; name_ar: string | null }[]>(Prisma.sql`SELECT id, code, name_en, name_ar FROM regions ORDER BY id`);
    const rows = await tx.$queryRaw<CoverageSqlRow[]>(Prisma.sql`
      WITH rw AS (
        SELECT s.id AS stage_id, NULL::text AS register_key, s.code, 'stage' AS kind, s.name_en, s.name_ar, 'sites' AS module, s.seq AS ord
        FROM stage_definitions s WHERE s.workflow_id = ${wf.id}::uuid AND s.is_active
        UNION ALL
        SELECT NULL::uuid, m.register_key, m.register_key, m.kind, m.name_en, m.name_ar, m.module_key, 1000 + m.sort_order
        FROM register_definitions m WHERE m.is_active AND m.enabled
      ), lv AS (SELECT 1 AS level, 'entry' AS need UNION ALL SELECT 3, 'approve'),
      g AS (
        SELECT rw.*, r.id AS region_id, lv.level, lv.need,
          (SELECT c.id FROM matrix_cells c
            WHERE c.level = lv.level AND c.task_def_id IS NULL AND c.retired_at IS NULL AND (c.region_id IS NULL OR c.region_id = r.id)
              AND ((rw.stage_id IS NOT NULL AND c.stage_id = rw.stage_id) OR (rw.register_key IS NOT NULL AND c.register_key = rw.register_key))
            ORDER BY (c.region_id IS NOT NULL) DESC, c.id LIMIT 1) AS cell_id
        FROM rw CROSS JOIN regions r CROSS JOIN lv
      )
      SELECT g.kind, g.code, g.name_en, g.name_ar, g.module, g.ord, g.region_id, g.level,
        CASE WHEN g.cell_id IS NULL THEN 'none' WHEN c.region_id IS NULL THEN 'default' ELSE 'region' END AS source,
        coalesce((SELECT count(*) FROM matrix_cell_assignees a WHERE a.cell_id = g.cell_id), 0)::int AS assignees,
        (SELECT count(DISTINCT x.uid) FROM (
          SELECT a.ref_id AS uid FROM matrix_cell_assignees a JOIN users u ON u.id = a.ref_id AND u.deleted_at IS NULL AND u.status::text = 'active'
            WHERE a.cell_id = g.cell_id AND a.kind = 'user'
          UNION ALL
          SELECT ua.user_id FROM matrix_cell_assignees a
            JOIN roles ro ON ro.id = a.ref_id AND ro.is_active AND ro.can_hold_matrix_levels
            JOIN user_role_assignments ua ON ua.role_id = ro.id AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now())
            JOIN users u ON u.id = ua.user_id AND u.deleted_at IS NULL AND u.status::text = 'active'
            WHERE a.cell_id = g.cell_id AND a.kind = 'role' AND ua.permission_level >= g.need::"PermissionLevel"
              AND (ua.all_regions OR EXISTS (SELECT 1 FROM user_role_assignment_regions rr WHERE rr.assignment_id = ua.id AND rr.region_id = g.region_id))
              AND (ua.all_modules OR EXISTS (SELECT 1 FROM user_role_assignment_modules mm WHERE mm.assignment_id = ua.id AND mm.module_key = g.module))
          UNION ALL
          SELECT gm.user_id FROM matrix_cell_assignees a
            JOIN groups gr ON gr.id = a.ref_id AND gr.is_active
            JOIN group_members gm ON gm.group_id = gr.id
            JOIN users u ON u.id = gm.user_id AND u.deleted_at IS NULL AND u.status::text = 'active'
            WHERE a.cell_id = g.cell_id AND a.kind = 'group'
        ) x)::int AS holders
      FROM g LEFT JOIN matrix_cells c ON c.id = g.cell_id
      ORDER BY g.ord, g.code COLLATE "C", g.region_id, g.level`);
    const byRow = new Map<string, MatrixCoverageRow>();
    const summary = { cells: 0, ok: 0, empty: 0, no_active_holder: 0, coverage_percent: 0 };
    for (const r of rows) {
      const key = `${r.kind}:${r.code}`;
      const row = byRow.get(key) ?? { kind: r.kind, code: r.code, name_en: r.name_en, name_ar: r.name_ar, module: r.module, gaps: 0, cells: [] };
      const status: CoverageStatus = r.assignees === 0 ? 'empty' : r.holders === 0 ? 'no_active_holder' : 'ok';
      row.cells.push({ region_id: r.region_id, level_code: r.level === 1 ? 'L1' : 'L2', source: r.source, assignees: r.assignees, holders: r.holders, status });
      if (status !== 'ok') row.gaps += 1;
      summary.cells += 1;
      summary[status] += 1;
      byRow.set(key, row);
    }
    summary.coverage_percent = summary.cells === 0 ? 100 : Math.round((summary.ok / summary.cells) * 1000) / 10;
    const gateRow = await tx.$queryRaw<{ value: { enabled?: boolean; min_percent?: number; block_publish?: boolean } }[]>(
      Prisma.sql`SELECT value FROM settings WHERE key = 'matrix.coverage_gate'`);
    const gv = gateRow[0]?.value ?? {};
    const gate = {
      enabled: gv.enabled === true,
      min_percent: typeof gv.min_percent === 'number' ? gv.min_percent : 100,
      block_publish: gv.block_publish === true,
      passing: summary.empty === 0 && summary.coverage_percent >= (typeof gv.min_percent === 'number' ? gv.min_percent : 100),
    };
    const bare = (await tx.$queryRaw<{ j: { module_key: string; registers: { register_key: string; name_en: string; name_ar: string | null }[] }[] }[]>(Prisma.sql`SELECT modules_without_grants_json() AS j`))[0]!.j;
    const modules_without_grants = bare.map((m) => ({ module_key: m.module_key, name_en: MODULES.find((x) => x.key === m.module_key)?.name_en ?? m.module_key, registers: m.registers }));
    return { workflow_version: wf.version, as_of: new Date().toISOString(), regions, summary, gate, rows: [...byRow.values()], modules_without_grants };
  }

  /** GET /matrix/coverage-gate: the gate setting with the current coverage, for Settings > Workflow > Matrix coverage. */
  async coverageGate(auth: AuthContext) {
    if (!(await this.access.isAdmin('matrix', 'view')) && !(await this.access.isAdmin('matrix', 'edit'))) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'A System Admin or a delegate of the Responsibility Matrix is needed.' });
    }
    const c = await this.coverageFor(undefined);
    return { gate: c.gate, summary: c.summary, can_edit: await this.access.isAdmin('settings', 'edit') };
  }

  /** PUT /matrix/coverage-gate: settings admin + reason + step-up; audited. Off by default (9177 seed). */
  async setCoverageGate(auth: AuthContext, raw: unknown) {
    const b = parse(z.object({
      enabled: z.boolean(), min_percent: z.number().min(0).max(100), block_publish: z.boolean(), reason,
    }).strict(), raw);
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    const before = (await this.db.tx.$queryRaw<{ value: unknown }[]>(
      Prisma.sql`SELECT value FROM settings WHERE key = 'matrix.coverage_gate'`))[0]?.value ?? null;
    const value = { enabled: b.enabled, min_percent: b.min_percent, block_publish: b.block_publish };
    await this.db.tx.$executeRaw(Prisma.sql`
      INSERT INTO settings (key, value, description, updated_at, updated_by)
      VALUES ('matrix.coverage_gate', ${JSON.stringify(value)}::jsonb,
              'Responsibility Matrix coverage gate {enabled, min_percent, block_publish}: OFF by default.',
              now(), ${auth.user.id}::uuid)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`);
    await this.db.tx.$executeRaw(Prisma.sql`
      INSERT INTO audit_log (action, entity_type, entity_id, before, after, reason, actor_id)
      VALUES ('matrix_coverage_gate_update', 'setting', 'matrix.coverage_gate',
              ${JSON.stringify(before)}::jsonb, ${JSON.stringify(value)}::jsonb, ${b.reason}::text, ${auth.user.id}::uuid)`);
    return this.coverageGate(auth);
  }

  /**
   * Publish enforcement: when the gate is enabled with block_publish and the version being published
   * does not pass (empty cells, or coverage below min_percent), publishing is refused with 409.
   * Gate off (the default) changes nothing.
   */
  async assertPublishGate(version: number): Promise<void> {
    const c = await this.coverageFor(String(version));
    if (c.gate.enabled && c.gate.block_publish && !c.gate.passing) {
      throw new ProblemException(409, 'invalid_transition', {
        detail: `Matrix coverage gate: coverage is ${c.summary.coverage_percent}% (${c.summary.empty} empty cells), below the required ${c.gate.min_percent}% with no empty cells. Fill the Responsibility Matrix cells or turn the gate off in Settings before publishing.`,
        errors: [{ path: '/matrix_coverage_gate', code: 'coverage_below_gate', message: `${c.summary.coverage_percent}% < ${c.gate.min_percent}% or empty cells remain.` }],
      });
    }
  }

  /** GET /matrix/levels (FR-7 phase 1, migration 1167): the one read model of the approval levels; the function checks the admin gate itself. */
  async levelOverview(): Promise<Record<string, unknown>> {
    await this.db.tx.$executeRaw`SAVEPOINT matrix_levels`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(Prisma.sql`SELECT level_engine_overview() AS r`);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT matrix_levels`;
      return (rows[0] as { r: Record<string, unknown> }).r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT matrix_levels`;
      throw p;
    }
  }

  /**
   * GET /matrix/simulate (0.15.100): "who approves?" for a site and a stage task or a register. Read only and admin only (`matrix_simulate`, migration 0252):
   * for L1 and L2 the cell that decides, its rule, the active people who would hold the level and how they reach it, and, when nobody holds it, the people
   * who could act through the admin path (System Admins and delegates that cover the module and the region). Changes nothing and writes nothing.
   */
  async simulate(q: Query): Promise<Record<string, unknown>> {
    const site = oneParam(q, 'site_id'), kind = oneParam(q, 'kind'), code = oneParam(q, 'code');
    const errs: { path: string; code: string; message: string }[] = [];
    if (!site || !/^[0-9a-fA-F-]{36}$/.test(site)) errs.push({ path: '/site_id', code: 'invalid', message: 'A site id is required.' });
    if (kind !== 'task' && kind !== 'register') errs.push({ path: '/kind', code: 'invalid', message: 'kind is task or register.' });
    if (!code || code.length > 60) errs.push({ path: '/code', code: 'invalid', message: 'The task code or the register key is required.' });
    if (errs.length) throw problems.validation(errs);
    await this.db.tx.$executeRaw`SAVEPOINT matrix_sim`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(Prisma.sql`SELECT matrix_simulate(${site}::uuid, ${kind}::text, ${code}::text) AS r`);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT matrix_sim`;
      return (rows[0] as { r: Record<string, unknown> }).r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT matrix_sim`;
      throw p;
    }
  }
}
