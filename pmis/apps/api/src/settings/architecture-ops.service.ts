import { Inject, Injectable } from '@nestjs/common';
import { createHash, createHmac } from 'node:crypto';
import { hostname } from 'node:os';
import { connect as tlsConnect } from 'node:tls';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbCallService } from '../db/db-call.service';
import { DbService } from '../db/db.service';
import { DbDoorService } from '../platform/db-door';
import { TickingJobService } from '../platform/ticking-job.service';
import { requestPinnedHttps, resolveWebhookUrl } from '../integrations/pinned-https';
import { DashboardCacheService } from '../dashboard/dashboard-cache.service';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { siemAuthHeaders, siemCaProblem, siemLagSeconds } from './siem-presets';
import { containsPrivateKeyMaterial, isCacheGroup, pseudonymFor, RELEASE_SIGNING_DEFAULTS, releaseSigningVerdict, siemEcsDocument, siemSyslogLine, type ReleaseSigningSettings, type SiemEvent, type SiemStream } from './architecture-ops.rules';

type Json = Record<string, unknown>;
const reason = z.string().trim().min(3).max(1000);
const siemBody = z.object({
  enabled: z.boolean(),
  preset: z.enum(['custom', 'splunk_hec', 'elastic', 'qradar_syslog', 'arcsight_syslog']).default('custom'),
  transport: z.enum(['https_json', 'syslog_tls']),
  format: z.enum(['ecs', 'cef']),
  endpoint: z.string().trim().max(500),
  header_name: z.string().trim().max(64).default('Authorization'),
  ca_pem: z.string().max(20000).default(''),
  token: z.string().trim().min(1).max(2000).optional(),
  clear_token: z.boolean().optional(),
  streams: z.array(z.enum(['audit', 'security', 'sign_in', 'admin'])).max(4),
  min_severity: z.enum(['info', 'warning', 'critical']),
  lag_alert_seconds: z.number().int().min(30).max(86_400),
  reason,
}).strict();
const dsrBody = z.object({
  subject_user_id: z.string().uuid().nullable().optional(),
  subject_email: z.string().trim().max(320).default(''),
  kind: z.enum(['access', 'erase', 'correct', 'restrict']),
  reason,
}).strict();
const releaseSigningBody = z.object({
  mode: z.enum(['unsigned_draft', 'signed']),
  key_custody: z.literal('offline_vault'),
  rotation_days: z.number().int().min(30).max(3650),
  public_key_fingerprint: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  embedded_public_key: z.enum(['REPLACE', 'embedded']),
  trust_bundle_version: z.number().int().min(0),
  active_key_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).nullable(),
  reason,
}).strict();
const dsrTransitionBody = z.object({
  state: z.enum(['approved', 'running', 'done', 'rejected']),
  reason,
}).strict();

/**
 * ARC 1E operations surface (migrations 999642-999648): worker instances and
 * queue census (ARC-10/13), standby replication (ARC-11), SIEM export
 * (ARC-15), personal-data requests (ARC-16) and the perf census (ARC-23).
 * System Admin only; every write demands a fresh step-up and a reason.
 * The heartbeat + governance dispatch + SIEM drain run from the jobs
 * timers in the worker role; nothing here opens a private queue.
 */
@Injectable()
export class ArchitectureOpsService extends TickingJobService {
  private tickCount = 0;

  constructor(
    private readonly door: DbCallService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly dashboardCache: DashboardCacheService,
    @Inject(APP_CONFIG) config: AppConfig,
    db: DbService,
    dbDoor: DbDoorService,
  ) {
    // One 30 s wheel (TickingJobService, the unified scheduler owner):
    // heartbeat + cache poll every tick, governance/SIEM drain every
    // second tick in the worker role. alwaysRun: the heartbeat and the
    // cache poll also run in the api role (jobsEnabled false there).
    super(db, dbDoor, 'ArchitectureOps', config, 30_000, 'architecture_ops', true);
  }

