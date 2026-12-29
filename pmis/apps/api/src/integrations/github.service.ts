import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { RateLimiter } from '../auth/rate-limiter';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { runDbDoor } from '../platform/db-door';
import { visibleTaskId } from '../workflow/visible-task';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';
import {
  applyRepoFieldMapping, githubReleaseCall, parseReleaseResult, parseRepoEvent,
  pullAllPages, releaseIdempotencyKey, repoActivationVerdict, repoCatalogEntry,
  repoCommentCall, repoDeletePlan, repoFingerprint, repoProbeCall,
  repoRetryable, repoRetryDelayMs, repoSyncDecision, REPO_MAX_ATTEMPTS,
  validateRepoFieldMapping, verifyRepoWebhook, REPO_HOSTS,
  type RepoConflictPolicy, type RepoFieldMapping, type RepoProvider,
} from './repo-providers';
import { requestPinnedHttpsBody, resolveWebhookUrl } from './pinned-https';

type Json = Record<string, unknown>;

const reason = z.string().trim().min(3).max(500);
const saveRepoBody = z.object({
  provider: z.enum(['github', 'gitlab', 'bitbucket']).optional(),
  full_name: z.string().trim().min(3).max(200),
  webhook_secret: z.string().min(16).max(200),
  api_token: z.string().min(8).max(500).optional(),
  clear_api_token: z.boolean().optional(),
  active: z.boolean().optional(),
  region_id: z.number().int().positive().nullable().optional(),
  field_mapping: z.record(z.string(), z.string()).optional(),
  conflict_policy: z.enum(['manual', 'external_wins', 'local_wins']).optional(),
  sync_direction: z.enum(['inbound', 'two_way', 'outbound']).optional(),
  reason,
}).strict();
const testRepoBody = z.object({ reason }).strict();
const commentRepoBody = z.object({
  external_id: z.string().trim().min(1).max(50),
  text: z.string().trim().min(1).max(5000),
  reason,
}).strict();
const releaseRepoBody = z.object({
  tag: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(200),
  notes: z.string().max(20000).optional(),
  prerelease: z.boolean().optional(),
  reason,
}).strict();
const deleteRepoBody = z.object({ reason }).strict();
const syncRepoBody = z.object({ reason }).strict();
const requeueRepoBody = z.object({ delivery_id: z.string().trim().min(1).max(500), reason }).strict();

