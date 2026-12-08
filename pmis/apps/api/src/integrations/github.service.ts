import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { RateLimiter } from '../auth/rate-limiter';
import { decryptSecret, encryptSecret, parseEncKey } from '../auth/totp';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { requestPinnedHttps, resolveWebhookUrl } from './outbound.service';
import { applyContext, jobContext } from '../logs/context';

type Json = Record<string, unknown>;

const reason = z.string().trim().min(3).max(500);
const saveRepoBody = z.object({
  full_name: z.string().trim().min(3).max(200),
  webhook_secret: z.string().min(16).max(200),
  active: z.boolean().optional(),
  region_id: z.number().int().positive().nullable().optional(),
  reason,
}).strict();
const deleteRepoBody = z.object({ reason }).strict();

/** FT-14 (migration 4271): the read-only GitHub permissions a stored API token may declare. */
const GITHUB_API_SCOPES = ['metadata:read', 'contents:read', 'pull_requests:read', 'checks:read'] as const;
/** The GitHub API host for the token test call (GET /repos/{full_name}); reached only through the pinned-https helper. */
const GITHUB_API_URL = 'https://api.github.com';
const saveTokenBody = z.object({
  api_token: z.string().min(20).max(255).refine((t) => !/\s/.test(t), { message: 'An API token has no spaces.' }),
  scopes: z.array(z.enum(GITHUB_API_SCOPES)).min(1).refine((s) => s.includes('metadata:read'), { message: 'metadata:read is required.' }),
  reason,
}).strict();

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
 * FT-14 (migration 4271): the token scope on top of 4263 — a per-repository GitHub API token (read-only calls
 * only), stored encrypted like the webhook secret, declared scopes from a closed read-only list, rotation by
 * saving again, revocation, and a test call that proves the token against GitHub with one GET.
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

  private async door(sql: Prisma.Sql): Promise<Json> {
    if (!this.db.inRequestTx) {
      // The webhook is public (no session, no request transaction), so there is no savepoint to use: run the door in its own transaction.
      try {
        return await this.db.client.$transaction(async (tx) => {
          const rows = await tx.$queryRaw<{ r: Json | null }[]>(sql);
          return rows[0]?.r ?? {};
        });
      } catch (e) {
        if (e instanceof ProblemException) throw e;
        const p = mapDbError(e);
        if (!p) throw e;
        throw p;
      }
    }
    await this.db.tx.$executeRaw`SAVEPOINT github`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Json | null }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT github`;
      return rows[0]?.r ?? {};
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT github`;
      throw p;
    }
  }

  /** GET /settings/integrations/github/repos (System Admin): every repository, with its link count. */
  async listRepos(): Promise<Json> {
    const rows = await this.db.tx.$queryRaw<{ r: Json[] }[]>(Prisma.sql`SELECT github_repos_json() AS r`);
    return { items: rows[0]?.r ?? [] };
  }

  /** POST /settings/integrations/github/repos: creates or updates a repository (the secret is stored encrypted). */
  async saveRepo(raw: unknown): Promise<Json> {
    // Admin first, before validation: a non-admin gets 403 whatever the body holds (the door re-checks in the database).
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(saveRepoBody, raw);
    const fullName = b.full_name.trim().toLowerCase();
    const enc = encryptSecret(this.encKey(), fullName, Buffer.from(b.webhook_secret, 'utf8'));
    const payload: Json = { full_name: fullName, webhook_secret_enc: enc, active: b.active ?? true };
    if (b.region_id !== undefined) payload.region_id = b.region_id;
    return this.door(Prisma.sql`SELECT github_repo_save(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
  }

  /** DELETE /settings/integrations/github/repos/:id: refused while PR links exist. */
  async deleteRepo(id: string, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(deleteRepoBody, raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    return this.door(Prisma.sql`SELECT github_repo_delete(${id}::uuid, ${b.reason}::text) AS r`);
  }

  /** The registered repository row for an id; 404 when it is not registered. */
  private async tokenRepo(id: string): Promise<Json> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    const rows = ((await this.listRepos()).items ?? []) as Record<string, unknown>[];
    const row = rows.find((r) => r.id === id);
    if (!row) throw problems.notFound('The repository is not registered.');
    return row as Json;
  }

  /** POST /settings/integrations/github/repos/:id/token: stores (or rotates, on a second save) the repository's API token. */
  async saveToken(id: string, raw: unknown): Promise<Json> {
    // Admin first, before validation: a non-admin gets 403 whatever the body holds (the door re-checks in the database).
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(saveTokenBody, raw);
    const repo = await this.tokenRepo(id);
    const enc = encryptSecret(this.encKey(), String(repo.full_name), Buffer.from(b.api_token, 'utf8'));
    return this.door(Prisma.sql`SELECT github_token_save(${id}::uuid, ${enc}::text, ${b.scopes}::text[], ${b.reason}::text) AS r`);
  }

  /** DELETE /settings/integrations/github/repos/:id/token: clears the stored API token. */
  async revokeToken(id: string, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(deleteRepoBody, raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    return this.door(Prisma.sql`SELECT github_token_revoke(${id}::uuid, ${b.reason}::text) AS r`);
  }

  /**
   * POST /settings/integrations/github/repos/:id/token/test: proves the stored token against GitHub with one
   * read-only GET (GET /repos/{full_name}) through the pinned-https helper, so the call can only reach the
   * validated api.github.com addresses and never follows a redirect. The token is never returned or logged; the
   * outcome is recorded on the repository row (status + time). A test is a check, not a failure of this API:
   * every mapped outcome answers 200.
   */
  async testToken(id: string): Promise<Json> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const repo = await this.tokenRepo(id);
    if (!repo.has_api_token) throw problems.notFound('No API token is stored for this repository.');
    const scopes = (repo.api_token_scopes ?? []) as string[];
    if (!scopes.includes('metadata:read')) {
      throw problems.validation([{ path: '/scopes', code: 'invalid', message: 'metadata:read is required: the test call reads the repository.' }]);
    }
    const fullName = String(repo.full_name);
    const tokenRows = await this.db.tx.$queryRaw<{ r: Json | null }[]>(Prisma.sql`SELECT github_token_for_repo(${id}::uuid) AS r`);
    const tokenRow = tokenRows[0]?.r as { api_token_enc?: string } | null;
    if (!tokenRow?.api_token_enc) throw problems.notFound('No API token is stored for this repository.');
    let token: Buffer;
    try {
      token = decryptSecret(this.encKey(), fullName, tokenRow.api_token_enc);
    } catch {
      throw new ProblemException(500, 'internal_error', { detail: 'The stored API token cannot be read.' });
    }
    const resolved = await resolveWebhookUrl(`${GITHUB_API_URL}/repos/${fullName}`);
    if ('error' in resolved) return this.markTokenTest(id, 'unknown', `GitHub could not be reached (${resolved.error}).`);
    let status: number;
    try {
      status = await requestPinnedHttps(resolved.target, {
        method: 'GET',
        headers: { authorization: `Bearer ${token.toString('utf8')}`, accept: 'application/vnd.github+json' },
        timeoutMs: 10_000,
      });
    } catch {
      return this.markTokenTest(id, 'unknown', 'GitHub could not be reached.');
    }
    if (status === 200) return this.markTokenTest(id, 'valid', 'The token reads the repository.');
    if (status === 401 || status === 403) return this.markTokenTest(id, 'invalid', 'GitHub refused the token.');
    if (status === 404) return this.markTokenTest(id, 'invalid', 'The repository was not found or the token cannot see it.');
    return this.markTokenTest(id, 'unknown', `GitHub answered ${status}.`);
  }

  /** Records a test outcome on the repository row (best-effort: a failed record never hides the outcome itself). */
  private async markTokenTest(id: string, status: 'unknown' | 'valid' | 'invalid', note: string): Promise<Json> {
    try {
      await this.door(Prisma.sql`SELECT github_token_verify_mark(${id}::uuid, ${status}::text) AS r`);
    } catch (e) {
      this.log.warn(`github token test for ${id} was ${status} but the outcome was not recorded: ${e instanceof Error ? e.message : 'unknown error'}`);
    }
    return { ok: status === 'valid', status, note };
  }

  /** The task id, when the caller may see the task in the Site Register (404 otherwise). */
  private async visibleTask(rawId: string): Promise<string> {
    const id = parse(z.string().uuid(), rawId);
    const regions = await this.access.requireRegions('sites', 'view');
    const r = await this.db.tx.$queryRaw<{ region_id: number }[]>`SELECT region_id FROM task_instances WHERE id = ${id}::uuid`;
    const t = r[0];
    if (!t || (regions !== null && !regions.includes(t.region_id))) throw problems.notFound('The task does not exist or is not visible to you.');
    return id;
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
    if (!rawBody || !signature) return false;
    const m = /^sha256=([0-9a-f]{64})$/.exec(signature.trim().toLowerCase());
    if (!m) return false;
    const sig = m[1];
    if (!sig) return false;
    const expected = createHmac('sha256', secret).update(rawBody).digest();
    const given = Buffer.from(sig, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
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
   * repository with a bad or missing signature answers 401. Every other failure after verification is a 200 with a note: GitHub
   * retries 5xx deliveries, and a redelivery of a handled event is a duplicate, not an error.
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
        if (!r || !r.active) return null;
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
      this.log.warn('github webhook signature mismatch');
      throw problems.unauthenticated('The webhook signature is not valid.');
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

  private async dispatch(event: string, delivery: string, repo: { id: string; full_name: string; active: boolean }, body: Record<string, unknown>, pr: Record<string, unknown> | undefined): Promise<Json> {
    let note = `ignored event ${event}`;
    if (event === 'ping') {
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
      const saved = await this.door(Prisma.sql`SELECT github_link_upsert(${JSON.stringify({ repo_id: repo.id, pr_number: pr.number, pr_title: pull.title ?? '', pr_url: prUrl, state, task_id: taskRef, record_register: recordRef?.register ?? null, record_id: recordRef?.id ?? null })}::jsonb) AS r`);
      const taskId = saved.task_id ? String(saved.task_id) : null;
      const record = saved.record_register && saved.record_id ? { register: String(saved.record_register), id: String(saved.record_id) } : null;
      note = `linked PR #${pr.number} (${state})` + (taskId ? ` to task ${taskId}` : '') + (record ? ` to ${record.register} ${record.id}` : '') + (!taskId && taskRef ? ' (unknown task ref)' : '') + (!record && recordRef ? ' (unknown record ref)' : '');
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
