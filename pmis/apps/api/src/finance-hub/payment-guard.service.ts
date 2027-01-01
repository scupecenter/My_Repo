import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { checkIfMatch, parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { Prisma } from '../generated/prisma/client';
import {
  PAYMENT_GUARD_DEFAULTS, paymentGuardSettings, paymentGuardSettingsErrors,
} from './payment-guard.rules';
import type { PaymentGuardSettings } from './payment-guard.rules';

const saveSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  settings: z.record(z.string(), z.unknown()),
}).strict();
const reasonSchema = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
const exceptionSchema = z.object({
  invoice_entity_id: z.string().uuid(),
  amount: z.number().positive().max(1_000_000_000_000),
  currency: z.string().regex(/^[A-Z]{3}$/),
  reason: z.string().trim().min(3).max(2000),
}).strict();

export interface PaymentGuardSettingsDto {
  settings: PaymentGuardSettings;
  defaults: PaymentGuardSettings;
  can_edit: boolean;
  version: number;
}

/**
 * SEC-VIDEO14-P4: the dedicated payment-guard Settings surface and the
 * dual-approval exception workflow. The one source of truth is the
 * finance.payment_guard registry key with a full declared schema, so the
 * generic settings-engine save validates exactly like this dedicated panel;
 * writes go through admin_save_setting with If-Match (reason required,
 * audited), restore through admin_restore_setting_default after a diff
 * preview, reads through payment_guard_settings(). Exceptions are created,
 * approved and revoked only through the definer doors, which enforce
 * distinct qualified approvers (never the requester, never the invoice
 * creator), a recorded reason, expiry and single-invoice single-use scope,
 * with a full audit log. Payment enforcement itself is the database trigger
 * on register_records and pmo_wbs_nodes, covering every writer.
 */
@Injectable()
export class PaymentGuardService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async getSettings(): Promise<PaymentGuardSettingsDto> {
    await this.access.requireAdmin('admin.settings', 'view');
    const rows = await this.db.tx.$queryRaw<{ s: unknown; version: number | null }[]>(Prisma.sql`
      SELECT public.payment_guard_settings() AS s,
             (SELECT version FROM public.settings WHERE key = 'finance.payment_guard') AS version`);
    return {
      settings: paymentGuardSettings(rows[0]?.s),
      defaults: PAYMENT_GUARD_DEFAULTS,
      can_edit: await this.access.isAdmin('admin.settings', 'edit'),
      version: rows[0]?.version ?? 0,
    };
  }

  async putSettings(raw: unknown, ifMatch: string | undefined): Promise<PaymentGuardSettingsDto> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(saveSchema, raw);
    const errs = paymentGuardSettingsErrors(b.settings);
    if (errs.length) throw problems.validation(errs);
    const settings = paymentGuardSettings(b.settings);
    await this.db.tx.$queryRaw(Prisma.sql`
      SELECT public.admin_save_setting('finance.payment_guard'::text, 'global'::text, NULL::text,
        NULL::uuid, NULL::text, ${JSON.stringify(settings)}::jsonb, ${b.reason}::text,
        ${version}::int) AS j`);
    return this.getSettings();
  }

  /** Diff preview before restoring defaults: current value against the registry default. */
  async restorePreview(): Promise<unknown> {
    await this.access.requireAdmin('admin.settings', 'view');
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT public.settings_restore_preview('finance.payment_guard'::text) AS j`);
    return rows[0]?.j;
  }

  /** Restore defaults through the registry door, If-Match checked, reason recorded and audited. */
  async restoreDefaults(raw: unknown, ifMatch: string | undefined): Promise<PaymentGuardSettingsDto> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(reasonSchema, raw);
    const current = await this.getSettings();
    checkIfMatch(ifMatch, current.version);
    await this.db.tx.$queryRaw(Prisma.sql`
      SELECT public.admin_restore_setting_default('finance.payment_guard'::text,
        ${b.reason}::text) AS j`);
    return this.getSettings();
  }

  async listExceptions(): Promise<unknown> {
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT public.payment_guard_exceptions_json() AS j`);
    return rows[0]?.j ?? { can_approve: false, items: [] };
  }

  async requestException(raw: unknown): Promise<unknown> {
    const b = parse(exceptionSchema, raw);
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT public.payment_guard_exception_request(${b.invoice_entity_id}::uuid,
        ${b.amount}::numeric, ${b.currency}::text, ${b.reason}::text) AS j`);
    return rows[0]?.j;
  }

  async approveException(id: string, raw: unknown): Promise<unknown> {
    const b = parse(reasonSchema, raw);
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT public.payment_guard_exception_approve(${id}::uuid, ${b.reason}::text) AS j`);
    return rows[0]?.j;
  }

  async revokeException(id: string, raw: unknown): Promise<unknown> {
    const b = parse(reasonSchema, raw);
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT public.payment_guard_exception_revoke(${id}::uuid, ${b.reason}::text) AS j`);
    return rows[0]?.j;
  }
}
