import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { inboxToStagedRows } from '../imports/import-runner';
import { ProblemException } from '../common/problem';

const reason = z.string().trim().min(3).max(900);
const addressOrDomain = z.string().trim().max(320).refine((v) => /^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/.test(v.toLowerCase()) || /^@[^@\s.]+(?:\.[^@\s.]+)+$/.test(v.toLowerCase()), 'A full address or @domain.');
const putBody = z
  .object({
    enabled: z.boolean(),
    /** null keeps the token in force; a value replaces it (at least 16 characters while enabled). */
    token: z.string().max(200).nullable(),
    allowlist: z.array(addressOrDomain).max(100),
    require_auth_results: z.boolean(),
    reason,
  })
  .strict();
const receiveBody = z
  .object({
    token: z.string().max(200),
    message_id: z.string().trim().max(200).nullish(),
    from: z.string().trim().min(3).max(320),
    to: z.string().trim().max(320),
    subject: z.string().max(300).nullish(),
    body: z.string().max(20000).nullish(),
    spf: z.string().trim().max(40).nullish(),
    dkim: z.string().trim().max(40).nullish(),
  })
  .strict();
const reviewBody = z
  .object({ action: z.enum(['converted', 'discarded']), note: reason, record_id: uuidSchema.nullish() })
  .strict();

export interface EmailInSettingsDto {
  enabled: boolean; has_token: boolean; allowlist: string[]; require_auth_results: boolean;
  updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null; version: number; can_edit: boolean;
}

/**
 * Inbound mail (migration 0901, N-064): a mail gateway for the workspace's dedicated inbound address POSTs each message to
 * POST /email-in with the shared token; accepted mail (enabled, allowlisted sender, SPF+DKIM pass while required) lands in
 * email_in_drafts as a review draft, never as a register record. A System Admin reviews the drafts in Settings > Security >
 * Email-in: discard, or create the issue through the ordinary new-record form and mark the draft converted. Off by default;
 * the setting changes only with a reason, a step-up and If-Match, audited.
 */
@Injectable()
export class EmailInService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  /** POST /email-in (public, gateway token): stage one message as a review draft. A repeat Message-ID answers the existing draft. */
  async receive(raw: unknown) {
    const b = parse(receiveBody, raw);
    // Engine unification G (10900): the message is normalised to the shared staged-row shape first; sender
    // verification, allowlist, SPF/DKIM and the draft door stay exactly as before.
    const staged = inboxToStagedRows({
      source: 'email_in',
      external_id: b.message_id ?? `${b.from}->${b.to}`,
      received_at: new Date().toISOString(),
      fields: { from: b.from, to: b.to, subject: b.subject ?? '', body: b.body ?? '' },
    });
    if (staged[0]?.action === 'error') {
      throw new ProblemException(422, 'validation_failed', { detail: 'Check the message.', errors: staged[0].errors });
    }
    // Engine unification G (10900): the engines inbox switch gates the alignment; `engines_cfg()` needs no
    // actor, so the public gateway route reads the same value as a signed-in caller.
    const cfg = await this.db.tx.$queryRaw<{ j: { import?: { enabled?: boolean; inbox_enabled?: boolean } } }[]>(Prisma.sql`SELECT engines_cfg() AS j`);
    if (cfg[0]?.j?.import?.enabled === false || cfg[0]?.j?.import?.inbox_enabled === false) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'The import inbox is switched off by a System Admin (Settings > Engines).' });
    }
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(
      Prisma.sql`SELECT email_in_receive(${b.token}::text, ${b.from}::text, ${b.to}::text, ${b.subject ?? ''}::text, ${b.body ?? ''}::text,
        ${b.spf ?? null}::text, ${b.dkim ?? null}::text, ${b.message_id ?? null}::text) AS r`,
    );
    return rows[0]!.r;
  }

  async getSettings(): Promise<EmailInSettingsDto> {
    const rows = await this.db.tx.$queryRaw<{ r: EmailInSettingsDto }[]>(Prisma.sql`SELECT email_in_settings_state() AS r`);
    return rows[0]!.r;
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<EmailInSettingsDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ r: EmailInSettingsDto }[]>(
      Prisma.sql`SELECT admin_set_email_in(${b.enabled}::boolean, ${b.token}::text, ${b.allowlist}::text[], ${b.require_auth_results}::boolean, ${b.reason}::text, ${etag}::int) AS r`,
    );
    return rows[0]!.r;
  }

  /** GET /settings/email-in-drafts?status&limit: the drafts for review. System Admin only (the database checks). */
  async drafts(status: string | undefined, limit: number | undefined) {
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT email_in_drafts(${status ?? null}::text, ${limit ?? null}::int) AS r`);
    return rows[0]!.r;
  }

  /** POST /settings/email-in-drafts/:id/review: discard, or mark converted with the issue record id. Audited (the database checks). */
  async review(id: string, raw: unknown) {
    const did = parse(uuidSchema, id);
    const b = parse(reviewBody, raw);
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(
      Prisma.sql`SELECT email_in_draft_review(${did}::uuid, ${b.action}::text, ${b.note}::text, ${b.record_id ?? null}::uuid) AS r`,
    );
    return rows[0]!.r;
  }
}
