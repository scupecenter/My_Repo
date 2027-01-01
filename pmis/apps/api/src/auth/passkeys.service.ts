import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { RateLimiter } from './rate-limiter';
import type { AuthContext } from './auth.types';
import { StepUpService } from './step-up.service';
import { TwoFactorService } from './two-factor.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import {
  authenticationOptions, finishAuthentication, finishRegistration, publicKeyFromText, publicKeyToText, registrationOptions, userHandleOf, type RpConfig,
} from './webauthn';

const SETTING_PER_MINUTE = 10;
const ENROL_PER_MINUTE = 10;
const reason = z.string().trim().min(3).max(900);
const assertion = z.record(z.string(), z.unknown()).refine((o) => typeof o.id === 'string' && typeof o.response === 'object' && o.response !== null, { message: 'not a WebAuthn response' });
const putBody = z.object({ enabled: z.boolean(), reason }).strict();
const verifyBody = z.object({ label: z.string().trim().min(1).max(80), response: assertion }).strict();
export const passkeySignInBody = z.object({ response: assertion }).strict();
const revokeBody = z.object({ reason }).strict();
const policyBody = z.object({
  discoverable_enabled: z.boolean(),
  stepup_signing_seconds: z.number().int().min(30).max(900),
  notify_on_revoke: z.boolean(),
  notify_on_clone: z.boolean(),
  reason,
}).strict();
const policyDeleteBody = z.object({ reason }).strict();

export interface PasskeySettingDto { enabled: boolean; ready: boolean; updated_at: string | null; updated_by: unknown; version: number; can_edit: boolean }
export interface PasskeyItem { id: string; label: string; created_at: string; last_used_at: string | null; device_type: string; backed_up: boolean }
export interface PasskeyPolicyDto {
  discoverable_enabled: boolean;
  /** Always true: user verification cannot be weakened from the screen. */
  require_user_verification: boolean;
  stepup_signing_seconds: number;
  high_assurance_purposes: string[];
  notify_on_revoke: boolean;
  notify_on_clone: boolean;
  /** True once an administrator has changed the policy (the 12522 seed row has no updated_by). */
  is_set: boolean;
  updated_at: string | null;
  updated_by: unknown;
  version: number;
  can_edit: boolean;
  audit_trail: { at: string; actor: unknown; before: unknown; after: unknown; reason: string | null }[];
}

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
/** The challenge the browser signed sits in clientDataJSON; the stored hash is how the single-use challenge is found again. */
function challengeOf(response: Record<string, unknown>): string | null {
  try {
    const r = response.response as Record<string, unknown>;
    const cd = JSON.parse(Buffer.from(String(r.clientDataJSON), 'base64url').toString('utf8')) as { challenge?: unknown };
    return typeof cd.challenge === 'string' && /^[A-Za-z0-9_-]{16,200}$/.test(cd.challenge) ? cd.challenge : null;
  } catch { return null; }
}

/**
 * Passkeys (migration 0294, contract 0.15.194): an optional alternative to the authenticator-app code at the second step. Off until a System Admin turns it on, never
 * forced, never the only way in. The WebAuthn checks run through src/security/webauthn.ts; the single-use challenge and the sign counter are enforced in the database.
 */