const TASK_REF = /task:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
const RECORD_REF = /record:([a-z][a-z_]{1,30}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

/** A webhook burst is legitimate (one push fans out to many check runs); the limit only stops a flood. */
const WEBHOOK_LIMIT_PER_IP = 120;
const WEBHOOK_WINDOW_MS = 60_000;

/**
 * FT-14 (migration 4263): GitHub integration, inbound only. GitHub posts PR and CI events; the API verifies the HMAC
 * signature with the repository's stored webhook secret, records the delivery id (a redelivery is never processed
 * twice) and links the PR to a task or a record by reference (task:<uuid> / record:<key>:<uuid> in the PR title or
 * body). Read-only first: nothing is written back to GitHub. The task and record ids are references, not foreign keys
 * — a task or record can be deleted without breaking the link history. A PR carries one link row: the first task
 * reference and the first record reference win; a PR that names several tasks links only the first.
 * This is the GitHub adapter. It stands alone until the generic inbound webhook receiver (FT-06, #2101→#2139→#2142)
 * lands; when it does, this adapter plugs into it and the route below becomes its handler.
 */
@Injectable()
export class GithubService {
  private readonly log = new Logger(GithubService.name);

  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private encKey(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw new ProblemException(500, 'internal_error', { detail: 'The webhook secret key is not configured.' });
    return k;
  }

  private door(sql: Prisma.Sql): Promise<Json> {
    // Public endpoints run without a request transaction, so the door
    // runs in its own transaction there (see platform/db-door).
    return runDbDoor(this.db, 'github', sql, {}, true);
  }

  /** GET /settings/integrations/github/repos (System Admin): every repository, with its link count. */
  async listRepos(): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'view');
    const rows = await this.db.tx.$queryRaw<{ r: Json[] }[]>(Prisma.sql`SELECT github_repos_json() AS r`);
    return { items: rows[0]?.r ?? [] };
  }

  /** POST /settings/integrations/github/repos: creates or updates a repository (the secret is stored encrypted). */
  async saveRepo(raw: unknown): Promise<Json> {
    // Admin first, before validation: a non-admin gets 403 whatever the body holds (the door re-checks in the database).
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(saveRepoBody, raw);
    const provider = b.provider ?? 'github';
    // The central catalogue (packages 11/32/52) is the provider register:
    // a provider with no catalogue entry is never saved.
    if (!repoCatalogEntry(provider)) {
      throw problems.validation([{ path: '/provider', code: 'invalid', message: 'Unknown repository provider.' }]);
    }
    const fullName = b.full_name.trim().toLowerCase();
    // Reuse the stored sealed envelope when the plaintext is unchanged, so
    // the exact-config fingerprint (over the ciphertexts) survives the
    // save-off -> test/ping -> activate flow; a real rotation re-seals and
    // changes the fingerprint, which the database gate then refuses until
    // the new pair is tested.
    const existingRows = await this.db.tx.$queryRaw<{ r: Json | null }[]>(
      Prisma.sql`SELECT github_repo_by_provider_name(${provider}::text, ${fullName}::text) AS r`);
    const existing = existingRows[0]?.r ?? null;
    const reuse = (aad: string, plain: string, stored: unknown): string | null => {
      if (typeof stored !== 'string' || !stored) return null;
      try {
        return decryptSecret(this.encKey(), aad, stored).toString('utf8') === plain ? stored : null;
      } catch { return null; }
    };
    const enc = reuse(fullName, b.webhook_secret, existing?.webhook_secret_enc)
      ?? encryptSecret(this.encKey(), fullName, Buffer.from(b.webhook_secret, 'utf8'));
    // OFF by default (point 2/4): activation needs a recorded test/ping for
    // the exact fingerprint, enforced again in github_repo_save (999985).
    const payload: Json = { provider, full_name: fullName, webhook_secret_enc: enc, active: b.active ?? false };
    if (b.api_token) {
      payload.api_token_enc = reuse(`repo-token:${provider}:${fullName}`, b.api_token, existing?.api_token_enc)
        ?? encryptSecret(this.encKey(), `repo-token:${provider}:${fullName}`, Buffer.from(b.api_token, 'utf8'));
    } else if (b.clear_api_token) payload.api_token_enc = null;
    if (b.region_id !== undefined) payload.region_id = b.region_id;
    if (b.field_mapping !== undefined) {
      const checked = validateRepoFieldMapping(b.field_mapping);
      if (!checked.ok) {
        throw problems.validation(checked.errors.map((message) => ({ path: '/field_mapping', code: 'invalid', message })));
      }
      payload.field_mapping = checked.mapping;
    }
    if (b.conflict_policy !== undefined) payload.conflict_policy = b.conflict_policy;
    if (b.sync_direction !== undefined) payload.sync_direction = b.sync_direction;
    // Activation verdict (point 4) over the exact effective configuration
    // (mapping/conflict/direction included in the fingerprint): a new
    // repository, a re-activation, or a secret/token/mapping/policy/
    // direction change while activating needs a recorded test/ping for
    // that fingerprint. The database gate in github_repo_save re-checks
    // the same rule (with the 24-hour freshness window).
    const effMapping = (payload.field_mapping as RepoFieldMapping | undefined)
      ?? validateRepoFieldMapping(existing?.field_mapping ?? {}).mapping;
    const effPolicy = (b.conflict_policy ?? existing?.conflict_policy ?? 'manual') as RepoConflictPolicy;
    const effDirection = b.sync_direction
      ?? (typeof existing?.sync_direction === 'string' ? existing.sync_direction : 'inbound');
    const effTokenEnc = 'api_token_enc' in payload
      ? (payload.api_token_enc as string | null)
      : (typeof existing?.api_token_enc === 'string' ? existing.api_token_enc : null);
    const configChanged = !existing || existing.active !== true
      || existing.webhook_secret_enc !== enc
      || ('api_token_enc' in payload && existing.api_token_enc !== payload.api_token_enc)
      || JSON.stringify(effMapping) !== JSON.stringify(validateRepoFieldMapping(existing?.field_mapping ?? {}).mapping)
      || effPolicy !== (existing?.conflict_policy ?? 'manual')
      || effDirection !== (typeof existing?.sync_direction === 'string' ? existing.sync_direction : 'inbound');
    if ((b.active ?? false) && configChanged) {
      const verdict = repoActivationVerdict({
        enabled: true,
        fingerprint: repoFingerprint({ provider, repoFullName: fullName, secretEnc: enc,
          tokenEnc: effTokenEnc, fieldMapping: effMapping, conflictPolicy: effPolicy,
          syncDirection: effDirection }),
        testedFingerprint: typeof existing?.last_test_fingerprint === 'string'
          ? existing.last_test_fingerprint : null,
        testOk: existing?.last_test_status === 'ok',
      });
      if (!verdict.allowed) {
        throw problems.validation([{ path: '/active', code: 'test_connection_required',
          message: 'Save the repository off, run Test Connection (or receive a verified ping), then activate.' }]);
      }
    }
    return this.door(Prisma.sql`SELECT github_repo_save(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
  }

  /** DELETE /settings/integrations/github/repos/:id: complete delete with links and events (999985). */
  async deleteRepo(id: string, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(deleteRepoBody, raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    const repo = await this.repoForTest(id);
    const deleted = await this.door(Prisma.sql`SELECT github_repo_delete(${id}::uuid, ${b.reason}::text) AS r`);
    return { ...deleted, delete_plan: repoDeletePlan(repo.provider) };
  }

  /** The task id, when the caller may see the task in the Site Register (404 otherwise). */
  private visibleTask(rawId: string): Promise<string> {
    return visibleTaskId(this.db, this.access, rawId);
  }

  /** GET /integrations/github/links?task_id=: the PRs linked to a task. */
  async linksForTask(rawTask: string): Promise<Json> {
    const taskId = await this.visibleTask(rawTask);
    const rows = await this.db.tx.$queryRaw<{ r: Json[] }[]>(Prisma.sql`SELECT github_links_for_task(${taskId}::uuid) AS r`);
    return { items: rows[0]?.r ?? [] };
  }

  /** GET /integrations/github/links?register=:&record_id=: the PRs linked to a register record. */
  async linksForRecord(register: string, rawRecord: string): Promise<Json> {
    const recordId = parse(z.string().uuid(), rawRecord);
    if (!/^[a-z][a-z_]{1,30}$/.test(register)) throw problems.notFound();
    const r = await this.db.tx.$queryRaw<{ region_id: number }[]>`SELECT region_id FROM register_records WHERE id = ${recordId}::uuid AND register_key = ${register} AND is_current`;
    const rec = r[0];
    if (!rec) throw problems.notFound('The record does not exist or is not visible to you.');
    const regions = await this.access.requireRegions('sites', 'view');
    if (regions !== null && !regions.includes(rec.region_id)) throw problems.notFound('The record does not exist or is not visible to you.');
    const rows = await this.db.tx.$queryRaw<{ r: Json[] }[]>(Prisma.sql`SELECT github_links_for_record(${register}::text, ${recordId}::uuid) AS r`);
    return { items: rows[0]?.r ?? [] };
  }

  /** HMAC-SHA256 over the raw body, `sha256=<hex>`; a missing or malformed signature is false, never an exception. */
  verifySignature(secret: Buffer, rawBody: Buffer | undefined, signature: string | undefined): boolean {
    return verifyRepoWebhook('github', secret.toString('utf8'),
      rawBody?.toString('utf8') ?? '', { 'x-hub-signature-256': signature });
  }

  private ciStatus(payload: Record<string, unknown>): 'pending' | 'success' | 'failure' {
    if (payload.status !== 'completed') return 'pending';
    switch (payload.conclusion) {
      case 'success':
      case 'neutral':
      case 'skipped':
        return 'success';
      case 'failure':
      case 'cancelled':
      case 'timed_out':
      case 'action_required':
        return 'failure';
      default:
        return 'pending';
    }
  }

  /**
   * POST /integrations/github/webhook (no session). Unknown or inactive repositories answer 200 "ignored" — the same
   * answer whatever the signature is, so the endpoint never confirms whether a repository is configured; a known
   * repository with a bad or missing signature answers the same 200 "ignored" (REP1-P-M4: the 401 it used to
   * answer let anyone probe which repositories are configured). The mismatch is logged server-side and nothing is
   * recorded or dispatched. Every other failure after verification is a 200 with a note: GitHub retries 5xx
   * deliveries, and a redelivery of a handled event is a duplicate, not an error.
   */
  async handleWebhook(event: string, delivery: string, signature: string | undefined, rawBody: Buffer | undefined, body: Record<string, unknown>, ip: string | null): Promise<Json> {
    const wait = await this.limiter.hit(`github-webhook:ip:${ip ?? 'unknown'}`, WEBHOOK_LIMIT_PER_IP, WEBHOOK_WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
    if (!event || !delivery) throw new ProblemException(400, 'validation_failed', { detail: 'A GitHub event needs its event and delivery ids.' });
    const fullName = (body.repository as Record<string, unknown> | undefined)?.full_name;
    if (typeof fullName !== 'string') return { ok: true, note: 'ignored: no repository' };
    // The repository row and its encrypted secret are read in one signed context ('github_webhook_lookup', migration 9399); the writers' context
    // ('github_webhook') is opened only after the signature below is valid.
    const lookupCtx = jobContext('github_webhook_lookup');
    const found = await this.db.client.$transaction(
      async (tx) => {
        await applyContext(tx, lookupCtx);
        const repoRows = await tx.$queryRaw<{ r: Json | null }[]>(Prisma.sql`SELECT github_repo_for_full_name(${fullName}::text) AS r`);
        const r = repoRows[0]?.r as { id: string; full_name: string; active: boolean } | null;
        if (!r || (!r.active && event !== 'ping')) return null;
        const rows = await tx.$queryRaw<{ s: string | null }[]>(Prisma.sql`SELECT github_repo_secret(${r.id}::uuid) AS s`);
        return { repo: r, enc: rows[0]?.s ?? null };
      },
      { maxWait: 10_000, timeout: 30_000 },
    );
    if (!found) return { ok: true, note: 'ignored' };
    const repo = found.repo;
    const enc = found.enc;
    if (!enc) return { ok: true, note: 'ignored' };
    let secret: Buffer;
    try {
      secret = decryptSecret(this.encKey(), repo.full_name, enc);
    } catch {
      throw new ProblemException(500, 'internal_error', { detail: 'The stored webhook secret cannot be read.' });
    }
    if (!this.verifySignature(secret, rawBody, signature)) {
      // REP1-P-M4: no repo-existence oracle. A bad or missing signature answers the same 200 "ignored" as an
      // unknown repository; the mismatch is logged server-side and nothing is recorded or dispatched.
      this.log.warn('github webhook signature mismatch');
      return { ok: true, note: 'ignored' };
    }
    const pr = (body.pull_request ?? body.check_run ?? body.check_suite ?? body.workflow_run) as Record<string, unknown> | undefined;
    const prNumber = typeof pr?.number === 'number' ? pr.number : typeof (body as Record<string, unknown>).number === 'number' ? ((body as Record<string, unknown>).number as number) : null;
    const action = typeof body.action === 'string' ? body.action : null;
    // The writers (github_event_seen / _mark / github_link_upsert / github_link_ci) refuse a caller without the signed job context
    // 'github_webhook' (migration 9398). It is opened only here, after the delivery signature was verified, and the whole delivery runs in it.
    const ctx = jobContext('github_webhook');
    const asWebhook = <T>(fn: () => Promise<T>): Promise<T> =>
      this.db.client.$transaction(
        async (tx) => {
          await applyContext(tx, ctx);
          return this.db.runIn(tx, fn, ctx);
        },
        { maxWait: 10_000, timeout: 30_000 },
      );
    try {
      return await asWebhook(async () => {
        const seenRows = await this.db.tx.$queryRaw<{ github_event_seen: boolean }[]>(Prisma.sql`SELECT github_event_seen(${delivery}::text, ${repo.id}::uuid, ${event}::text, ${action}::text, ${prNumber}::integer) AS github_event_seen`);
        if (seenRows[0]?.github_event_seen) return { ok: true, note: 'duplicate delivery' };
        // The dispatch below is idempotent (upsert + CI update), so a redelivery that arrives while this one is still
        // running can only repeat the same writes.
        return this.dispatch(event, delivery, repo, body, pr);
      });
    } catch (e) {
      // A failure rolls the delivery back; it is recorded on the delivery row (unprocessed, with the error) in a transaction of its own, not hidden.
      const detail = e instanceof Error ? e.message : 'unknown error';
      try {
        await asWebhook(async () => {
          await this.db.tx.$queryRaw(Prisma.sql`SELECT github_event_seen(${delivery}::text, ${repo.id}::uuid, ${event}::text, ${action}::text, ${prNumber}::integer)`);
          await this.db.tx.$executeRaw`SELECT github_event_mark(${delivery}::text, false, ${`error: ${detail}`}::text)`;
        });
      } catch {
        this.log.warn('github webhook failure could not be recorded');
      }
      throw e;
    }
  }


  /** Admin read of one repository with its sealed token (server only). */
  private async repoForTest(id: string): Promise<{ id: string; provider: RepoProvider; full_name: string; active: boolean; token: string | null; secretEnc: string; tokenEnc: string | null; field_mapping: RepoFieldMapping; conflict_policy: RepoConflictPolicy; sync_direction: string }> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ r: Json | null }[]>(Prisma.sql`SELECT github_repo_for_test(${id}::uuid) AS r`);
    const r = rows[0]?.r;
    if (!r) throw problems.notFound();
    const provider = (r.provider as RepoProvider) ?? 'github';
    const fullName = String(r.full_name);
    let token: string | null = null;
    if (typeof r.api_token_enc === 'string' && r.api_token_enc) {
      token = decryptSecret(this.encKey(), `repo-token:${provider}:${fullName}`, r.api_token_enc).toString('utf8');
    }
    const checked = validateRepoFieldMapping(r.field_mapping ?? {});
    return { id, provider, full_name: fullName, active: r.active === true, token,
      secretEnc: typeof r.webhook_secret_enc === 'string' ? r.webhook_secret_enc : '',
      tokenEnc: typeof r.api_token_enc === 'string' && r.api_token_enc ? r.api_token_enc : null,
      field_mapping: checked.mapping,
      conflict_policy: (r.conflict_policy as RepoConflictPolicy) ?? 'manual',
      sync_direction: typeof r.sync_direction === 'string' ? r.sync_direction : 'inbound' };
  }

  /** One pinned-https call to a fixed official provider host; never a redirect, never the token in a log. */
  private async providerCall(call: { method?: string; url: string; headers: Record<string, string>; body?: string },
    opts: { idempotent?: boolean } = {}):
    Promise<{ status: number; headers: Record<string, string>; body: string }> {
    // The sealed token only ever leaves to a fixed official provider host.
    let host = '';
    try { host = new URL(call.url).host; } catch { host = ''; }
    if (!Object.values(REPO_HOSTS).includes(host)) {
      throw new ProblemException(422, 'validation_failed', { detail: 'The provider address is not an official repository host.' });
    }
    const resolved = await resolveWebhookUrl(call.url);
    if ('error' in resolved) throw new ProblemException(422, 'validation_failed', { detail: 'The provider address is not a public https address.' });
    // Bounded retry (point 7): 429/5xx only, Retry-After honoured, the
    // sealed token never leaves the Authorization header of the pinned call.
    let last: { status: number; headers: Record<string, string>; body: string } | null = null;
    const attempts = (call.method ?? 'GET') === 'GET' || opts.idempotent ? REPO_MAX_ATTEMPTS : 1;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const res = await requestPinnedHttpsBody(resolved.target, {
        method: call.method ?? 'GET', headers: call.headers, body: call.body,
        timeoutMs: 15_000, maxResponseBytes: 1_000_000,
      });
      last = { status: res.status, headers: res.headers, body: res.body.toString('utf8') };
      if (!repoRetryable(res.status) || attempt === attempts - 1) return last;
      const retryAfter = Number(res.headers['retry-after']);
      await new Promise((r) => setTimeout(r, repoRetryDelayMs(attempt, Number.isFinite(retryAfter) ? retryAfter : null)));
    }
    return last!;
  }

  /** Record a delivery outcome with its replay payload (DLQ requeue replays it). */
  private async recordDelivery(id: string, deliveryId: string, event: string, note: string,
    ok: boolean, payload: Json): Promise<Json> {
    return this.door(Prisma.sql`SELECT repo_delivery_record_payload(${id}::uuid, ${deliveryId}::text, ${event}::text, ${note}::text, ${ok}::boolean, ${JSON.stringify(payload)}::jsonb) AS r`);
  }

  /** True when this exact delivery already succeeded (dedupe before calling out). */
  private async deliveryDone(id: string, deliveryId: string): Promise<boolean> {
    const rows = await this.db.tx.$queryRaw<{ r: boolean }[]>(
      Prisma.sql`SELECT repo_delivery_done(${id}::uuid, ${deliveryId}::text) AS r`);
    return rows[0]?.r === true;
  }

  /**
   * POST /settings/integrations/github/repos/:id/test (packages 11/32/52):
   * probe the provider identity door with the sealed token through
   * pinned-https and record the result for the exact fingerprint in the
   * database; activation is refused without this fresh pass (999985).
   */
  async testRepo(id: string, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(testRepoBody, raw);
    const repo = await this.repoForTest(id);
    const fingerprint = repoFingerprint({ provider: repo.provider, repoFullName: repo.full_name,
      secretEnc: repo.secretEnc, tokenEnc: repo.tokenEnc, fieldMapping: repo.field_mapping,
      conflictPolicy: repo.conflict_policy, syncDirection: repo.sync_direction });
    let ok = false;
    let detail = 'No API token is stored; receive a verified ping or store a token first.';
    if (repo.token) {
      try {
        const res = await this.providerCall(repoProbeCall(repo.provider, repo.token));
        ok = res.status >= 200 && res.status < 300;
        detail = ok ? 'The provider accepted the sealed token.' : `The provider answered ${res.status}.`;
      } catch (e) {
        detail = e instanceof Error ? e.message.slice(0, 200) : 'The provider could not be reached.';
      }
    }
    const recorded = await this.door(Prisma.sql`SELECT repo_record_test(${id}::uuid, ${fingerprint}::text, ${ok}::boolean, ${b.reason}::text) AS r`);
    return { ok, provider: repo.provider, full_name: repo.full_name, fingerprint, detail, repo: recorded };
  }

  /** Write-back comment on the linked issue/PR (point 6), delivery recorded with dedupe. */
  async commentRepo(id: string, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(commentRepoBody, raw);
    const repo = await this.repoForTest(id);
    if (!repo.active) throw new ProblemException(409, 'invalid_transition', { detail: 'The repository is not active.' });
    if (repo.sync_direction === 'inbound') throw new ProblemException(409, 'invalid_transition', { detail: 'The sync direction is inbound only; set it to two-way or outbound to write back.' });
    if (!repo.token) throw new ProblemException(409, 'invalid_transition', { detail: 'No API token is stored for this repository.' });
    const deliveryId = 'comment:' + createHash('sha256')
      .update([repo.provider, repo.full_name, b.external_id, b.text].join('|')).digest('hex');
    if (await this.deliveryDone(id, deliveryId)) {
      return { ok: true, duplicate: true, provider: repo.provider, external_id: b.external_id };
    }
    const res = await this.providerCall(repoCommentCall(repo.provider, repo.full_name, b.external_id, repo.token, b.text));
    const ok = res.status >= 200 && res.status < 300;
    await this.recordDelivery(id, deliveryId, 'comment',
      `comment ${ok ? 'posted' : `refused ${res.status}`}`, ok,
      { external_id: b.external_id, text: b.text });
    return { ok, status: res.status, provider: repo.provider, external_id: b.external_id };
  }

  /** Native GitHub Releases publishing (package 32), idempotent by repo+tag, delivery recorded. */
  async publishRelease(id: string, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(releaseRepoBody, raw);
    const repo = await this.repoForTest(id);
    if (repo.provider !== 'github') throw new ProblemException(422, 'validation_failed', { detail: 'Release publishing is the GitHub carrier (package 32).' });
    if (!repo.active || !repo.token) throw new ProblemException(409, 'invalid_transition', { detail: 'The repository must be active with a stored API token.' });
    if (repo.sync_direction === 'inbound') throw new ProblemException(409, 'invalid_transition', { detail: 'The sync direction is inbound only; set it to two-way or outbound to publish.' });
    const idempotencyKey = releaseIdempotencyKey(repo.full_name, b.tag);
    if (await this.deliveryDone(id, idempotencyKey)) {
      return { ok: true, alreadyExists: true, duplicate: true, tag: b.tag, idempotency_key: idempotencyKey };
    }
    const res = await this.providerCall(githubReleaseCall(repo.token, {
      repoFullName: repo.full_name, tag: b.tag, name: b.name,
      notes: b.notes ?? '', prerelease: b.prerelease ?? false, idempotencyKey,
    }), { idempotent: true });
    let payload: unknown = null;
    try { payload = JSON.parse(res.body); } catch { payload = null; }
    const out = parseReleaseResult(res.status, payload);
    await this.recordDelivery(id, idempotencyKey, 'release',
      `release ${b.tag} ${out.ok ? (out.alreadyExists ? 'already exists' : 'published') : `refused ${res.status}`}`,
      out.ok, { tag: b.tag, name: b.name, notes: b.notes ?? '', prerelease: b.prerelease ?? false });
    return { ...out, status: res.status, tag: b.tag, idempotency_key: idempotencyKey };
  }

  /**
   * POST /settings/integrations/github/repos/:id/sync (point 6): pull every
   * issue page (full pagination, no 100 cap) through pinned-https, apply the
   * repository's custom field mapping, and land the result locally on
   * github_links through repo_sync_apply (conflict policy enforced in the
   * database, one audited transaction, outbox by trigger). A failed pull is
   * recorded as a dead-letter delivery, never silently dropped.
   */
  async syncRepo(id: string, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(syncRepoBody, raw);
    const repo = await this.repoForTest(id);
    if (!repo.active || !repo.token) throw new ProblemException(409, 'invalid_transition', { detail: 'The repository must be active with a stored API token.' });
    if (repo.sync_direction === 'outbound') throw new ProblemException(409, 'invalid_transition', { detail: 'The sync direction is outbound only; set it to inbound or two-way to pull.' });
    const seg = repo.full_name.split('/').map(encodeURIComponent).join('/');
    const first = repo.provider === 'github'
      ? `https://api.github.com/repos/${seg}/issues?state=all&per_page=100`
      : repo.provider === 'gitlab'
        ? `https://gitlab.com/api/v4/projects/${encodeURIComponent(repo.full_name)}/issues?per_page=100`
        : `https://api.bitbucket.org/2.0/repositories/${seg}/issues?pagelen=100`;
    const auth = repo.provider === 'gitlab'
      ? { 'private-token': repo.token } : { authorization: `Bearer ${repo.token}` };
    let items: Json[];
    try {
      items = await pullAllPages<Json>(repo.provider, first, async (url) => {
        const res = await this.providerCall({ url, headers: auth });
        if (res.status < 200 || res.status >= 300) throw new Error(`provider answered ${res.status}`);
        let body: unknown = null;
        try { body = JSON.parse(res.body); } catch { body = null; }
        const list = Array.isArray(body) ? body as Json[]
          : Array.isArray((body as { values?: unknown })?.values) ? (body as { values: Json[] }).values : [];
        return { headers: res.headers, body, items: list };
      });
    } catch (e) {
      const detail = e instanceof Error ? e.message.slice(0, 200) : 'sync failed';
      await this.recordDelivery(id, `sync:${repo.provider}:${repo.full_name}`, 'sync',
        `sync failed: ${detail}`, false, {});
      throw new ProblemException(502, 'upstream_error', { detail: `The provider sync failed and was recorded for retry: ${detail}` });
    }
    // Conflict decision per item (repoSyncDecision) against the current
    // local link row; repo_sync_apply honours the decision it is given
    // and only falls back to its own rule when none travels with the item.
    const localRows = await this.db.tx.$queryRaw<{ r: Json[] }[]>(
      Prisma.sql`SELECT repo_links_for_sync(${id}::uuid) AS r`);
    const localByKey = new Map<string, Json>();
    for (const row of localRows[0]?.r ?? []) {
      localByKey.set(`${String(row.external_kind)}:${String(row.pr_number)}`, row);
    }
    const mapped = items.map((item) => {
      const kind = item.pull_request ? 'pull_request' : 'issue';
      const fields = applyRepoFieldMapping(item, repo.field_mapping);
      const local = fields.external_id ? localByKey.get(`${kind}:${fields.external_id}`) : undefined;
      const state = ['closed', 'merged'].includes((fields.state ?? '').toLowerCase())
        ? (fields.state ?? '').toLowerCase()
        : ['declined', 'superseded'].includes((fields.state ?? '').toLowerCase()) ? 'closed' : 'open';
      const decision = repoSyncDecision({
        policy: repo.conflict_policy,
        localTitle: typeof local?.pr_title === 'string' ? local.pr_title : null,
        localState: typeof local?.state === 'string' ? local.state : null,
        localUpdatedAt: typeof local?.external_updated_at === 'string' ? local.external_updated_at : null,
        mapped: { ...fields, title: fields.title ?? '', state },
      });
      return { kind, mapped: fields, decision: decision.action, decision_reason: decision.reason };
    });
    const applied = await this.door(Prisma.sql`SELECT repo_sync_apply(${id}::uuid, ${JSON.stringify(mapped)}::jsonb, ${`sync:${repo.provider}:${repo.full_name}:${Date.now()}`}::text, ${b.reason}::text) AS r`);
    // A successful pull clears the standing sync failure/DLQ row.
    await this.recordDelivery(id, `sync:${repo.provider}:${repo.full_name}`, 'sync', 'sync ok', true, {});
    return { ...applied, provider: repo.provider, full_name: repo.full_name, pulled: items.length };
  }

  /** GET /settings/integrations/github/repos/:id/dead-letters: failed deliveries awaiting retry. */
  async deadLetters(id: string): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ r: Json[] }[]>(Prisma.sql`SELECT repo_dead_letters(${id}::uuid) AS r`);
    return { items: rows[0]?.r ?? [] };
  }

  /** POST /settings/integrations/github/repos/:id/dead-letters/requeue. */
  async requeueDeadLetter(id: string, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(requeueRepoBody, raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    const queued = await this.door(Prisma.sql`SELECT repo_dead_letter_requeue(${id}::uuid, ${b.delivery_id}::text, ${b.reason}::text) AS r`);
    // Requeue replays the stored payload now (comment/release/sync); a
    // delivery with no replayable payload only resets its markers.
    const payload = (queued.payload ?? {}) as Json;
    let replay: Json | null = null;
    if (queued.event === 'comment' && typeof payload.external_id === 'string' && typeof payload.text === 'string') {
      replay = await this.commentRepo(id, { external_id: payload.external_id, text: payload.text, reason: b.reason });
    } else if (queued.event === 'release' && typeof payload.tag === 'string') {
      replay = await this.publishRelease(id, {
        tag: payload.tag, name: typeof payload.name === 'string' ? payload.name : payload.tag,
        notes: typeof payload.notes === 'string' ? payload.notes : '',
        prerelease: payload.prerelease === true, reason: b.reason,
      });
    } else if (queued.event === 'sync') {
      replay = await this.syncRepo(id, { reason: b.reason });
    }
    return { ...queued, replayed: replay !== null, replay };
  }

  /**
   * POST /integrations/repos/:provider/webhook (packages 52, no session):
   * GitLab/Bitbucket signed deliveries land on the same register as GitHub:
   * signature verified with the sealed secret, deduped in github_events,
   * pull-request/issue events linked to the local task/record by reference.
   * Unknown, inactive or badly signed deliveries answer the same 200
   * "ignored" (no repository-existence oracle).
   */
  async handleProviderWebhook(providerRaw: string, headers: Record<string, string | undefined>,
    rawBody: Buffer | undefined, body: Record<string, unknown>, ip: string | null): Promise<Json> {
    const wait = await this.limiter.hit(`repo-webhook:ip:${ip ?? 'unknown'}`, WEBHOOK_LIMIT_PER_IP, WEBHOOK_WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
    if (providerRaw !== 'gitlab' && providerRaw !== 'bitbucket') return { ok: true, note: 'ignored' };
    const provider = providerRaw as RepoProvider;
    const eventName = headers['x-gitlab-event'] ?? headers['x-event-key'] ?? '';
    const ev = parseRepoEvent(provider, eventName, body);
    if (!ev.repoFullName) return { ok: true, note: 'ignored' };
    const lookupCtx = jobContext('github_webhook_lookup');
    const found = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, lookupCtx);
      const repoRows = await tx.$queryRaw<{ r: Json | null }[]>(
        Prisma.sql`SELECT github_repo_for_provider(${provider}::text, ${ev.repoFullName}::text) AS r`);
      const r = repoRows[0]?.r as { id: string; full_name: string; active: boolean } | null;
      if (!r || (!r.active && ev.kind !== 'ping')) return null;
      const rows = await tx.$queryRaw<{ s: string | null }[]>(Prisma.sql`SELECT github_repo_secret(${r.id}::uuid) AS s`);
      return { repo: r, enc: rows[0]?.s ?? null };
    }, { maxWait: 10_000, timeout: 30_000 });
    if (!found?.enc) return { ok: true, note: 'ignored' };
    let secret: string;
    try {
      secret = decryptSecret(this.encKey(), found.repo.full_name, found.enc).toString('utf8');
    } catch {
      throw new ProblemException(500, 'internal_error', { detail: 'The stored webhook secret cannot be read.' });
    }
    if (!verifyRepoWebhook(provider, secret, rawBody?.toString('utf8') ?? '', headers)) {
      this.log.warn(`${provider} webhook signature mismatch`);
      return { ok: true, note: 'ignored' };
    }
    const ctx = jobContext('github_webhook');
    return this.db.client.$transaction(async (tx) => {
      await applyContext(tx, ctx);
      return this.db.runIn(tx, async () => {
        const delivery = `${provider}:${ev.dedupeKey}`;
        const seen = await this.db.tx.$queryRaw<{ github_event_seen: boolean }[]>(
          Prisma.sql`SELECT github_event_seen(${delivery}::text, ${found.repo.id}::uuid, ${eventName || ev.kind}::text, ${ev.kind}::text, ${ev.externalId && /^\d+$/.test(ev.externalId) ? Number(ev.externalId) : null}::integer) AS github_event_seen`);
        if (seen[0]?.github_event_seen) return { ok: true, note: 'duplicate delivery' };
        let note = `ignored event ${ev.kind}`;
        if (ev.kind === 'ping') {
          await this.db.tx.$executeRaw(Prisma.sql`SELECT repo_ping_record(${found.repo.id}::uuid)`);
          note = 'ping';
        } else if ((ev.kind === 'pull_request' || ev.kind === 'issue') && ev.externalId && /^\d+$/.test(ev.externalId)) {
          const attrs = (body.object_attributes ?? {}) as Record<string, unknown>;
          const prObj = (body.pullrequest ?? body.issue ?? {}) as Record<string, unknown>;
          const desc = typeof attrs.description === 'string' ? attrs.description
            : typeof (prObj.content as Record<string, unknown> | undefined)?.raw === 'string'
              ? String((prObj.content as Record<string, unknown>).raw) : '';
          const text = ev.title ?? '';
          const refs = `${text}\n${desc}`;
          const taskRef = TASK_REF.exec(refs)?.[1] ?? null;
          const recordMatch = RECORD_REF.exec(refs);
          const saved = await this.door(Prisma.sql`SELECT github_link_upsert(${JSON.stringify({
            repo_id: found.repo.id, pr_number: Number(ev.externalId), pr_title: text,
            external_kind: ev.kind, pr_url: ev.url ?? '', state: ev.state,
            task_id: taskRef, record_register: recordMatch?.[1] ?? null, record_id: recordMatch?.[2] ?? null,
          })}::jsonb) AS r`);
          note = `linked ${ev.kind} #${ev.externalId}` + (saved.task_id ? ` to task ${String(saved.task_id)}` : '');
        }
        await this.db.tx.$executeRaw(Prisma.sql`SELECT github_event_mark(${delivery}::text, true, ${note}::text)`);
        return { ok: true, note };
      }, ctx);
    }, { maxWait: 10_000, timeout: 30_000 });
  }

  private async dispatch(event: string, delivery: string, repo: { id: string; full_name: string; active: boolean }, body: Record<string, unknown>, pr: Record<string, unknown> | undefined): Promise<Json> {
    let note = `ignored event ${event}`;
    if (event === 'ping') {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT repo_ping_record(${repo.id}::uuid)`);
      note = 'ping';
    } else if (event === 'pull_request' && pr && typeof pr.number === 'number') {
      const pull = body.pull_request as Record<string, unknown>;
      const text = `${String(pull.title ?? '')}\n${String(pull.body ?? '')}`;
      const taskMatch = TASK_REF.exec(text);
      const recordMatch = RECORD_REF.exec(text);
      const taskRef = taskMatch?.[1] ?? null;
      const recordRegister = recordMatch?.[1] ?? null;
      const recordId = recordMatch?.[2] ?? null;
      const recordRef = recordRegister && recordId ? { register: recordRegister, id: recordId } : null;
      const state = pull.merged === true ? 'merged' : pull.state === 'closed' ? 'closed' : 'open';
      const expectUrl = `https://github.com/${repo.full_name}/pull/${pr.number}`;
      const prUrl = pull.html_url === expectUrl ? expectUrl : '';
      // The references are validated inside github_link_upsert (an unknown reference is nulled there);
      // the saved link row says whether the task and the record were kept, so dispatch reads no
      // task_instances or register_records itself (the webhook has no session context for row-level security).
      const saved = await this.door(Prisma.sql`SELECT github_link_upsert(${JSON.stringify({ repo_id: repo.id, pr_number: pr.number, pr_title: pull.title ?? '', pr_url: prUrl, state, external_kind: 'pull_request', task_id: taskRef, record_register: recordRef?.register ?? null, record_id: recordRef?.id ?? null })}::jsonb) AS r`);
      const taskId = saved.task_id ? String(saved.task_id) : null;
      const record = saved.record_register && saved.record_id ? { register: String(saved.record_register), id: String(saved.record_id) } : null;
      note = `linked PR #${pr.number} (${state})` + (taskId ? ` to task ${taskId}` : '') + (record ? ` to ${record.register} ${record.id}` : '') + (!taskId && taskRef ? ' (unknown task ref)' : '') + (!record && recordRef ? ' (unknown record ref)' : '');
    } else if (event === 'issues') {
      const issue = (body.issue ?? {}) as Record<string, unknown>;
      const num = typeof issue.number === 'number' ? issue.number : null;
      if (num !== null && !issue.pull_request) {
        const text = `${String(issue.title ?? '')}\n${String(issue.body ?? '')}`;
        const taskRef = TASK_REF.exec(text)?.[1] ?? null;
        const recordMatch = RECORD_REF.exec(text);
        const state = issue.state === 'closed' ? 'closed' : 'open';
        const expectUrl = `https://github.com/${repo.full_name}/issues/${num}`;
        const saved = await this.door(Prisma.sql`SELECT github_link_upsert(${JSON.stringify({
          repo_id: repo.id, pr_number: num, pr_title: issue.title ?? '', external_kind: 'issue',
          pr_url: issue.html_url === expectUrl ? expectUrl : '', state,
          task_id: taskRef, record_register: recordMatch?.[1] ?? null, record_id: recordMatch?.[2] ?? null,
        })}::jsonb) AS r`);
        note = `linked issue #${num} (${state})` + (saved.task_id ? ` to task ${String(saved.task_id)}` : '');
      }
    } else if ((event === 'check_run' || event === 'check_suite' || event === 'workflow_run') && pr) {
      const status = this.ciStatus(pr);
      const pulls = (pr.pull_requests as { number?: unknown }[] | undefined) ?? [];
      const numbers = pulls.map((p) => p.number).filter((n): n is number => typeof n === 'number');
      for (const n of numbers) {
        await this.door(Prisma.sql`SELECT github_link_ci(${repo.id}::uuid, ${n}::integer, ${status}::text) AS r`);
      }
      note = numbers.length > 0 ? `ci ${status} for PR #${numbers.join(', #')}` : `ci ${status} (no linked PR)`;
    }
    await this.db.tx.$executeRaw`SELECT github_event_mark(${delivery}::text, true, ${note}::text)`;
    return { ok: true, note };
  }
}
