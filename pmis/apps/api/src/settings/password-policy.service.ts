import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import {
  applyPasswordExemptions, breachedPasswordError, DEFAULT_PASSWORD_POLICY, PASSWORD_EXEMPTION_SCOPES,
  passwordPolicyErrors, resolvePasswordPolicy,
  type PasswordExemptionScope, type PasswordPolicy, type PolicyContext,
} from '../auth/password.policy';
import { PasswordService } from '../auth/password.service';
import { RateLimiter } from '../auth/rate-limiter';
import { StepUpService } from '../auth/step-up.service';
import { SyslogService } from '../auth/syslog.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems, type FieldError } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';

// the shape is checked here; the ranges and the max-longer-than-min rule are checked again by the database
// (admin_save_password_policy) with field errors
const putSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  min_length: z.number().int().min(8).max(64),
  max_length: z.number().int().min(16).max(256),
  require_uppercase: z.boolean(),
  require_lowercase: z.boolean(),
  require_digit: z.boolean(),
  require_symbol: z.boolean(),
  expiry_days: z.number().int().min(1).max(3650).nullable(),
  history_count: z.number().int().min(0).max(12),
  block_common: z.boolean(),
  block_sequential: z.boolean(),
  breached_mode: z.enum(['off', 'fail_open', 'fail_closed']),
  breached_endpoint: z.string().trim().max(320).regex(/^https:\/\/[^\s]+$/, 'An https address.'),
  block_personal: z.boolean(),
  force_change_first_login: z.boolean(),
  force_change_admin_reset: z.boolean(),
  min_strength_score: z.number().int().min(0).max(4),
}).strict().refine((b) => b.max_length > b.min_length, {
  message: 'The maximum length must be longer than the minimum length.',
  path: ['max_length'],
});

const grantSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  user_id: uuidSchema,
  scopes: z.array(z.enum(PASSWORD_EXEMPTION_SCOPES as unknown as [PasswordExemptionScope, ...PasswordExemptionScope[]])).min(1).max(6),
  expires_at: z.string().datetime({ offset: true }).nullable().optional(),
}).strict();
const revokeSchema = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();

export interface PasswordPolicyDto extends PasswordPolicy {
  version: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
}

/** Only what a password form shows: no endpoint, no forced-change switches, no version or audit data. */
export interface PasswordPolicyPublicDto extends Omit<PasswordPolicy, 'breached_endpoint' | 'force_change_first_login' | 'force_change_admin_reset'> {}

export interface PasswordExpiryStatus {
  expired: boolean;
  expires_at: Date | null;
  days_left: number | null;
}

export interface PasswordPolicyExemptionDto {
  id: string;
  user: { id: string; display_name: string; employee_id: string | null };
  scopes: PasswordExemptionScope[];
  reason: string;
  granted_by: { id: string; display_name: string } | null;
  granted_at: string;
  expires_at: string | null;
}

interface PolicyJson extends PasswordPolicy {
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

const PUBLIC_LIMIT_PER_IP = 30;
const PUBLIC_WINDOW_MS = 60_000;
const POLICY_CACHE_MS = 30_000;

/**
 * Migration 9638 (SEC27): the password policy (setting password.policy). System Admin only, like the mail policy; the
 * write needs a reason, step-up and If-Match, and is audited (admin_save_password_policy). This service is the one
 * enforcement point: validateNewPassword is what every new password goes through — registration by invitation,
 * change, email reset, admin creation and admin reset — checking the live policy, the common and breached lists,
 * personal data, the previous-password history and any documented exemption for that user. An expired password is
 * reported by the database from the day the password was set (local_credentials.set_at); UserStateService folds it
 * into must_change_password at sign-in. Forced change at first sign-in and after an admin reset is applied by the
 * database trigger from the same setting, so no caller can skip it.
 */
@Injectable()
export class PasswordPolicyService {
  private cached: { at: number; policy: PasswordPolicy } | undefined;

  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly limiter: RateLimiter,
    private readonly passwords: PasswordService,
    private readonly syslog: SyslogService,
  ) {}

  private async dto(j: PolicyJson): Promise<PasswordPolicyDto> {
    let updated_by: PasswordPolicyDto['updated_by'] = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>(Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { ...resolvePasswordPolicy(j), version: j.version ?? 0, updated_at: j.updated_at ?? null, updated_by };
  }

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin sets the password policy.' });
  }

