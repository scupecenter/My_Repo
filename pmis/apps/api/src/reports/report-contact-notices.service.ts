import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

/**
 * Company-contact notices (10120, R1-5, #852) on the R1-1 foundation (migration 10000, PR #3920): a notice-only
 * report notice (report name + as-of time + sender note, no figures, no file) to saved company contacts.
 * The settings key reports.company_contacts and its setter are R1-1's (settings-screens service); this service is
 * the send / opt-in / log layer: the database owns the key check, the eligibility, the per-contact loop and the
 * audit rows (report_contact_notice_send), and this service only shapes the call. The sender is the System Admin
 * or a holder of reports.view on the report; the database additionally requires reports.export (the
 * PermissionAction enum has no notify_contacts value yet — see the PR body).
 */
const sendSchema = z.object({
  report_key: z.string().regex(/^[a-z][a-z0-9_.-]{0,79}$/),
  schedule_id: z.string().uuid().nullish(),
  sender_note: z.string().max(500).default(''),
  contact_ids: z.array(z.string().uuid()).min(1).max(20),
  stakeholder_id: z.string().uuid().nullish(),
  communication_plan_id: z.string().uuid().nullish(),
}).strict();

const optInSchema = z.object({
  opt_in: z.boolean(),
  reason: z.string().trim().min(3).max(1000).nullish(),
}).strict();

@Injectable()
export class ReportContactNoticesService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async requireReader(auth: AuthContext): Promise<void> {
    if (await this.access.isSystemAdmin()) return;
    if (!(await this.access.hasGrant(auth, 'reports', 'view'))) {
      throw new ProblemException(403, 'module_forbidden', { detail: 'You cannot use reports.' });
    }
  }

  /** POST /reports/contact-notices/send: one notice per eligible contact; one failure never drops the rest. */
  async send(auth: AuthContext, raw: unknown) {
    await this.requireReader(auth);
    const b = parse(sendSchema, raw);
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT report_contact_notice_send(${b.report_key}::text, ${b.schedule_id ?? null}::uuid,
        ${b.sender_note}::text, ${b.contact_ids}::uuid[], ${b.stakeholder_id ?? null}::uuid,
        ${b.communication_plan_id ?? null}::uuid) AS j`);
    return rows[0]!.j;
  }

  /** POST /reports/contact-notices/:contactId/opt-in: record one contact's opt-in / opt-out, audited. */
  async optIn(auth: AuthContext, contactId: string, raw: unknown) {
    await this.requireReader(auth);
    const id = parse(uuidSchema, contactId);
    const b = parse(optInSchema, raw);
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT report_contact_notice_opt_in(${id}::uuid, ${b.opt_in}::boolean, ${b.reason ?? null}::text) AS j`);
    return rows[0]!.j;
  }

  /** GET /reports/contact-notices/deliveries/:id/contacts: the per-contact log of one delivery (owner or admin). */
  async listNotices(auth: AuthContext, deliveryId: string) {
    await this.requireReader(auth);
    const id = parse(uuidSchema, deliveryId);
    const rows = await this.db.tx.$queryRaw<{ j: unknown[] }[]>(Prisma.sql`
      SELECT report_contact_notices_json(${id}::uuid) AS j`);
    return { items: rows[0]!.j };
  }

  /** GET /reports/contact-notices/companies/:companyId/contacts: the picker list of one company. */
  async listCompanyContacts(auth: AuthContext, companyId: string) {
    await this.requireReader(auth);
    const id = parse(uuidSchema, companyId);
    const rows = await this.db.tx.$queryRaw<{ j: unknown[] }[]>(Prisma.sql`
      SELECT report_company_contacts_json(${id}::uuid) AS j`);
    return { items: rows[0]!.j };
  }
}
