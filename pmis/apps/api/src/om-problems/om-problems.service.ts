import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parse } from '../common/zod';
import { DbCallService } from '../db/db-call.service';
import {
  networkChangeSchema, omFaultSchema, omImpactSchema, omMajorSchema, omProblemSchema,
} from './om-problems.schema';

type Json = Record<string, unknown>;

/**
 * FEAT-15: thin doors over 202612312351_om_problem_major_change.
 * Detector, major declaration, impact aggregation, rollback approval
 * gate and window suppression all live in the definer doors; this
 * service adds the module-view gate and input shape only.
 */
@Injectable()
export class OmProblemsService {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
  ) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    const rows = await this.db.guardedRows<{ j: Json }>(sql);
    return rows[0]!.j;
  }

  async list(auth: AuthContext): Promise<Json> {
    await this.access.requireModuleView(auth, 'sites');
    return this.door(Prisma.sql`SELECT om_problems_json() AS j`);
  }

  async saveProblem(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireModuleView(auth, 'sites');
    const { reason, ...body } = parse(omProblemSchema, raw);
    return this.door(Prisma.sql`
      SELECT om_problem_save(${JSON.stringify(body)}::jsonb, ${reason}::text) AS j`);
  }

  async recordFault(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireModuleView(auth, 'sites');
    const { reason, ...body } = parse(omFaultSchema, raw);
    return this.door(Prisma.sql`
      SELECT om_fault_record(${JSON.stringify(body)}::jsonb, ${reason}::text) AS j`);
  }

  async saveMajor(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireModuleView(auth, 'sites');
    const { reason, ...body } = parse(omMajorSchema, raw);
    return this.door(Prisma.sql`
      SELECT om_major_save(${JSON.stringify(body)}::jsonb, ${reason}::text) AS j`);
  }

  async recordImpact(auth: AuthContext, ticketRef: string, raw: unknown): Promise<Json> {
    await this.access.requireModuleView(auth, 'sites');
    const { reason, ...body } = parse(omImpactSchema, raw);
    return this.door(Prisma.sql`
      SELECT om_impact_record(${JSON.stringify({ ...body, ticket_ref: ticketRef })}::jsonb,
        ${reason}::text) AS j`);
  }

  async impact(auth: AuthContext, ticketRef: string): Promise<Json> {
    await this.access.requireModuleView(auth, 'sites');
    return this.door(Prisma.sql`SELECT om_impact_json(${ticketRef}::text) AS j`);
  }

  async saveChange(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireModuleView(auth, 'sites');
    const { reason, ...body } = parse(networkChangeSchema, raw);
    return this.door(Prisma.sql`
      SELECT network_change_save(${JSON.stringify(body)}::jsonb, ${reason}::text) AS j`);
  }

  async kpi(auth: AuthContext): Promise<Json> {
    await this.access.requireModuleView(auth, 'sites');
    return this.door(Prisma.sql`SELECT om_problem_change_kpi_json() AS j`);
  }
}
