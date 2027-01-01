import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { parse } from '../common/zod';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { openPushKey, sealPushKey } from '../common/push-crypto';
import { DbCallService } from '../db/db-call.service';
import { applyContext, jobContext } from '../common/context';
import { vaultForConfig } from '../integrations/framework/secret-vault';
import {
  GITHUB_API_ORIGIN, PAT_FORBIDDEN_SURFACES, PAT_RECIPE, classifyBuildToken,
  evaluatePatProbes, normaliseBuildRepository, parseServerUrlAllowlist,
  type PatForbiddenSurface, type PatProbes,
} from './build-dispatch-policy';
import { bounceDedupKey, normaliseBounceEvents, verifyBounceSignature } from './mail-bounce';
import { SECRET_DEFS, secretDef } from './secret-registry';
import { egressRequest } from '../integrations/egress';
import { loggedFallback } from '../common/logged-fallback';

const reason = z.string().trim().min(3).max(1000);
const rotateBody = z.object({ reason }).strict();
const bounceCfgBody = z.object({
  reason,
  enabled: z.boolean(),
  provider: z.enum(['generic', 'resend', 'sendgrid', 'mailgun', 'ses']),
  suppress_hard_bounce: z.boolean(),
  suppress_complaint: z.boolean(),
  suppress_dropped: z.boolean(),
  soft_bounce_threshold: z.number().int().min(1).max(100),
  soft_window_days: z.number().int().min(1).max(90),
  notify_admins: z.boolean(),
  exempt_mandatory: z.boolean(),
  suppression_days: z.number().int().min(0).max(3650),
  rate_limit_per_minute: z.number().int().min(1).max(10000),
}).strict();
const buildGuardBody = z.object({
  reason,
  dispatch_per_hour: z.number().int().min(1).max(100),
  exchange_per_15min: z.number().int().min(1).max(500),
  release_per_hour: z.number().int().min(1).max(500),
  token_ttl_minutes: z.number().int().min(5).max(30),
  // The only production origins a dispatched build may bake in (exact match,
  // fail closed when empty) and the one repository the build token may touch.
  server_url_allowlist: z.array(z.string().trim().max(300)).max(20).default([]),
  build_repository: z.string().trim().max(140).default(''),
  pat_expires_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
}).strict();
const verifyTokenBody = z.object({ reason }).strict();
const suppressionBody = z.object({
  reason,
  address: z.string().trim().toLowerCase().max(320).regex(/^[^\s@]+@[^\s@.]+\.[^\s@]+$/),
  active: z.boolean(),
}).strict();

/**
 * Security completion (99985): per-secret permissions with rotation wired for
 * every sealed store, the signed mail bounce/complaint webhook with its
 * suppression list, and build-trigger attempt audit. Secret values are
 * unsealed only inside this process during rotation; no answer ever carries
 * one — except a newly generated bounce signing secret, shown once to the
 * admin who rotated it so it can be entered at the provider.
 */
@Injectable()
export class SecurityCompletionService {
  private readonly log = new Logger('SecurityCompletion');
  private webhookHits: number[] = [];

