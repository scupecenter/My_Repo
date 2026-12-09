import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { mapDbError } from "../common/db-errors";
import { parseIfMatch } from "../common/etag";
import { ProblemException, problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { evalRule } from "../documents/rules";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface DefRow {
  id: string;
  code: string;
  label_en: string;
  label_ar: string | null;
  entity: string;
  source: string;
  filter: unknown;
  sort_order: number;
  is_active: boolean;
  version: number;
}

/**
 * C11 (contract 0.15.9584, migration 9584): admin-defined rollup fields. A definition is a count of the tasks or the snags
 * of a site that match a filter in the shared rule language (ADR 0009 section 7). The value is computed at read, never
 * stored; the field is read-only and never enters the milestone, gate or Project Status weight calculations.
 * The definitions are written only through admin_save_rollup_field (the same gate as the custom-field door).
 */
@Injectable()
export class RollupFieldsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private dto(r: DefRow) {
    return {
      id: r.id,
      code: r.code,
      label_en: r.label_en,
      label_ar: r.label_ar,
      entity: r.entity,
      source: r.source,
      ...(r.filter ? { filter: r.filter } : {}),
      sort_order: r.sort_order,
      is_active: r.is_active,
      version: r.version,
    };
  }

  private async isAdmin(): Promise<boolean> {
    const r = await this.db.tx.$queryRaw<{ ok: boolean | null }[]>(
      Prisma.sql`SELECT site_master_col_can_admin() AS ok`,
    );
    return r[0]?.ok === true;
  }

  /** GET /rollup-fields: the active definitions; an admin (or the fields delegate) adds `include_inactive=true` for all. */
  async list(_auth: AuthContext, raw: Record<string, unknown>) {
    const q = parse(
      z.object({ include_inactive: z.enum(["true", "false"]).optional() }).strict(),
      raw,
    );
    const admin = await this.isAdmin();
    const inactive = q.include_inactive === "true";
    if (inactive && !admin)
      throw problems.forbidden(
        "action_forbidden",
        "Only a System Admin, or a delegate of the custom fields for all regions, reads the inactive fields.",
      );
    const rows = await this.db.tx.$queryRaw<DefRow[]>(Prisma.sql`
      SELECT r.id::text AS id, r.code, r.label_en, r.label_ar, r.entity, r.source, r.filter, r.sort_order, r.is_active, r.version
      FROM rollup_field_definitions r
      WHERE ${!inactive} = false OR r.is_active
      ORDER BY r.sort_order, r.code`);
    return { items: rows.map((r) => this.dto(r)) };
  }

  /** GET /rollup-fields/{id} */
  async one(_auth: AuthContext, id: string) {
    if (!UUID.test(id)) throw problems.notFound();
    const admin = await this.isAdmin();
    const rows = await this.db.tx.$queryRaw<DefRow[]>(Prisma.sql`
      SELECT r.id::text AS id, r.code, r.label_en, r.label_ar, r.entity, r.source, r.filter, r.sort_order, r.is_active, r.version
      FROM rollup_field_definitions r WHERE r.id = ${id}::uuid AND (r.is_active OR ${admin})`);
    if (!rows[0]) throw problems.notFound();
    return this.dto(rows[0]);
  }

  private async requireAdmin(): Promise<void> {
    if (!(await this.isAdmin()))
      throw problems.forbidden(
        "action_forbidden",
        "Only a System Admin, or a delegate of the custom fields for all regions, changes the rollup fields.",
      );
  }

  /** The body as the door wants it: the reason split off. */
  private input(raw: unknown, creating: boolean): { reason: string; body: Record<string, unknown> } {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      throw problems.validation([{ path: "/", code: "invalid", message: "An object." }]);
    const { reason, ...body } = raw as Record<string, unknown>;
    if (typeof reason !== "string" || reason.trim().length < 3)
      throw problems.validation([{ path: "/reason", code: "required", message: "A reason of at least 3 characters." }]);
    if (!creating && Object.keys(body).length < 1)
      throw problems.validation([{ path: "/", code: "invalid", message: "Send at least one field to change." }]);
    return { reason: reason.trim(), body };
  }

  private async door(id: string | null, body: Record<string, unknown>, reason: string, version: number | null): Promise<string> {
    await this.db.tx.$executeRaw`SAVEPOINT rf_save`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: { id: string } | null }[]>(
        Prisma.sql`SELECT admin_save_rollup_field(${id}::uuid, ${JSON.stringify(body)}::jsonb, ${reason}::text, ${version}::integer) AS r`,
      );
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT rf_save`;
      return rows[0]!.r!.id;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT rf_save`;
      throw p;
    }
  }

  /** POST /rollup-fields */
  async create(auth: AuthContext, raw: unknown) {
    await this.requireAdmin();
    await this.stepUp.require(auth);
    const { reason, body } = this.input(raw, true);
    const id = await this.door(null, body, reason, null);
    return this.one(auth, id);
  }

  /** PATCH /rollup-fields/{id} (If-Match required). Never deletes: is_active=false hides the field. */
  async update(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown) {
    if (!UUID.test(id)) throw problems.notFound();
    await this.requireAdmin();
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const { reason, body } = this.input(raw, false);
    await this.door(id, body, reason, version);
    return this.one(auth, id);
  }

  /** GET /sites/{site_id}/rollup-fields: the computed values of the active fields for one site (sites view in its region). */
  async values(auth: AuthContext, siteId: string) {
    if (!UUID.test(siteId)) throw problems.notFound();
    const regions = await this.access.regions("sites", "view");
    const site = await this.db.tx.$queryRaw<{ region_id: number }[]>(
      Prisma.sql`SELECT region_id FROM sites WHERE id = ${siteId}::uuid`,
    );
    if (!site[0] || (regions !== null && !regions.includes(site[0].region_id)))
      throw problems.notFound();
    const defs = await this.db.tx.$queryRaw<DefRow[]>(Prisma.sql`
      SELECT r.id::text AS id, r.code, r.label_en, r.label_ar, r.entity, r.source, r.filter, r.sort_order, r.is_active, r.version
      FROM rollup_field_definitions r WHERE r.is_active ORDER BY r.sort_order, r.code`);
    const bySource = new Map<string, Record<string, unknown>[]>();
    const values = await Promise.all(
      defs.map(async (d) => {
        let rows = bySource.get(d.source);
        if (!rows) {
          const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown>[] }[]>(
            Prisma.sql`SELECT rollup_source_rows(${siteId}::uuid, ${d.source}::text) AS j`,
          );
          rows = r[0]?.j ?? [];
          bySource.set(d.source, rows);
        }
        const value = d.filter
          ? rows.filter((row) => evalRule(d.filter, { ...row, scenario: (row.site as Record<string, unknown>)?.delivery_scenario }) === true).length
          : rows.length;
        return { code: d.code, label_en: d.label_en, label_ar: d.label_ar, source: d.source, value };
      }),
    );
    return { items: values };
  }
}
