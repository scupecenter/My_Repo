import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';
import { StepUpService } from '../auth/step-up.service';
import { UserStateService } from '../auth/user-state.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { DbDoorService } from '../platform/db-door';
import { InvitationAcceptPort } from '../common/invitation-accept.port';
import { MailService } from '../mail/mail.service';

const reason = z.string().trim().min(3).max(900);
const settingBody = z.object({
  enabled: z.boolean(),
  invite_ttl_hours: z.number().int().min(1).max(72),
  default_assignment_days: z.number().int().min(1).max(730),
  max_assignment_days: z.number().int().min(1).max(730),
  reason,
}).strict();
const inviteBody = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  display_name: z.string().trim().min(1).max(200),
  party_id: z.guid(),
  kind: z.enum(['contractor', 'supplier']),
  reason,
}).strict();
const acceptBody = z.object({ token: z.string().min(20).max(600), password: z.string().min(1).max(1024) }).strict();
const identityBody = z.object({ status: z.enum(['active', 'suspended', 'revoked']), reason }).strict();
const assignmentBody = z.object({
  user_id: z.guid(),
  task_id: z.guid().nullish(),
  procurement_record_id: z.guid().nullish(),
  days: z.number().int().min(1).max(730).nullish(),
  reason,
}).strict();
const lockBody = z.object({ close: z.boolean().default(false), reason }).strict();
const submitBody = z.object({
  note: z.string().trim().min(3).max(4000),
  progress_percent: z.number().int().min(0).max(100).nullish(),
}).strict();

const ROLE = { contractor: 'CONTRACTOR_TEAM_LEADER', supplier: 'SUPPLIER_VIEWER' } as const;
const PROFILE = { contractor: 'data_entry', supplier: 'supplier_view' } as const;
const MODULES = {
  contractor: ['sites', 'procurement', 'contractors', 'quality', 'permits_hse'],
  supplier: ['sites', 'procurement', 'contractors'],
} as const;

export interface ExternalGatewaySettingDto {
  enabled: boolean; invite_ttl_hours: number; default_assignment_days: number; max_assignment_days: number;
  require_mfa: true; updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number; can_edit: boolean;
}

/**
 * Contractors/vendors gateway, carrier 1 (migration 12708, setting security.external_gateway,
 * off by default). The company is the existing contractors register record
 * (external_parties.id = register entity_id); invitations reuse the invitation engine with
 * require_two_factor and a short HMAC-signed link; external_assignments is the only isolation
 * source, an assignment opens only after work actually started (a live PO/WO alone never
 * opens access; external_assignment_work_started in migration 12708), and the session guard
 * (auth/external-routes.ts) is default-deny. Every admin door
 * needs a System Admin (checked again in the database), a reason and a fresh step-up.
 */
@Injectable()
export class ExternalGatewayService {
  private readonly key: Buffer;

  constructor(
    private readonly door: DbDoorService,
    private readonly stepUp: StepUpService,
    private readonly states: UserStateService,
    private readonly limiter: RateLimiter,
    private readonly invitations: InvitationAcceptPort,
    private readonly mail: MailService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.key = Buffer.from(config.logHmacKey, 'utf8');
  }

  /** Signed short invitation token: v1.<external-invitation-id>.<expiry-unix>.<one-time-token>.<hmac>. */
  signInvite(id: string, expiresAt: Date, token: string): string {
    const payload = `v1.${id}.${Math.floor(expiresAt.getTime() / 1000)}.${token}`;
    const sig = createHmac('sha256', this.key).update(`external-invite|${payload}`).digest('base64url');
    return `${payload}.${sig}`;
  }

  /** The one-time invitation token inside a signed link, or null for any forgery/expiry. */
  verifyInvite(signed: string, now = Date.now()): { id: string; token: string } | null {
    const parts = signed.split('.');
    if (parts.length !== 5 || parts[0] !== 'v1' || !uuidSchema.safeParse(parts[1]).success) return null;
    const exp = Number(parts[2]);
    if (!Number.isInteger(exp) || exp * 1000 <= now) return null;
    if (!/^[A-Za-z0-9_-]{43}$/.test(parts[3]!)) return null;
    const payload = parts.slice(0, 4).join('.');
    const expected = createHmac('sha256', this.key).update(`external-invite|${payload}`).digest();
    let given: Buffer;
    try { given = Buffer.from(parts[4]!, 'base64url'); } catch { return null; }
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    return { id: parts[1]!, token: parts[3]! };
  }