  constructor(
    private readonly door: DbCallService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly stepUp: StepUpService,
  ) {}

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    try {
      return await this.door.result<T>(sql);
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  private encKey(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw problems.badRequest('The encryption key is not configured.');
    return k;
  }

  // ---------------------------------------------------------- secret registry
  async secrets(): Promise<Record<string, unknown>> {
    const inv = await this.one<{ items: Array<Record<string, unknown>> }>(
      Prisma.sql`SELECT secret_inventory() AS r`);
    const items = (inv.items ?? []).map((i) => {
      const def = secretDef(String(i.key));
      return {
        ...i,
        label_en: def?.labelEn ?? String(i.key),
        label_ar: def?.labelAr ?? String(i.key),
        rotation: def?.rotation ?? 'rewrap',
        replace_screen: def?.replaceScreen ?? null,
      };
    });
    return { items, catalogue: SECRET_DEFS.map((d) => d.key) };
  }

  /**
   * Rotate one secret: rewrap its envelope under the active key (fresh IV;
   * integration vault envelopes move to the active master key), or generate a
   * fresh bounce signing secret. Step-up plus the secret's own edit
   * permission (checked again in the database doors).
   */
  async rotateSecret(auth: AuthContext, key: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(rotateBody, raw);
    const def = secretDef(key);
    if (!def) throw problems.notFound('The secret does not exist.');
    await this.stepUp.require(auth);
    if (def.rotation === 'replace') {
      throw new ProblemException(409, 'invalid_transition', {
        detail: `This secret rotates by replacement on its own screen: ${def.replaceScreen}`,
      });
    }
    if (def.rotation === 'generate') {
      const fresh = randomBytes(32).toString('base64url');
      const sealed = encryptSecret(this.encKey(), 'mail-bounce-webhook', Buffer.from(fresh, 'utf8'));
      await this.one(Prisma.sql`SELECT secret_envelope_put(${key}::text, ${sealed}::text, ${null}::text, ${b.reason}::text) AS r`);
      // Shown once, to the rotating admin only, to enter at the provider.
      return { key, rotated: true, signing_secret_once: fresh };
    }
    const envelope = await this.one<string | null>(
      Prisma.sql`SELECT secret_envelope_get(${key}::text) AS r`);
    if (!envelope) {
      throw new ProblemException(409, 'invalid_transition', {
        detail: 'No secret is stored yet. Enter it on its settings screen first, then rotate.',
      });
    }
    const { sealed, keyId } = this.rewrap(key, envelope);
    const r = await this.one<Record<string, unknown>>(
      Prisma.sql`SELECT secret_envelope_put(${key}::text, ${sealed}::text, ${keyId}::text, ${b.reason}::text) AS r`);
    return { ...r, rotation: 'rewrap' };
  }

  private rewrap(key: string, envelope: string): { sealed: string; keyId: string | null } {
    const enc = this.encKey();
    if (key.startsWith('transport.')) {
      const channel = key.slice('transport.'.length);
      const plain = decryptSecret(enc, `notification-transport:${channel}`, envelope);
      return { sealed: encryptSecret(enc, `notification-transport:${channel}`, plain), keyId: null };
    }
    if (key.startsWith('ai.write.')) {
      const plain = decryptSecret(enc, 'ai_write_keys', envelope);
      return { sealed: encryptSecret(enc, 'ai_write_keys', plain), keyId: null };
    }
    if (key.startsWith('mobile.push.') || key === 'mobile.build.github_token') {
      const provider = key === 'mobile.build.github_token' ? 'github_token' : key.slice('mobile.push.'.length);
      const plain = openPushKey(this.config.totpEncKey, provider as 'apns', envelope);
      return { sealed: sealPushKey(this.config.totpEncKey, provider as 'apns', plain), keyId: null };
    }
    if (key.startsWith('integrations.')) {
      const connKey = key.slice('integrations.'.length);
      const vault = vaultForConfig(this.config);
      try {
        return { sealed: vault.rotate(connKey, envelope), keyId: vault.activeKeyId };
      } catch {
        // Legacy envelopes carry the provider kind as authenticated data.
        throw new ProblemException(409, 'invalid_transition', {
          detail: 'This connection secret uses a legacy envelope. Re-enter it on the integration screen to move it into the vault, then rotate.',
        });
      }
    }
    throw problems.notFound('The secret does not exist.');
  }

  // ---------------------------------------------------------- mail bounce
  async bounceState(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT mail_suppressions_list(${200}::int) AS r`);
  }

  async saveBounceCfg(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const { reason: why, ...cfg } = parse(bounceCfgBody, raw);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT mail_bounce_cfg_save(${JSON.stringify(cfg)}::jsonb, ${why}::text) AS r`);
  }

