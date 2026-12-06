import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { trainingAssignmentPutSchema } from "./training-assignment.schema";

interface TaJson {
  warn: boolean;
  block: boolean;
  required_types: string[];
  available_types: { code: string; label_en: string; label_ar: string }[];
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * G-8 (contract 0.15.2001): the setting training.assignment, the training check before a task is handed to a person (warn on by default, block OFF by default, required
 * training types). Any signed-in user reads it; the write goes through admin_save_training_assignment (admin.settings edit for all regions, reason, If-Match, audited).
 * The check itself (training_gaps) is unchanged.
 */
@Injectable()
export class TrainingAssignmentService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async dto(j: TaJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return {
      version: j.version,
      warn: j.warn,
      block: j.block,
      required_types: j.required_types,
      available_types: j.available_types,
      updated_at: j.updated_at,
      updated_by,
    };
  }

  /** GET /settings/training-assignment */
  async get(_auth: AuthContext) {
    void _auth;
    const r = await this.db.tx.$queryRaw<{ j: TaJson }[]>`SELECT training_assignment_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/training-assignment */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(trainingAssignmentPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: TaJson }[]>(Prisma.sql`
      SELECT admin_save_training_assignment(${b.warn}::boolean, ${b.block}::boolean, ${b.required_types}::text[], ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}
