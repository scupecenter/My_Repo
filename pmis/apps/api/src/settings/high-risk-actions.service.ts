import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { AccessService } from '../access/access.service';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { highRiskActionDeleteSchema, highRiskActionSchema } from './high-risk-actions.schema';

/**
 * C2-8: the central registry of high-risk actions. The database owns every rule (the doors high_risk_actions_json,
 * admin_set_high_risk_action and admin_delete_high_risk_action, migration 10380): the System Admin door on writes,
 * the per-level countdown defaults, the closed schemas and the audit rows. The service only shapes the call.
 * Reads need view on admin.settings; writes need edit on admin.settings and a System Admin (the door checks the
 * second itself, as the other settings doors do).
 */
@Injectable()
export class HighRiskActionsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    const r = await this.db.tx.$queryRaw<{ j: T }[]>(sql);
    return r[0]!.j;
  }

  /** GET /settings/high-risk-actions (view on admin.settings) */
  async list(auth: AuthContext): Promise<unknown> {
    await this.access.requireAdmin('admin.settings', 'view');
    return this.one(Prisma.sql`SELECT high_risk_actions_json() AS j`);
  }

  /** PUT /settings/high-risk-actions (edit on admin.settings; the door also requires a System Admin) */
  async save(auth: AuthContext, raw: unknown): Promise<unknown> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(highRiskActionSchema, raw);
    return this.one(Prisma.sql`SELECT admin_set_high_risk_action(${b.action_key}::text, ${b.risk_level}::text,
      ${b.countdown_seconds ?? null}::int, ${b.confirm_required ?? null}::boolean, ${b.reason_required ?? null}::boolean,
      ${b.step_up_required ?? null}::boolean, ${b.title_en}::text, ${b.title_ar}::text, ${b.reason}::text) AS j`);
  }

  /** DELETE /settings/high-risk-actions/:action_key?reason= (edit on admin.settings; the door also requires a System Admin) */
  async remove(auth: AuthContext, actionKey: string, reason: string | undefined): Promise<unknown> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(highRiskActionDeleteSchema, { reason });
    return this.one(Prisma.sql`SELECT admin_delete_high_risk_action(${actionKey}::text, ${b.reason}::text) AS j`);
  }
}