  async setSuppression(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(suppressionBody, raw);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT mail_suppression_set(${b.address}::text, ${b.active}::boolean, ${b.reason}::text) AS r`);
  }

  /**
   * The provider webhook (public door): signature first, then normalise,
   * then record through the database door. Every refusal answers the same
   * 401 and records nothing; a redelivered event is a duplicate, not a
   * second suppression hit.
   */
  async bounceWebhook(
    headers: Record<string, string | string[] | undefined>,
    rawBody: Buffer | undefined,
  ): Promise<{ http: number; body: Record<string, unknown> }> {
    const refused = { http: 401, body: { code: 'unauthenticated', detail: 'Not accepted.' } };
    const cfg = await this.door.clientResult<Record<string, unknown>>(
      Prisma.sql`SELECT mail_bounce_cfg() AS r`).catch(loggedFallback('security-completion:mail_bounce_cfg', ({} as Record<string, unknown>)));
    if (cfg.enabled !== true) return refused;
    const now = Date.now();
    this.webhookHits = this.webhookHits.filter((t) => now - t < 60_000);
    const limit = typeof cfg.rate_limit_per_minute === 'number' ? cfg.rate_limit_per_minute : 120;
    if (this.webhookHits.length >= limit) {
      return { http: 429, body: { code: 'rate_limited', detail: 'Not accepted.' } };
    }
    this.webhookHits.push(now);
    const h = (n: string): string | undefined => {
      const v = headers[n];
      return Array.isArray(v) ? v[0] : v;
    };
    const raw = rawBody?.toString('utf8') ?? '';
    if (!raw || raw.length > 256_000) return refused;
    const sealed = await this.door.clientResult<string | null>(
      Prisma.sql`SELECT mail_bounce_secret_for_server() AS r`).catch(loggedFallback('security-completion:mail_bounce_secret_for_server', null));
    if (!sealed) return refused;
    let secret: string;
    try {
      secret = decryptSecret(this.encKey(), 'mail-bounce-webhook', sealed).toString('utf8');
    } catch {
      return refused;
    }
    if (!verifyBounceSignature(secret, h('x-mail-timestamp'), raw, h('x-mail-signature'), now)) {
      this.log.warn('mail bounce webhook refused: bad signature or stale timestamp');
      return refused;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(raw) as unknown;
    } catch {
      return refused;
    }
    const provider = typeof cfg.provider === 'string' ? cfg.provider : 'generic';
    const events = normaliseBounceEvents(provider, payload);
    if (events.length === 0) return refused;
    const results: Record<string, unknown>[] = [];
    for (const e of events) {
      results.push(await this.door.clientResult<Record<string, unknown>>(
        Prisma.sql`SELECT mail_bounce_record(${provider}::text, ${e.kind}::text, ${e.address}::text,
          ${e.messageId}::text, ${e.detail}::text, ${bounceDedupKey(provider, e, raw)}::text) AS r`));
    }
    return { http: 200, body: { accepted: results.length, results } };
  }

  // ---------------------------------------------------------- build guard
  async buildAttempts(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT mobile_build_attempts_list(${200}::int) AS r`);
  }

  async saveBuildGuardCfg(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const { reason: why, ...cfg } = parse(buildGuardBody, raw);
    await this.stepUp.require(auth);
    const allowlist = parseServerUrlAllowlist(cfg.server_url_allowlist);
    if (!allowlist.ok) {
      throw problems.validation(allowlist.invalid.map((v) => ({
        path: '/server_url_allowlist', code: 'invalid',
        message: `Not a bare https origin: ${v}`,
      })));
    }
    const repository = normaliseBuildRepository(cfg.build_repository);
    if (repository === null) {
      throw problems.validation([{
        path: '/build_repository', code: 'invalid',
        message: 'The build repository is owner/name, or empty while unconfigured.',
      }]);
    }
    const stored = { ...cfg, server_url_allowlist: allowlist.origins, build_repository: repository };
    return this.one(Prisma.sql`SELECT build_guard_cfg_save(${JSON.stringify(stored)}::jsonb, ${why}::text) AS r`);
  }

  /**
   * Verify the stored build token is a fine-grained PAT scoped to Actions
   * read/write on the one configured build repository and nothing else.
   * Step-up first; the token is unsealed only inside this process, probed
   * against the fixed api.github.com host (no redirects, short timeout),
   * never returned or logged, and every verdict — pass or refusal — lands
   * in the build attempt audit. The dispatch probe targets a nonexistent
   * ref, so proving write never creates a run.
   */
  async verifyBuildToken(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    parse(verifyTokenBody, raw);
    await this.stepUp.require(auth);
    const cfg = await this.buildGuardCfg();
    const repository = normaliseBuildRepository(cfg.build_repository) ?? '';
    const audit = (outcome: string, code: string) => this.recordBuildAttempt({
      door: 'pat_verify', platform: null, outcome, reasonCode: code,
      actorId: auth.user?.id ?? null, sourceHash: null,
    });
    const refuse = async (findings: string[]): Promise<never> => {
      await audit('refused', 'pat_verify_refused');
      throw new ProblemException(422, 'validation_failed', {
        detail: `The build token does not meet the fine-grained Actions-only scope: ${findings.join('; ')}`,
      });
    };
    if (!repository) {
      return refuse(['no build repository is configured; set build_repository first']);
    }
    const allowlist = parseServerUrlAllowlist(cfg.server_url_allowlist);
    if (!allowlist.ok || allowlist.origins.length === 0) {
      return refuse(['the server_url allowlist is empty; a dispatched build would have no approved production origin']);
    }
    const envelope = await this.one<string | null>(
      Prisma.sql`SELECT secret_envelope_get(${'mobile.build.github_token'}::text) AS r`);
    if (!envelope) return refuse(['no build token is stored yet']);
    let token: string;
    try {
      token = openPushKey(this.config.totpEncKey, 'github_token' as 'apns', envelope).trim();
    } catch {
      return refuse(['the stored build token cannot be unsealed; re-enter it']);
    }
    const kind = classifyBuildToken(token);
    if (kind !== 'fine_grained_pat') {
      return refuse([`the stored token is a ${kind.replace(/_/g, ' ')}, not a fine-grained personal access token`]);
    }
    const probe = async (method: string, path: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> | null }> => {
      try {
        const res = await egressRequest(`${GITHUB_API_ORIGIN}${path}`, {
          method,
          timeoutMs: 10_000, maxResponseBytes: 1024 * 1024,
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        const json = (await res.json().catch(loggedFallback('security-completion:responseJson', null))) as Record<string, unknown> | null;
        return { status: res.status, json };
      } catch {
        return { status: 0, json: null };
      }
    };
    const repoPath = `/repos/${repository.split('/').map(encodeURIComponent).join('/')}`;
    const repo = await probe('GET', repoPath);
    const workflows = await probe('GET', `${repoPath}/actions/workflows?per_page=1`);
    const dispatchProbeStatuses: number[] = [];
    for (const workflow of ['mobile-android.yml', 'mobile-ios.yml']) {
      const r = await probe('POST', `${repoPath}/actions/workflows/${workflow}/dispatches`,
        { ref: `workspace-pat-verify-${randomBytes(8).toString('hex')}` });
      dispatchProbeStatuses.push(r.status);
      if (r.status === 422) break;
    }
    const forbiddenPaths: Record<PatForbiddenSurface, string> = {
      contents: `${repoPath}/contents`,
      issues: `${repoPath}/issues?per_page=1`,
      pull_requests: `${repoPath}/pulls?per_page=1`,
      collaborators: `${repoPath}/collaborators?per_page=1`,
      hooks: `${repoPath}/hooks?per_page=1`,
      actions_secrets: `${repoPath}/actions/secrets?per_page=1`,
    };
    const forbidden: PatProbes['forbidden'] = {};
    for (const surface of PAT_FORBIDDEN_SURFACES) {
      forbidden[surface] = (await probe('GET', forbiddenPaths[surface])).status;
    }
    const verdict = evaluatePatProbes(repository, {
      repoStatus: repo.status,
      repoFullName: typeof repo.json?.full_name === 'string' ? repo.json.full_name : null,
      workflowsStatus: workflows.status,
      dispatchProbeStatuses,
      forbidden,
    });
    if (!verdict.ok) return refuse(verdict.findings);
    await audit('ok', 'pat_verify_ok');
    return {
      verified: true,
      repository,
      token_kind: kind,
      scope: 'actions:write on the build repository only',
      server_url_allowlist: allowlist.origins,
      pat_expires_at: typeof cfg.pat_expires_at === 'string' ? cfg.pat_expires_at : null,
      recipe: PAT_RECIPE,
    };
  }

  /**
   * Session-less build-guard reads/writes run in a short transaction signed
   * as the connect_mobile_build job: the definer doors beneath require a
   * signed context only this process can sign (9998 door rule), and a bare
   * client call is refused, which would silently drop the attempt audit
   * and fall back to default limits.
   */
  private async sessionless<T>(sql: Prisma.Sql): Promise<T> {
    return this.door.clientTransaction(async (tx) => {
      await applyContext(tx, jobContext('connect_mobile_build'));
      return this.door.runIn(tx, async () => {
        const rows = await this.door.rows<{ r: T }>(sql);
        return rows[0]!.r;
      });
    });
  }

  /** Audit one build attempt in its own transaction; never throws. */
  async recordBuildAttempt(args: {
    door: string; platform: string | null; outcome: string;
    reasonCode: string; actorId: string | null; sourceHash: string | null;
  }): Promise<void> {
    try {
      await this.sessionless(Prisma.sql`
        SELECT mobile_build_attempt_record(${args.door}::text, ${args.platform}::text,
          ${args.outcome}::text, ${args.reasonCode}::text, ${args.actorId}::uuid, ${args.sourceHash}::text) AS r`);
    } catch (e) {
      this.log.warn(`build attempt audit failed: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
    }
  }

  async buildGuardCfg(): Promise<Record<string, unknown>> {
    return this.sessionless<Record<string, unknown>>(
      Prisma.sql`SELECT build_guard_cfg() AS r`).catch(loggedFallback('security-completion:build_guard_cfg', ({} as Record<string, unknown>)));
  }
}
