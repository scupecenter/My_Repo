import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { DbCallService } from '../db/db-call.service';
import { AccessService } from '../access/access.service';
import { z } from 'zod';

export const stateKindColoursSchema = z.object({
  colours: z.partialRecord(
    z.enum([
      'open',
      'progress',
      'waiting',
      'done',
      'late',
      'rejected',
      'neutral',
      'lock',
      'pmo_on_track',
      'pmo_at_risk',
      'pmo_late',
      'pmo_gate_pass',
      'pmo_gate_conditional',
      'pmo_gate_kill',
      'pmo_risk_low',
      'pmo_risk_medium',
      'pmo_risk_high',
      'pmo_risk_critical',
    ]),
    z
      .string()
      .regex(/^#[0-9A-Fa-f]{6}$/)
      .nullable(),
  ),
  reason: z.string().min(2).max(200),
  version: z.number().int().nonnegative(),
});

/** State-kind colour overrides (L4-4, m-12, m-13, P4-4): the state_kinds.colours setting (99996).
 * Read: any signed-in user (state chips are drawn on every screen). Save: System Admin (the SQL
 * function enforces it) through the admin.settings edit right, with reason + step-up + If-Match. */
@Injectable()
export class StateKindColoursService {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
  ) {}

  async get() {
    const rows = await this.db.rows<{ json: unknown }>(Prisma.sql`
      SELECT public.state_kind_colours_json() AS json`);
    return rows[0]?.json;
  }

  async save(input: z.infer<typeof stateKindColoursSchema>) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const rows = await this.db.rows<{ json: unknown }>(Prisma.sql`
      SELECT public.admin_save_state_kind_colours(
        ${JSON.stringify(input.colours)}::jsonb, ${input.reason}::text, ${input.version}::int) AS json`);
    return rows[0]?.json;
  }
}
