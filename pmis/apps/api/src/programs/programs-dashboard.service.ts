import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parse, uuidSchema } from '../common/zod';
import { DbCallService } from '../db/db-call.service';
import { programEscalationSchema, programUnlinkSchema } from './programs-dashboard.schema';

type Json = Record<string, unknown>;

/**
 * MRG-05 programme dashboard scope: thin doors over
 * 202612312410_programs_dashboard_scope. All figures and every
 * permission decision come from the definer doors
 * (programs_portfolio_json / program_dashboard_json /
 * program_scope_json / program_steering_escalate /
 * program_project_detach), which check program_can() per programme;
 * this service adds only the module-view gate and input shape.
 */
@Injectable()
export class ProgramsDashboardService {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
  ) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    const rows = await this.db.guardedRows<{ j: Json }>(sql);
    return rows[0]!.j;
  }

  /** GET /programs/portfolio — leadership view, projects counted once. */
  async portfolioView(auth: AuthContext): Promise<Json> {
    await this.access.requireAnyModuleView(auth, ['dashboard', 'reports']);
    return this.door(Prisma.sql`SELECT programs_portfolio_json(${auth.user.id}::uuid) AS j`);
  }

  /** GET /programs/:id/dashboard — refused outside the caller's programme. */
  async dashboard(auth: AuthContext, id: string): Promise<Json> {
    await this.access.requireAnyModuleView(auth, ['dashboard', 'reports']);
    return this.door(Prisma.sql`
      SELECT program_dashboard_json(${parse(uuidSchema, id)}::uuid, ${auth.user.id}::uuid) AS j`);
  }

  /** GET /programs/:id/platform-scope — the one scope descriptor. */
  async platformScope(auth: AuthContext, id: string): Promise<Json> {
    await this.access.requireAnyModuleView(auth, ['dashboard', 'reports']);
    return this.door(Prisma.sql`
      SELECT program_scope_json(${parse(uuidSchema, id)}::uuid, ${auth.user.id}::uuid) AS j`);
  }

  /** POST /programs/:id/escalations — steering, stamped scope_type='program'. */
  async escalate(auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    await this.access.requireAnyModuleView(auth, ['dashboard', 'reports']);
    const b = parse(programEscalationSchema, raw);
    const { reason, ...body } = b;
    return this.door(Prisma.sql`
      SELECT program_steering_escalate(${parse(uuidSchema, id)}::uuid,
        ${JSON.stringify(body)}::jsonb, ${reason}::text) AS j`);
  }

  /** POST /programs/:id/projects/:projectId/unlink — link row only. */
  async unlink(auth: AuthContext, id: string, projectId: string, raw: unknown): Promise<Json> {
    await this.access.requireAnyModuleView(auth, ['dashboard', 'reports']);
    const b = parse(programUnlinkSchema, raw);
    return this.door(Prisma.sql`
      SELECT program_project_detach(${parse(uuidSchema, id)}::uuid,
        ${parse(uuidSchema, projectId)}::uuid, ${b.reason}::text) AS j`);
  }
}