@Injectable()
export class PasskeyService {
  constructor(
    private readonly db: DbService,
    private readonly stepUp: StepUpService,
    private readonly access: AccessService,
    private readonly limiter: RateLimiter,
    private readonly twoFactor: TwoFactorService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** The relying party comes from the public address of the workspace (APP_BASE_URL). Not set, or not https (other than localhost): the feature cannot be used. */
  rp(): RpConfig | null {
    const base = this.config.appBaseUrl;
    if (!base) return null;
    try {
      const u = new URL(base);
      const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
      if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
      return { rpId: u.hostname, rpName: 'GSDN Workspace', origins: [u.origin] };
    } catch { return null; }
  }

  private need(): RpConfig {
    const rp = this.rp();
    if (!rp) throw new ProblemException(409, 'invalid_transition', { detail: 'Passkeys need the public address of the workspace (APP_BASE_URL, https).' });
    return rp;
  }

  // ------------------------------------------------------------------ admin side
  /** GET /settings/passkeys (a security settings page: admins and allowed roles only, N-050) */
  async getSetting(): Promise<PasskeySettingDto> {
    await this.access.requireSecuritySettingsView();
    const rows = await this.db.tx.$queryRaw<{ r: Omit<PasskeySettingDto, 'ready'> }[]>(Prisma.sql`SELECT passkey_state() AS r`);
    return { ...rows[0]!.r, ready: this.rp() !== null };
  }

  async setSetting(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<PasskeySettingDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    const wait = await this.limiter.hit(`passkey-setting:${auth.user.id}`, SETTING_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.stepUp.require(auth);
    if (b.enabled) this.need();
    const rows = await this.db.tx.$queryRaw<{ r: Omit<PasskeySettingDto, 'ready'> }[]>(Prisma.sql`SELECT admin_set_passkeys(${b.enabled}::boolean, ${b.reason}::text, ${etag}::int) AS r`);
    return { ...rows[0]!.r, ready: this.rp() !== null };
  }

  /** GET /settings/passkeys/policy (trust item 22, migration 12522): the passkey policy, on the Passkeys security page. */
  async getPolicy(): Promise<PasskeyPolicyDto> {
    await this.access.requireSecuritySettingsView();
    await this.access.requireAdmin('admin.settings', 'view');
    const rows = await this.db.tx.$queryRaw<{ r: PasskeyPolicyDto }[]>(Prisma.sql`SELECT passkey_policy_state() AS r`);
    return rows[0]!.r;
  }

  /** PUT /settings/passkeys/policy: reason, step-up and If-Match; the write goes through the settings engine's one write door. */
  async setPolicy(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<PasskeyPolicyDto> {
    const b = parse(policyBody, raw);
    const etag = parseIfMatch(ifMatch);
    const wait = await this.limiter.hit(`passkey-policy:${auth.user.id}`, SETTING_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.access.requireSecuritySettingsView();
    await this.access.requireAdmin('admin.settings', 'edit');
    await this.stepUp.require(auth);
    const value = {
      discoverable_enabled: b.discoverable_enabled,
      stepup_signing_seconds: b.stepup_signing_seconds,
      notify_on_revoke: b.notify_on_revoke,
      notify_on_clone: b.notify_on_clone,
    };
    const rows = await this.db.tx.$queryRaw<{ r: PasskeyPolicyDto }[]>(
      Prisma.sql`SELECT admin_set_passkey_policy(${JSON.stringify(value)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
    return rows[0]!.r;
  }

  /** DELETE /settings/passkeys/policy: delete the setting through the engine's one delete door; the safe defaults apply again. */
  async deletePolicy(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<PasskeyPolicyDto> {
    const b = parse(policyDeleteBody, raw);
    const etag = parseIfMatch(ifMatch);
    const wait = await this.limiter.hit(`passkey-policy:${auth.user.id}`, SETTING_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.access.requireSecuritySettingsView();
    await this.access.requireAdmin('admin.settings', 'edit');
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ r: PasskeyPolicyDto }[]>(
      Prisma.sql`SELECT admin_delete_passkey_policy(${b.reason}::text, ${etag}::int) AS r`);
    return rows[0]!.r;
  }

  /** POST /users/{id}/passkeys/revoke: every passkey of one account (lost device). The authenticator code keeps working. */
  async adminRevoke(auth: AuthContext, userId: string, raw: unknown): Promise<{ revoked: number }> {
    const b = parse(revokeBody, raw);
    const wait = await this.limiter.hit(`passkey-admin-revoke:${auth.user.id}`, ENROL_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT admin_passkey_revoke(${userId}::uuid, ${b.reason}::text) AS n`);
    if (rows[0]!.n > 0) {
      // A removed passkey never leaves a live session or an unused step-up grant behind it.
      await this.db.tx.$queryRaw(Prisma.sql`UPDATE user_sessions SET revoked_at = now(), revoked_by = ${auth.user.id}::uuid, revoke_reason = 'passkey removed'
        WHERE user_id = ${userId}::uuid AND revoked_at IS NULL RETURNING id`);
      await this.db.tx.$queryRaw(Prisma.sql`SELECT passkey_stepup_grants_revoke(${userId}::uuid) AS n`);
    }
    if (rows[0]!.n > 0 && (await this.policy()).notify_on_revoke) {
      await this.notify(userId, 'passkey_revoked', 'Passkey revoked', `An administrator revoked ${rows[0]!.n} passkey(s): ${b.reason}`);
    }
    return { revoked: rows[0]!.n };
  }

  // ------------------------------------------------------------------ the account holder
  async mine(auth: AuthContext): Promise<{ enabled: boolean; ready: boolean; can_add: boolean; items: PasskeyItem[] }> {
    const st = await this.db.tx.$queryRaw<{ r: { enabled: boolean } }[]>(Prisma.sql`SELECT passkey_state() AS r`);
    const items = await this.db.tx.$queryRaw<{ r: PasskeyItem[] }[]>(Prisma.sql`SELECT passkey_list(${auth.user.id}::uuid) AS r`);
    const tf = await this.twoFactor.state(auth.user.id);
    return { enabled: st[0]!.r.enabled, ready: this.rp() !== null, can_add: tf.required && tf.enrolled, items: items[0]!.r };
  }

  private async needEnabled(): Promise<void> {
    const st = await this.db.tx.$queryRaw<{ r: { enabled: boolean } }[]>(Prisma.sql`SELECT passkey_state() AS r`);
    if (st[0]!.r.enabled !== true) throw new ProblemException(409, 'invalid_transition', { detail: 'Passkeys are not turned on.' });
  }

  /** Trust item 22 policy (security.passkey_policy): discoverable on, UV mandatory, fresh step-up window. */
  async policy(): Promise<{ discoverable_enabled: boolean; stepup_signing_seconds: number; notify_on_revoke: boolean; notify_on_clone: boolean }> {
    const rows = await this.db.tx.$queryRaw<{ v: Record<string, unknown> }[]>(Prisma.sql`SELECT value AS v FROM settings WHERE key = 'security.passkey_policy'`).catch((err) => { console.warn('passkeys.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return []; });
    const v = rows[0]?.v ?? {};
    const secs = typeof v.stepup_signing_seconds === 'number' ? Math.min(900, Math.max(30, Math.floor(v.stepup_signing_seconds))) : 120;
    return {
      discoverable_enabled: v.discoverable_enabled !== false,
      stepup_signing_seconds: secs,
      notify_on_revoke: v.notify_on_revoke !== false,
      notify_on_clone: v.notify_on_clone !== false,
    };
  }

  private async notify(userId: string, event: string, title: string, body: string): Promise<void> {
    await this.db.tx.$queryRaw(Prisma.sql`SELECT notify(${event}, 'user', ${userId}::uuid, ARRAY[${userId}::uuid], ${title}, ${body}, '/settings/passkeys') AS n`).catch((err) => { console.warn('passkeys.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return []; });
  }

  private async needTwoFactor(userId: string): Promise<void> {
    const tf = await this.twoFactor.state(userId);
    if (!(tf.required && tf.enrolled)) {
      throw new ProblemException(409, 'invalid_transition', { detail: 'A passkey is added next to the authenticator code. Turn on two-step verification first.' });
    }
  }

  async registerOptions(auth: AuthContext): Promise<Record<string, unknown>> {
    const rp = this.need();
    const wait = await this.limiter.hit(`passkey-enrol:${auth.user.id}`, ENROL_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.stepUp.require(auth);
    await this.needEnabled();
    await this.needTwoFactor(auth.user.id);
    const creds = await this.db.tx.$queryRaw<{ credential_id: string }[]>(Prisma.sql`SELECT credential_id FROM auth_passkey_creds(${auth.user.id}::uuid)`);
    const o = await registrationOptions(rp, { id: auth.user.id, name: auth.user.email, displayName: auth.user.displayName }, creds.map((c) => c.credential_id));
    await this.db.tx.$queryRaw(Prisma.sql`SELECT auth_passkey_challenge_create(${auth.user.id}::uuid, ${sha(o.challenge)}::text, 'register') AS until`);
    return o as unknown as Record<string, unknown>;
  }

  async registerVerify(auth: AuthContext, raw: unknown): Promise<PasskeyItem> {
    const rp = this.need();
    const b = parse(verifyBody, raw);
    const wait = await this.limiter.hit(`passkey-enrol:${auth.user.id}`, ENROL_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.stepUp.require(auth);
    await this.needEnabled();
    await this.needTwoFactor(auth.user.id);
    const ch = challengeOf(b.response);
    const taken = ch ? await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT auth_passkey_challenge_take(${auth.user.id}::uuid, ${sha(ch)}::text, 'register') AS ok`) : [];
    if (!ch || taken[0]?.ok !== true) throw new ProblemException(400, 'validation_failed', { detail: 'This passkey request expired. Start again.' });
    const np = await finishRegistration(rp, b.response, ch);
    if (!np) throw new ProblemException(400, 'validation_failed', { detail: 'The passkey could not be verified.' });
    const rows = await this.db.tx.$queryRaw<{ r: PasskeyItem }[]>(Prisma.sql`SELECT passkey_add(${np.credentialId}::text, ${publicKeyToText(np.publicKey)}::text,
      ${np.signCount}::bigint, ${np.transports}::text[], ${np.deviceType}::text, ${np.backedUp}::boolean, ${b.label}::text) AS r`);
    return rows[0]!.r;
  }

  async removeMine(auth: AuthContext, id: string): Promise<void> {
    const wait = await this.limiter.hit(`passkey-enrol:${auth.user.id}`, ENROL_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.stepUp.require(auth);
    const rows = await this.db.tx.$queryRaw<{ r: boolean }[]>(Prisma.sql`SELECT passkey_revoke(${id}::uuid) AS r`);
    if (!rows[0]!.r) throw problems.notFound();
    // Sessions carry no credential id, so every other live session of the account ends (the current
    // one just proved a step-up and stays), and no unused step-up grant survives the removal.
    await this.db.tx.$queryRaw(Prisma.sql`UPDATE user_sessions SET revoked_at = now(), revoked_by = ${auth.user.id}::uuid, revoke_reason = 'passkey removed'
      WHERE user_id = ${auth.user.id}::uuid AND id <> ${auth.session.id}::uuid AND revoked_at IS NULL RETURNING id`);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT passkey_stepup_grants_revoke(${auth.user.id}::uuid) AS n`);
    if ((await this.policy()).notify_on_revoke) await this.notify(auth.user.id, 'passkey_revoked', 'Passkey revoked', 'A passkey on your account was revoked.');
  }

  // ------------------------------------------------------------------ sign-in (inside a transaction whose signed context names the user)
  /** Options for the second step, or null when the account has no active passkey (or the feature is off): the page then shows only the code. */
  async signInOptions(userId: string): Promise<Record<string, unknown> | null> {
    const rp = this.rp();
    if (!rp) return null;
    const creds = await this.db.tx.$queryRaw<{ credential_id: string }[]>(Prisma.sql`SELECT credential_id FROM auth_passkey_creds(${userId}::uuid)`);
    if (creds.length === 0) return null;
    const discoverable = (await this.policy()).discoverable_enabled;
    const o = await authenticationOptions(rp, discoverable ? [] : creds.map((c) => c.credential_id));
    await this.db.tx.$queryRaw(Prisma.sql`SELECT auth_passkey_challenge_create(${userId}::uuid, ${sha(o.challenge)}::text, 'authenticate') AS until`);
    return o as unknown as Record<string, unknown>;
  }

  /** ok, or a reason: bad (does not verify or unknown key or expired challenge) | clone (the counter did not move forward). */
  async signInVerify(userId: string, response: Record<string, unknown>): Promise<'ok' | 'bad' | 'clone' | 'revoked'> {
    const rp = this.rp();
    const ch = challengeOf(response);
    if (!rp || !ch) return 'bad';
    const handle = userHandleOf(response);
    if (handle && handle !== userId) return 'bad';
    const st = await this.db.tx.$queryRaw<{ r: string }[]>(Prisma.sql`SELECT auth_passkey_status(${userId}::uuid, ${String(response.id ?? '')}::text) AS r`).catch((err) => { console.warn('passkeys.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return []; });
    if (st[0]?.r === 'revoked') {
      if ((await this.policy()).notify_on_revoke) await this.notify(userId, 'passkey_revoked', 'Revoked passkey refused', 'A revoked passkey was presented and refused.');
      return 'revoked';
    }
    const taken = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT auth_passkey_challenge_take(${userId}::uuid, ${sha(ch)}::text, 'authenticate') AS ok`);
    if (taken[0]?.ok !== true) return 'bad';
    const creds = await this.db.tx.$queryRaw<{ credential_id: string; public_key: string; sign_count: bigint; transports: string[] }[]>(
      Prisma.sql`SELECT credential_id, public_key, sign_count, transports FROM auth_passkey_creds(${userId}::uuid)`);
    const c = creds.find((x) => x.credential_id === response.id);
    if (!c) return 'bad';
    const v = await finishAuthentication(rp, response, ch, { credentialId: c.credential_id, publicKey: publicKeyFromText(c.public_key), signCount: Number(c.sign_count), transports: c.transports });
    if (!v) return 'bad';
    const used = await this.db.tx.$queryRaw<{ r: string }[]>(Prisma.sql`SELECT auth_passkey_used(${userId}::uuid, ${c.credential_id}::text, ${v.newCounter}::bigint) AS r`);
    if (used[0]!.r === 'clone' && (await this.policy()).notify_on_clone) {
      await this.notify(userId, 'passkey_clone_refused', 'Passkey clone refused', 'A passkey whose counter did not move forward was refused. Revoke it if this was not you.');
    }
    return used[0]!.r === 'ok' ? 'ok' : used[0]!.r === 'clone' ? 'clone' : 'bad';
  }

  // ---------------------------------------------------------- fresh step-up for high-assurance signing (trust 22)
  async stepUpOptions(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const rp = this.need();
    const b = parse(z.object({ purpose: z.string().trim().min(1).max(80), context_hash: z.string().regex(/^[0-9a-f]{64}$/) }).strict(), raw);
    const wait = await this.limiter.hit(`passkey-stepup:${auth.user.id}`, ENROL_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.needEnabled();
    const creds = await this.db.tx.$queryRaw<{ credential_id: string }[]>(Prisma.sql`SELECT credential_id FROM auth_passkey_creds(${auth.user.id}::uuid)`);
    if (creds.length === 0) throw new ProblemException(409, 'invalid_transition', { detail: 'No active passkey on this account.' });
    const o = await authenticationOptions(rp, (await this.policy()).discoverable_enabled ? [] : creds.map((c) => c.credential_id));
    await this.db.tx.$queryRaw(Prisma.sql`SELECT auth_passkey_challenge_create(${auth.user.id}::uuid, ${sha(o.challenge)}::text, 'stepup_signing') AS until`);
    return { ...o, purpose: b.purpose, context_hash: b.context_hash } as unknown as Record<string, unknown>;
  }

  async stepUpVerify(auth: AuthContext, raw: unknown): Promise<{ grant_id: string; purpose: string; expires_at: Date }> {
    const rp = this.need();
    const b = parse(z.object({
      purpose: z.string().trim().min(1).max(80), context_hash: z.string().regex(/^[0-9a-f]{64}$/), response: assertion,
    }).strict(), raw);
    const wait = await this.limiter.hit(`passkey-stepup:${auth.user.id}`, ENROL_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    await this.needEnabled();
    const handle = userHandleOf(b.response);
    if (handle && handle !== auth.user.id) throw problems.forbidden('action_forbidden', 'That passkey belongs to another account.');
    const st = await this.db.tx.$queryRaw<{ r: string }[]>(Prisma.sql`SELECT auth_passkey_status(${auth.user.id}::uuid, ${String(b.response.id ?? '')}::text) AS r`).catch((err) => { console.warn('passkeys.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return []; });
    if (st[0]?.r === 'revoked') {
      if ((await this.policy()).notify_on_revoke) await this.notify(auth.user.id, 'passkey_revoked', 'Revoked passkey refused', 'A revoked passkey was presented for signing step-up and refused.');
      throw problems.forbidden('action_forbidden', 'That passkey is revoked.');
    }
    const ch = challengeOf(b.response);
    const taken = ch ? await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT auth_passkey_challenge_take(${auth.user.id}::uuid, ${sha(ch)}::text, 'stepup_signing') AS ok`) : [];
    if (!ch || taken[0]?.ok !== true) throw new ProblemException(400, 'validation_failed', { detail: 'This step-up request expired. Start again.' });
    const creds = await this.db.tx.$queryRaw<{ credential_id: string; public_key: string; sign_count: bigint; transports: string[] }[]>(
      Prisma.sql`SELECT credential_id, public_key, sign_count, transports FROM auth_passkey_creds(${auth.user.id}::uuid)`);
    const c = creds.find((x) => x.credential_id === b.response.id);
    if (!c) throw problems.forbidden('action_forbidden', 'That passkey is not active on this account.');
    const v = await finishAuthentication(rp, b.response, ch, { credentialId: c.credential_id, publicKey: publicKeyFromText(c.public_key), signCount: Number(c.sign_count), transports: c.transports });
    if (!v) throw new ProblemException(400, 'validation_failed', { detail: 'The passkey could not be verified with user verification.' });
    if (Number(c.sign_count) > 0 && v.newCounter <= Number(c.sign_count)) {
      if ((await this.policy()).notify_on_clone) await this.notify(auth.user.id, 'passkey_clone_refused', 'Passkey clone refused', 'A passkey whose counter did not move forward was refused at signing step-up.');
      throw problems.forbidden('action_forbidden', 'That passkey looks cloned and was refused.');
    }
    await this.db.tx.$queryRaw(Prisma.sql`UPDATE auth_passkey SET sign_count = ${v.newCounter}::bigint, last_used_at = now() WHERE user_id = ${auth.user.id}::uuid AND credential_id = ${c.credential_id} AND revoked_at IS NULL RETURNING credential_id`);
    const secs = (await this.policy()).stepup_signing_seconds;
    const rows = await this.db.tx.$queryRaw<{ r: { grant_id: string; expires_at: string } }[]>(Prisma.sql`
      SELECT passkey_stepup_grant_create(${b.purpose}::text, ${b.context_hash}::text, ${c.credential_id}::text, ${secs}::int) AS r`);
    return { grant_id: rows[0]!.r.grant_id, purpose: b.purpose, expires_at: new Date(rows[0]!.r.expires_at) };
  }

  /** The signing door: consumes one fresh grant bound to this purpose and context, exactly once. */
  async requireFreshSigningGrant(auth: AuthContext, grantId: string, purpose: string, contextHash: string): Promise<void> {
    const rows = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`
      SELECT passkey_stepup_grant_consume(${grantId}::uuid, ${purpose}::text, ${contextHash}::text) AS ok`);
    if (rows[0]?.ok !== true) throw new ProblemException(401, 'step_up_required', { detail: 'A fresh passkey step-up for this signing is required.', step_up_method: 'passkey' });
  }
}