  /** The live policy for the password checks: cached for 30 seconds, the defaults until the first read and when the database cannot be read. */
  async effectivePolicy(): Promise<PasswordPolicy> {
    if (this.cached && Date.now() - this.cached.at < POLICY_CACHE_MS) return this.cached.policy;
    try {
      const r = await this.db.client.$queryRaw<{ j: PolicyJson | null }[]>(Prisma.sql`SELECT password_policy_json() AS j`);
      const policy = resolvePasswordPolicy(r[0]?.j ?? null);
      this.cached = { at: Date.now(), policy };
      return policy;
    } catch {
      return DEFAULT_PASSWORD_POLICY;
    }
  }

  /** GET /settings/password-policy */
  async get(): Promise<PasswordPolicyDto> {
    await this.requireSystemAdmin();
    const r = await this.db.tx.$queryRaw<{ j: PolicyJson | null }[]>(Prisma.sql`SELECT password_policy_json() AS j`);
    return this.dto({ ...resolvePasswordPolicy(r[0]?.j ?? null), version: r[0]?.j?.version ?? 0, updated_at: r[0]?.j?.updated_at ?? null, updated_by: r[0]?.j?.updated_by ?? null });
  }

  /** PUT /settings/password-policy */
  async put(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<PasswordPolicyDto> {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const { reason, ...cfg } = b;
    const r = await this.db.tx.$queryRaw<{ j: PolicyJson }[]>(Prisma.sql`
      SELECT admin_save_password_policy(${JSON.stringify(cfg)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    this.cached = undefined;
    return this.dto(r[0]!.j);
  }

  /** GET /settings/password-policy/public (no session): only what a password form shows. */
  async publicConfig(ip: string | null): Promise<PasswordPolicyPublicDto> {
    const wait = await this.limiter.hit(`password-policy:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT_PER_IP, PUBLIC_WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
    const r = await this.db.client.$queryRaw<{ j: Partial<PasswordPolicy> | null }[]>(Prisma.sql`SELECT password_policy_public() AS j`);
    const { breached_endpoint: _endpoint, force_change_first_login: _first, force_change_admin_reset: _reset, ...pub } = resolvePasswordPolicy(r[0]?.j ?? null);
    return pub;
  }

  /** Whether a user's password is expired under the live policy, and when it expires. */
  async expiryStatus(userId: string): Promise<PasswordExpiryStatus> {
    const r = await this.db.client.$queryRaw<{ r: { expired: boolean; expires_at: string | null; days_left: number | null } }[]>(
      Prisma.sql`SELECT password_expiry_status(${userId}::uuid) AS r`);
    const s = r[0]?.r;
    return { expired: s?.expired === true, expires_at: s?.expires_at ? new Date(s.expires_at) : null, days_left: s?.days_left ?? null };
  }

  /** The active exemption scopes of one user (empty when none, or when the database cannot be read: no silent waiver). */
  async exemptionScopes(userId: string): Promise<PasswordExemptionScope[]> {
    try {
      const r = await this.db.client.$queryRaw<{ scopes: string[] | null }[]>(
        Prisma.sql`SELECT password_policy_exemption_scopes(${userId}::uuid) AS scopes`);
      return (r[0]?.scopes ?? []).filter((s): s is PasswordExemptionScope => (PASSWORD_EXEMPTION_SCOPES as readonly string[]).includes(s));
    } catch {
      return [];
    }
  }

  /**
   * The one check every new password passes, wherever it is set. Returns the failing rules (empty = acceptable):
   * length and complexity from the live setting, personal data, common and breached lists, the strength floor,
   * and reuse of the current or one of the last history_count passwords. A documented exemption for the user
   * waives its scopes (length never) and the waiver is written to the system log.
   */
  async validateNewPassword(input: {
    password: string;
    ctx: PolicyContext;
    path: string;
    /** The account the password is for, when it exists (history and exemptions); null for a new account. */
    userId?: string | null;
    /** The current hash when the caller already holds it; the history check covers it too. */
    currentHash?: string | null;
  }): Promise<FieldError[]> {
    const policy = await this.effectivePolicy();
    const ctx = { ...input.ctx };
    if (input.userId && !ctx.displayName) {
      try {
        const u = await this.db.client.$queryRaw<{ display_name: string }[]>(Prisma.sql`SELECT display_name FROM users WHERE id = ${input.userId}::uuid`);
        ctx.displayName = u[0]?.display_name ?? null;
      } catch { /* the name rule is skipped only when the name cannot be read */ }
    }
    let errors = passwordPolicyErrors(input.password, ctx, input.path, policy);

    const breached = await breachedPasswordError(input.password, input.path, policy);
    if (breached) errors.push(breached);

    if (input.currentHash && await this.passwords.verify(input.currentHash, input.password)) {
      errors.push({ path: input.path, code: 'same_as_current', message: 'The new password must differ from the current one.' });
    } else if (input.userId && policy.history_count > 0) {
      const hashes = await this.historyHashes(input.userId, policy.history_count);
      for (const [i, hash] of hashes.entries()) {
        if (await this.passwords.verify(hash, input.password)) {
          errors.push(i === 0 && !input.currentHash
            ? { path: input.path, code: 'same_as_current', message: 'The new password must differ from the current one.' }
            : { path: input.path, code: 'reused_password', message: `The new password must not repeat one of your last ${policy.history_count} passwords.` });
          break;
        }
      }
    }

    if (input.userId && errors.length > 0) {
      const scopes = await this.exemptionScopes(input.userId);
      if (scopes.length > 0) {
        const applied = applyPasswordExemptions(errors, scopes);
        if (applied.waived.length > 0) {
          await this.syslog.write('warn', 'password_policy_exemption_used', { scopes, waived: applied.waived }, input.userId);
          errors = applied.errors;
        }
      }
    }
    return errors;
  }

  /** The last N password hashes of a user, newest first (the trigger records every set, on every path). */
  private async historyHashes(userId: string, count: number): Promise<string[]> {
    try {
      const r = await this.db.client.$queryRaw<{ hashes: string[] | null }[]>(
        Prisma.sql`SELECT password_history_hashes(${userId}::uuid, ${count}::int) AS hashes`);
      return r[0]?.hashes ?? [];
    } catch {
      return [];
    }
  }

  /** GET /settings/password-policy/exemptions (System Admin): every active documented exception. */
  async listExemptions(): Promise<{ items: PasswordPolicyExemptionDto[] }> {
    await this.requireSystemAdmin();
    const r = await this.db.tx.$queryRaw<{ items: PasswordPolicyExemptionDto[] | null }[]>(
      Prisma.sql`SELECT password_policy_exemptions_list() AS items`);
    return { items: r[0]?.items ?? [] };
  }

  /** POST /settings/password-policy/exemptions: grant (or replace) one user's exemption. Reason, step-up, audited. */
  async grantExemption(auth: AuthContext, raw: unknown): Promise<{ items: PasswordPolicyExemptionDto[] }> {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const b = parse(grantSchema, raw);
    if (b.expires_at && new Date(b.expires_at).getTime() <= Date.now()) {
      throw problems.validation([{ path: '/expires_at', code: 'invalid', message: 'The expiry must be in the future.' }]);
    }
    await this.db.tx.$executeRaw(Prisma.sql`
      SELECT admin_grant_password_policy_exemption(${b.user_id}::uuid, ${b.scopes}::text[], ${b.reason}::text, ${b.expires_at ?? null}::timestamptz)`);
    await this.syslog.write('warn', 'password_policy_exemption_granted', { target_user: b.user_id, scopes: b.scopes, expires_at: b.expires_at ?? null }, auth.user.id);
    return this.listExemptions();
  }

  /** DELETE /settings/password-policy/exemptions/{userId}: revoke, with a reason. Step-up, audited. */
  async revokeExemption(auth: AuthContext, userId: string, raw: unknown): Promise<{ items: PasswordPolicyExemptionDto[] }> {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    if (!uuidSchema.safeParse(userId).success) throw problems.notFound();
    const b = parse(revokeSchema, raw);
    await this.db.tx.$executeRaw(Prisma.sql`
      SELECT admin_revoke_password_policy_exemption(${userId}::uuid, ${b.reason}::text)`);
    await this.syslog.write('warn', 'password_policy_exemption_revoked', { target_user: userId }, auth.user.id);
    return this.listExemptions();
  }
}