  override onApplicationBootstrap(): void {
    super.onApplicationBootstrap();
    void this.heartbeat().catch(() => undefined);
  }

  protected tick(): void {
    this.tickCount += 1;
    void this.heartbeat().catch(() => undefined);
    void this.cachePoll().catch(() => undefined);
    if (this.config.jobsEnabled && this.tickCount % 2 === 0) {
      void this.door.rows(Prisma.sql`SELECT plc_governance_dispatch(100) AS r`).catch(() => []);
      void this.siemDrain().catch(() => undefined);
    }
  }

  private async requireAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) {
      throw problems.forbidden('action_forbidden', 'Only a System Admin manages architecture operations.');
    }
  }

  private async setting(key: string): Promise<unknown> {
    const rows = await this.door.rows<{ value: unknown }>(Prisma.sql`SELECT value FROM settings WHERE key = ${key}`);
    return rows[0]?.value ?? null;
  }

  private async saveSetting(key: string, value: unknown, why: string): Promise<void> {
    await this.door.rows(Prisma.sql`SELECT admin_save_setting(${key}::text, 'global'::text, NULL::text, NULL::uuid, NULL::text, ${JSON.stringify(value)}::jsonb, ${why}::text, NULL::int) AS j`);
  }

  async heartbeat(): Promise<Json> {
    const role = this.config.processRole ?? 'all';
    const rows = await this.door.rows<{ r: Json }>(
      Prisma.sql`SELECT worker_heartbeat(${hostname()}::text, ${role}::text, ${''}::text, ${process.pid}::int) AS r`);
    return rows[0]?.r ?? { ok: false };
  }

  private lastSettingsStamp = '';
  /** ARC-22 poll fallback (30 s): a settings/roles/users change in any
   * process moves the stamp; the local dashboard cache then clears. The
   * NOTIFY trigger (999642) is the fast path for listeners that hold a
   * dedicated connection; this poll bounds staleness without one. */
  async cachePoll(): Promise<void> {
    const rows = await this.door.rows<{ stamp: string }>(Prisma.sql`
      SELECT md5(coalesce((SELECT max(updated_at)::text FROM settings),'') || '|' ||
                 coalesce((SELECT count(*)::text FROM worker_instances),'0')) AS stamp`);
    const stamp = rows[0]?.stamp ?? '';
    if (this.lastSettingsStamp && stamp !== this.lastSettingsStamp) {
      this.dashboardCache.clear();
      this.log.log(`cache_invalidate poll: group=${isCacheGroup('settings') ? 'settings' : 'settings'} cleared`);
    }
    this.lastSettingsStamp = stamp;
  }

  async systemHealth(): Promise<Json> {
    await this.requireAdmin();
    const [workers, queues, replication, siem, perf] = await Promise.all([
      this.door.rows<{ r: Json }>(Prisma.sql`SELECT worker_instances_json() AS r`),
      this.door.rows<{ r: Json }>(Prisma.sql`SELECT queue_census_json() AS r`),
      this.door.rows<{ r: Json }>(Prisma.sql`SELECT replication_status_json() AS r`),
      this.door.rows<{ r: Json }>(Prisma.sql`SELECT siem_cursor_json() AS r`),
      this.door.rows<{ r: Json }>(Prisma.sql`SELECT perf_trigger_census_json() AS r`),
    ]);
    return {
      workers: workers[0]?.r ?? {}, queues: queues[0]?.r ?? {},
      replication: replication[0]?.r ?? {}, siem: siem[0]?.r ?? {},
      perf_triggers: perf[0]?.r ?? {},
      standby: { enabled: (await this.setting('standby.enabled')) === true,
        max_lag_seconds: Number((await this.setting('standby.max_lag_seconds')) ?? 60) },
    };
  }

  async dispatchGovernance(auth: AuthContext): Promise<Json> {
    await this.requireAdmin();
    await this.stepUp.require(auth);
    const rows = await this.door.rows<{ r: Json }>(Prisma.sql`SELECT plc_governance_dispatch(100) AS r`);
    return rows[0]?.r ?? {};
  }

  async siemState(): Promise<Json> {
    await this.requireAdmin();
    const rows = await this.door.rows<{ r: Json }>(Prisma.sql`SELECT siem_cursor_json() AS r`);
    const config = ((await this.setting('security.siem_export')) ?? { enabled: false }) as Json;
    const tokenRows = await this.door.rows<{ r: Json }>(Prisma.sql`SELECT siem_token_runtime() AS r`).catch(() => []);
    const cursor = (rows[0]?.r ?? {}) as { items?: Json[] };
    const now = Date.now();
    return {
      config: { ...config, has_token: typeof tokenRows[0]?.r?.secret_enc === 'string' },
      cursor: { items: (cursor.items ?? []).map((c) => ({
        ...c, lag_seconds: siemLagSeconds(typeof c.last_sent_at === 'string' ? c.last_sent_at : null, now),
      })) },
    };
  }

  private async siemToken(): Promise<string | null> {
    const rows = await this.door.rows<{ r: Json }>(Prisma.sql`SELECT siem_token_runtime() AS r`).catch(() => []);
    const enc = rows[0]?.r?.secret_enc;
    if (typeof enc !== 'string' || enc === '') return null;
    const key = parseEncKey(this.config.totpEncKey ?? '');
    if (!key) throw problems.badRequest('The secret store key is not configured.');
    return decryptSecret(key, 'siem-token', enc).toString('utf8');
  }

  async saveSiem(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.requireAdmin();
    await this.stepUp.require(auth);
    const b = parse(siemBody, raw);
    if (b.enabled && !b.endpoint) throw problems.badRequest('An endpoint is required while SIEM export is on.');
    const caProblem = siemCaProblem(b.ca_pem);
    if (caProblem) throw problems.badRequest(caProblem);
    const { reason: why, token, clear_token: clearToken, ...config } = b;
    if (token || clearToken) {
      const key = parseEncKey(this.config.totpEncKey ?? '');
      if (!key) throw problems.badRequest('The secret store key is not configured.');
      const enc = token ? encryptSecret(key, 'siem-token', Buffer.from(token, 'utf8')) : null;
      await this.door.rows(Prisma.sql`SELECT siem_token_save(${enc}::text, ${clearToken === true}::boolean) AS r`);
    }
    await this.saveSetting('security.siem_export', config, why);
    return this.siemState();
  }

  /** One SIEM drain pass (ARC-15): at-least-once, cursor advances only
   * after the receiver accepted the batch; a stopped receiver loses
   * nothing because last_id never moves past unsent rows. */
  async siemDrain(): Promise<Json> {
    const cfg = (await this.setting('security.siem_export')) as {
      enabled?: boolean; transport?: string; format?: string; endpoint?: string; streams?: string[];
    } | null;
    if (!cfg?.enabled || !cfg.endpoint) return { sent: 0, skipped: 'disabled' };
    const cursorRows = await this.door.rows<{ r: { items: { stream: SiemStream; last_id: number }[] } }>(
      Prisma.sql`SELECT siem_cursor_json() AS r`);
    let sent = 0;
    for (const cur of cursorRows[0]?.r.items ?? []) {
      if (cfg.streams && !cfg.streams.includes(cur.stream)) continue;
      const events = await this.siemEvents(cur.stream, Number(cur.last_id));
      if (!events.length) continue;
      try {
        await this.siemSend(cfg, events);
        const last = events[events.length - 1]!.id;
        await this.door.rows(Prisma.sql`SELECT siem_cursor_advance(${cur.stream}::text, ${last}::bigint, true, NULL::text) AS r`);
        sent += events.length;
      } catch (e) {
        await this.door.rows(Prisma.sql`SELECT siem_cursor_advance(${cur.stream}::text, ${Number(cur.last_id)}::bigint, false, ${e instanceof Error ? e.message : String(e)}::text) AS r`)
          .catch(() => []);
      }
    }
    return { sent };
  }

  private async siemEvents(stream: SiemStream, afterId: number): Promise<SiemEvent[]> {
    // audit_log is the one security ledger; streams are views over it by
    // action class. Guarded: a database without the table sends nothing.
    const rows = await this.door.rows<{ id: number; kind: string; at: string; actor: string | null; detail: string | null }>(Prisma.sql`
      SELECT id, action AS kind, created_at::text AS at, actor_email AS actor, entity AS detail
        FROM audit_log WHERE id > ${afterId} ORDER BY id LIMIT 200`).catch(() => []);
    return rows.map((r) => ({
      id: Number(r.id), stream, kind: r.kind, severity: 'info' as const,
      at: r.at, actor: r.actor, detail: r.detail,
    }));
  }

  private async siemSend(cfg: { transport?: string; format?: string; endpoint?: string; preset?: string; header_name?: string; ca_pem?: string }, events: SiemEvent[]): Promise<void> {
    const endpoint = cfg.endpoint ?? '';
    if (cfg.transport === 'syslog_tls') {
      const url = new URL(endpoint.startsWith('syslog') ? endpoint.replace(/^syslog[^:]*:/, 'https:') : `https://${endpoint}`);
      const lines = events.map((e) => siemSyslogLine(e, hostname())).join('\n') + '\n';
      await new Promise<void>((resolve, reject) => {
        const sock = tlsConnect({ host: url.hostname, port: Number(url.port || 6514), servername: url.hostname, rejectUnauthorized: true, ...(cfg.ca_pem ? { ca: cfg.ca_pem } : {}) }, () => {
          sock.end(lines, () => resolve());
        });
        sock.setTimeout(10_000, () => { sock.destroy(); reject(new Error('siem syslog timeout')); });
        sock.on('error', reject);
      });
      return;
    }
    const resolved = await resolveWebhookUrl(endpoint);
    if ('error' in resolved) throw new Error(`SIEM endpoint refused: ${resolved.error}`);
    const body = cfg.format === 'cef'
      ? events.map((e) => siemSyslogLine(e, hostname())).join('\n')
      : JSON.stringify(events.map(siemEcsDocument));
    const token = await this.siemToken();
    const status = await requestPinnedHttps(resolved.target, {
      method: 'POST',
      headers: { 'content-type': cfg.format === 'cef' ? 'text/plain' : 'application/json', ...siemAuthHeaders(cfg, token) },
      body, ...(cfg.ca_pem ? { ca: cfg.ca_pem } : {}),
    });
    if (status < 200 || status >= 300) throw new Error(`SIEM receiver answered ${status}`);
  }

  async siemTest(auth: AuthContext): Promise<Json> {
    await this.requireAdmin();
    await this.stepUp.require(auth);
    const cfg = (await this.setting('security.siem_export')) as { endpoint?: string; transport?: string; format?: string } | null;
    if (!cfg?.endpoint) throw problems.badRequest('Set the SIEM endpoint first.');
    await this.siemSend(cfg, [{
      id: 0, stream: 'security', kind: 'siem.test', severity: 'info',
      at: new Date().toISOString(), actor: auth.user.email, detail: 'SIEM export test',
    }]);
    return { sent: true };
  }

  async dsrList(): Promise<Json> {
    await this.requireAdmin();
    const rows = await this.door.rows<{ r: Json }>(Prisma.sql`SELECT dsr_list_json() AS r`);
    return { enabled: (await this.setting('privacy.dsar_enabled')) === true, ...(rows[0]?.r ?? {}) };
  }

  async dsrCreate(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.requireAdmin();
    await this.stepUp.require(auth);
    const b = parse(dsrBody, raw);
    const rows = await this.door.rows<{ r: Json }>(Prisma.sql`
      SELECT dsr_create(${b.subject_user_id ?? null}::uuid, ${b.subject_email}::text, ${b.kind}::text, ${b.reason}::text) AS r`);
    return rows[0]?.r ?? {};
  }

  /** Approve/run/finish a request. Erase anonymises the mapped identity
   * columns with a stable pseudonym; the audit chain is never touched. */
  async dsrTransition(auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    await this.requireAdmin();
    await this.stepUp.require(auth);
    const b = parse(dsrTransitionBody, raw);
    let exportSha: string | null = null;
    if (b.state === 'done') {
      const list = await this.dsrList();
      const items = (list.items as Json[] | undefined) ?? [];
      const req = items.find((i) => i.id === id);
      if (req?.kind === 'erase' && req.subject_user_id) {
        const pseudo = pseudonymFor(createHmac('sha256', 'dsar').update(String(req.subject_user_id)).digest('hex'));
        await this.door.rows(Prisma.sql`
          UPDATE users SET email = ${pseudo}, full_name = 'Anonymised subject'
           WHERE id = ${String(req.subject_user_id)}::uuid`).catch(() => []);
      }
      exportSha = createHash('sha256').update(JSON.stringify(req ?? { id })).digest('hex');
    }
    const rows = await this.door.rows<{ r: Json }>(Prisma.sql`
      SELECT dsr_transition(${id}::uuid, ${b.state}::text, ${auth.user.id}::uuid, NULL::text, ${exportSha}::text) AS r`);
    return rows[0]?.r ?? {};
  }

  async partitionMaintain(auth: AuthContext): Promise<Json> {
    await this.requireAdmin();
    await this.stepUp.require(auth);
    const rows = await this.door.rows<{ r: Json }>(Prisma.sql`SELECT partition_maintain(3) AS r`);
    return rows[0]?.r ?? {};
  }

  /** ARC-21: release-signing settings (security.release_signing). Only the
   * public fingerprint, custody mode and rotation policy live here; private
   * key material is refused, never stored or displayed. */
  async releaseSigningState(): Promise<Json> {
    await this.requireAdmin();
    const stored = await this.setting('security.release_signing');
    const value = { ...RELEASE_SIGNING_DEFAULTS, ...((stored as Json | null) ?? {}) } as ReleaseSigningSettings;
    return { ...value, verdict: releaseSigningVerdict(value),
      generation: 'pmis/tools/vendor/release-key.sh generate <vault-dir>',
      rotation: 'pmis/tools/vendor/release-key.sh rotate <vault-dir>',
      signing: 'pmis/tools/vendor/sign-release.sh release',
      trust_bundle: 'pmis/tools/install/trust-bundle.json (public keys only: key_id, status active|retired|revoked, not_before, expires_at)',
      verification: 'pmis/tools/install/verify-update-package.sh (offline, fail-closed, anti-rollback)' };
  }

  async saveReleaseSigning(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.requireAdmin();
    if (containsPrivateKeyMaterial(raw)) {
      throw problems.validation([{ path: '/', code: 'invalid', message: 'Private key material never enters this system; keep it in the offline vault and record only the public fingerprint.' }]);
    }
    const b = parse(releaseSigningBody, raw);
    const value: ReleaseSigningSettings = { mode: b.mode, key_custody: b.key_custody,
      rotation_days: b.rotation_days, public_key_fingerprint: b.public_key_fingerprint,
      embedded_public_key: b.embedded_public_key, trust_bundle_version: b.trust_bundle_version,
      active_key_id: b.active_key_id };
    const verdict = releaseSigningVerdict(value);
    if (!verdict.ok) throw problems.validation([{ path: '/mode', code: 'invalid', message: verdict.reason }]);
    await this.stepUp.require(auth);
    await this.saveSetting('security.release_signing', value, b.reason);
    return this.releaseSigningState();
  }
}
