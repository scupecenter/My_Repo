import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse, uuidSchema } from '../common/zod';
import { DbCallService } from '../db/db-call.service';
import {
  programAssignmentScopeSchema,
  programCreateSchema,
  programEscalateSchema,
  programProjectSchema,
  programPutSchema,
} from './programs.schema';

type Json = Record<string, unknown>;

/**
 * Programs core (Master item 189, decision 605, migration 202612311200): the optional
 * grouping/oversight layer over projects, completing pmo_programmes (9690)
 * beside portfolios, portfolio-insight and pmo-benefits. Every rule is decided
 * again in the database doors: program-scoped PROGRAM_* positions under FORCE
 * RLS, attach/detach as link-row insert/delete only, target benefits in the
 * existing pmo-benefits register, portfolio totals counting projects once,
 * steering escalation (12340) under the authority_matrix ceiling (12705).
 * Joining a program grants no RLS bypass, hold release, FAC close or
 * contract_owner change.
 */
@Injectable()
export class ProgramsService {
  constructor(private readonly db: DbCallService) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    const rows = await this.db.guardedRows<{ j: Json }>(sql);
    return rows[0]!.j;
  }

  /** GET /programs: the programs this caller may view (their scope, or their portfolios). */
  async list(auth: AuthContext): Promise<Json> {
    return this.door(Prisma.sql`SELECT programs_json(${auth.user.id}::uuid) AS j`);
  }

  /** POST /programs (admin.settings edit, reason, audited). */
  async create(_auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(programCreateSchema, raw);
    return this.door(Prisma.sql`
      SELECT program_save(NULL::uuid, ${b.portfolio_id}::uuid, ${b.code}::text,
        ${b.name_ar ?? null}::text, ${b.name_en}::text,
        ${b.description_ar ?? null}::text, ${b.description_en ?? null}::text,
        ${b.program_manager_id ?? null}::uuid, ${b.sponsor_id ?? null}::uuid,
        ${b.status ?? 'DRAFT'}::text, ${b.start_date ?? null}::date, ${b.end_date ?? null}::date,
        ${b.target_benefits ?? []}::uuid[], ${b.reason}::text, NULL::int) AS j`);
  }

  /** GET /programs/{id} */
  async get(auth: AuthContext, id: string): Promise<Json> {
    return this.door(Prisma.sql`
      SELECT program_json(${parse(uuidSchema, id)}::uuid, ${auth.user.id}::uuid) AS j`);
  }

  /** PUT /programs/{id} (If-Match carries the row_version last read). */
  async update(_auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const version = parseIfMatch(ifMatch);
    const b = parse(programPutSchema, raw);
    return this.door(Prisma.sql`
      SELECT program_save(${parse(uuidSchema, id)}::uuid, ${b.portfolio_id}::uuid, ${b.code}::text,
        ${b.name_ar ?? null}::text, ${b.name_en}::text,
        ${b.description_ar ?? null}::text, ${b.description_en ?? null}::text,
        ${b.program_manager_id ?? null}::uuid, ${b.sponsor_id ?? null}::uuid,
        ${b.status}::text, ${b.start_date ?? null}::date, ${b.end_date ?? null}::date,
        ${b.target_benefits ?? []}::uuid[], ${b.reason}::text, ${version}::int) AS j`);
  }

  /** POST /programs/{id}/projects: attach (program manager or admin). */
  async attach(_auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    const b = parse(programProjectSchema, raw);
    return this.door(Prisma.sql`
      SELECT program_project_attach(${parse(uuidSchema, id)}::uuid, ${b.project_id}::uuid, ${b.reason}::text) AS j`);
  }

  /** POST /programs/{id}/projects/remove: detach removes the link row only. */
  async detach(_auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    const b = parse(programProjectSchema, raw);
    return this.door(Prisma.sql`
      SELECT program_project_detach(${parse(uuidSchema, id)}::uuid, ${b.project_id}::uuid, ${b.reason}::text) AS j`);
  }

  /** GET /programs/{id}/scope: the one descriptor shared services filter by. */
  async scope(auth: AuthContext, id: string): Promise<Json> {
    return this.door(Prisma.sql`
      SELECT program_scope_json(${parse(uuidSchema, id)}::uuid, ${auth.user.id}::uuid) AS j`);
  }

  /** GET /programs/portfolio/{portfolioId}/rollup: projects counted once, double_count 0. */
  async portfolioRollup(auth: AuthContext, portfolioId: string): Promise<Json> {
    return this.door(Prisma.sql`
      SELECT portfolio_program_rollup(${parse(uuidSchema, portfolioId)}::uuid, ${auth.user.id}::uuid) AS j`);
  }

  /** POST /programs/assignment-scope: name the programs one PROGRAM_* assignment covers (admin). */
  async assignmentScope(_auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(programAssignmentScopeSchema, raw);
    return this.door(Prisma.sql`
      SELECT program_assignment_scope_set(${b.assignment_id}::uuid, ${b.program_ids}::uuid[], ${b.reason}::text) AS j`);
  }

  /** POST /programs/{id}/escalate: steering_submit (12340) under authority_matrix (12705). */
  async escalate(_auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    const b = parse(programEscalateSchema, raw);
    return this.door(Prisma.sql`
      SELECT program_escalate(${parse(uuidSchema, id)}::uuid, ${b.committee_id}::uuid,
        ${b.kind}::text, ${b.title}::text, ${b.summary ?? null}::text,
        ${b.amount ?? null}::numeric, ${b.currency ?? null}::text, ${b.reason}::text) AS j`);
  }
}
