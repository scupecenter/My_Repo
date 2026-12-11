import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { DEFAULT_PASSWORD_POLICY, resolvePasswordPolicy, type PasswordPolicy } from '../auth/password.policy';
import { RateLimiter } from '../auth/rate-limiter';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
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
}).strict().refine((b) => b.max_length > b.min_length, {
  message: 'The maximum length must be longer than the minimum length.',
  path: ['max_length'],
});

export interface PasswordPolicyDto extends PasswordPolicy {
  version: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
}

export interface PasswordPolicyPublicDto extends PasswordPolicy {}

export interface PasswordExpiryStatus {
  expired: boolean;
  expires_at: Date | null;
  days_left: number | null;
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
 * Migration 9638: the password policy (setting password.policy). System Admin only, like the mail policy; the write needs a
 * reason, step-up and If-Match, and is audited (admin_save_password_policy). The live policy is what the password checks
 * read: AuthService.changePassword, PasswordResetService.confirm and the temporary-password generator all validate against
 * effectivePolicy(), never against the hardcoded defaults alone. An expired password is reported by the database from the
 * day the password was set (local_credentials.set_at); UserStateService folds it into must_change_password at sign-in.
 */
@Injectable()
export class PasswordPolicyService {
  private cached: { at: number; policy: PasswordPolicy } | undefined;

  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly limiter: RateLimiter,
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
    const cfg = { min_length: b.min_length, max_length: b.max_length, require_uppercase: b.require_uppercase, require_lowercase: b.require_lowercase, require_digit: b.require_digit, require_symbol: b.require_symbol, expiry_days: b.expiry_days };
    const r = await this.db.tx.$queryRaw<{ j: PolicyJson }[]>(Prisma.sql`
      SELECT admin_save_password_policy(${JSON.stringify(cfg)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    this.cached = undefined;
    return this.dto(r[0]!.j);
  }

  /** GET /settings/password-policy/public (no session): only what a password form shows. */
  async publicConfig(ip: string | null): Promise<PasswordPolicyPublicDto> {
    const wait = await this.limiter.hit(`password-policy:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT_PER_IP, PUBLIC_WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
    const r = await this.db.client.$queryRaw<{ j: PasswordPolicy | null }[]>(Prisma.sql`SELECT password_policy_public() AS j`);
    return resolvePasswordPolicy(r[0]?.j ?? null);
  }

  /** Whether a user's password is expired under the live policy, and when it expires. */
  async expiryStatus(userId: string): Promise<PasswordExpiryStatus> {
    const r = await this.db.client.$queryRaw<{ r: { expired: boolean; expires_at: string | null; days_left: number | null } }[]>(
      Prisma.sql`SELECT password_expiry_status(${userId}::uuid) AS r`);
    const s = r[0]?.r;
    return { expired: s?.expired === true, expires_at: s?.expires_at ? new Date(s.expires_at) : null, days_left: s?.days_left ?? null };
  }
}