  async getSetting(): Promise<ExternalGatewaySettingDto> {
    return this.door.rawDoorR<ExternalGatewaySettingDto>(Prisma.sql`SELECT external_gateway_state() AS r`);
  }

  async setSetting(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<ExternalGatewaySettingDto> {
    const b = parse(settingBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const r = await this.door.rawDoorR<ExternalGatewaySettingDto>(Prisma.sql`
      SELECT external_gateway_set_setting(${b.enabled}::boolean, ${b.invite_ttl_hours}::int,
        ${b.default_assignment_days}::int, ${b.max_assignment_days}::int, ${b.reason}::text, ${etag}::int) AS r`);
    this.states.invalidateAll();
    return r;
  }

  async identities() {
    return this.door.rawDoorR<unknown>(Prisma.sql`SELECT external_gateway_identities() AS r`);
  }

  async invitationsList() {
    return this.door.rawDoorR<unknown>(Prisma.sql`SELECT external_gateway_invitations() AS r`);
  }

  /** POST /external-gateway/invitations: ordinary invitation (MFA enforced) bound to the company, mailed as a signed short link. */
  async invite(auth: AuthContext, raw: unknown) {
    const b = parse(inviteBody, raw);
    const wait = await this.limiter.hit(`external-gateway:${auth.user.id}`, 10);
    if (wait) throw problems.rateLimited(wait);
    await this.stepUp.require(auth);
    const cfg = await this.getSetting(); // refuses a caller who is not a System Admin
    if (!cfg.enabled) {
      throw new ProblemException(409, 'invalid_transition', {
        detail: 'The contractors/vendors gateway is switched off (Settings > Security).',
      });
    }
    const ids = await this.door.rawRows<{ role_id: string; profile_id: string }>(Prisma.sql`
      SELECT (SELECT id::text FROM roles WHERE code = ${ROLE[b.kind]} AND is_active) AS role_id,
             (SELECT id::text FROM permission_profiles WHERE code = ${PROFILE[b.kind]} AND is_active) AS profile_id`);
    if (!ids[0]?.role_id || !ids[0]?.profile_id) {
      throw new ProblemException(409, 'invalid_transition', { detail: 'The external role or its profile ceiling is missing or inactive.' });
    }
    const assignments = [{
      role_id: ids[0].role_id,
      permission_level: b.kind === 'contractor' ? 'entry' : 'view',
      team: 'none',
      all_regions: false,
      region_ids: [],
      all_modules: false,
      module_keys: [...MODULES[b.kind]],
      profile_ids: [ids[0].profile_id],
      valid_from: null,
      valid_to: new Date(Date.now() + cfg.default_assignment_days * 86_400_000).toISOString(),
    }];
    const token = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(token).digest('hex');
    const made = await this.door.rawRows<{ id: string; expires: Date }>(Prisma.sql`
      SELECT r_id::text AS id, r_expires AS expires FROM inv_create(
        ${b.email}::text, ${b.display_name}::text, NULL::text, NULL::text,
        ${JSON.stringify(assignments)}::jsonb, NULL::uuid, NULL::uuid, ARRAY[]::uuid[],
        true, ${hash}::text, ${`[external-gateway] ${b.reason}`}::text)`);
    const row = made[0];
    if (!row) throw new ProblemException(500, 'internal_error', {});
    const rec = await this.door.rawRows<{ r: { id: string; expires_at: string } }>(Prisma.sql`
      SELECT external_gateway_invite_record(${row.id}::uuid, ${b.party_id}::uuid, ${b.kind}::text, ${b.reason}::text) AS r`);
    const invite = rec[0]!.r;
    const signed = this.signInvite(invite.id, new Date(invite.expires_at), token);
    await this.mail.sendToAddress(b.email, {
      kind: 'identity.user_invitation',
      subject: 'Workspace: external gateway invitation',
      sensitive: true,
      text:
        `Hello ${b.display_name},\n\nYou are invited to the Workspace contractors/vendors gateway for your company. ` +
        `Open this link once and choose your password; multi-factor authentication is required:\n` +
        `{{app_url}}/external-invite/${signed}\n\nThe link works once and expires at ${new Date(invite.expires_at).toISOString()}. ` +
        `If you did not expect this invitation, ignore this message.\n\n` +
        `تمت دعوتك إلى بوابة المقاولين والمورّدين في نظام Workspace عن شركتك. افتح الرابط أعلاه مرة واحدة واختر كلمة المرور؛ ` +
        `التحقق متعدد العوامل إلزامي. يعمل الرابط مرة واحدة وينتهي في الموعد المذكور أعلاه.\n`,
    });
    return invite;
  }

  /** Public accept: signature and expiry first, then the ordinary invitation accept (identity row in the same transaction). */
  async accept(ip: string | null, raw: unknown) {
    const b = parse(acceptBody, raw);
    const verified = this.verifyInvite(b.token);
    if (!verified) {
      throw new ProblemException(404, 'invitation_invalid', {
        detail: 'This invitation link does not work. Ask the person who invited you to send a new one.',
      });
    }
    return this.invitations.accept(verified.token, ip, { password: b.password });
  }

  async revokeInvite(auth: AuthContext, id: string, raw: unknown) {
    const b = parse(z.object({ reason }).strict(), raw);
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    await this.stepUp.require(auth);
    return this.door.rawDoorR<unknown>(Prisma.sql`
      SELECT external_gateway_invite_revoke(${id}::uuid, ${b.reason}::text) AS r`);
  }

  async setIdentity(auth: AuthContext, userId: string, raw: unknown) {
    const b = parse(identityBody, raw);
    if (!uuidSchema.safeParse(userId).success) throw problems.notFound();
    await this.stepUp.require(auth);
    const r = await this.door.rawDoorR<unknown>(Prisma.sql`
      SELECT external_gateway_identity_set(${userId}::uuid, ${b.status}::text, ${b.reason}::text) AS r`);
    this.states.invalidate(userId);
    return r;
  }

  async assignments() {
    return this.door.rawDoorR<unknown>(Prisma.sql`SELECT external_gateway_assignments() AS r`);
  }

  async createAssignment(auth: AuthContext, raw: unknown) {
    const b = parse(assignmentBody, raw);
    await this.stepUp.require(auth);
    return this.door.rawDoorR<unknown>(Prisma.sql`
      SELECT external_gateway_assignment_create(${b.user_id}::uuid, ${b.task_id ?? null}::uuid,
        ${b.procurement_record_id ?? null}::uuid, ${b.days ?? null}::int, ${b.reason}::text) AS r`);
  }

  async lockAssignment(auth: AuthContext, id: string, raw: unknown) {
    const b = parse(lockBody, raw);
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    await this.stepUp.require(auth);
    return this.door.rawDoorR<unknown>(Prisma.sql`
      SELECT external_gateway_assignment_lock(${id}::uuid, ${b.close}::boolean, ${b.reason}::text) AS r`);
  }

  async myTasks() {
    return this.door.rawDoorR<unknown>(Prisma.sql`SELECT external_my_tasks() AS r`);
  }

  async myTask(taskId: string) {
    if (!uuidSchema.safeParse(taskId).success) throw problems.notFound();
    return this.door.rawDoorR<unknown>(Prisma.sql`
      SELECT external_my_task(${taskId}::uuid) AS r`);
  }

  async mySubmit(taskId: string, raw: unknown) {
    const b = parse(submitBody, raw);
    if (!uuidSchema.safeParse(taskId).success) throw problems.notFound();
    return this.door.rawDoorR<unknown>(Prisma.sql`
      SELECT external_my_submit(${taskId}::uuid, ${b.note}::text, ${b.progress_percent ?? null}::int) AS r`);
  }
}
