import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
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
import { CacheBusService, CACHE_BUS_GROUPS } from '../platform/cache-bus.service';
import { UserStateService } from '../auth/user-state.service';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { siemAuthHeaders, siemCaProblem } from './siem-presets';
import { containsPrivateKeyMaterial, isCacheGroup, siemLagExceeded, RELEASE_SIGNING_DEFAULTS, releaseSigningVerdict, siemEcsDocument, siemSyslogLine, type ReleaseSigningSettings, type SiemEvent, type SiemStream } from './architecture-ops.rules';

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
const siemReplayBody = z.object({
  stream: z.enum(['audit', 'security', 'sign_in', 'admin']),
  from_id: z.number().int().min(1),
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
    private readonly cacheBus: CacheBusService,
    private readonly userState: UserStateService,
    @Inject(APP_CONFIG) config: AppConfig,
    db: DbService,
    dbDoor: DbDoorService,
  ) {
    // One 30 s wheel (TickingJobService, the unified scheduler owner):
    // heartbeat + cache poll every tick, governance/SIEM drain every
    // second tick in the worker role. alwaysRun: the heartbeat and the
    // cache poll also run in the api role (jobsEnabled false there).
super(db, dbDoor, 'ArchitectureOps', config, 30_000, 'architecture_ops', true);
    // CORE-16: every cache registers its clear function for its group.
    for (const group of CACHE_BUS_GROUPS) {
      this.cacheBus.register(group, () => this.dashboardCache.clear());
    }
    for (const group of ['users', 'roles', 'permissions'] as const) {
      this.cacheBus.register(group, () => this.userState.invalidateAll());
    }
  }

  override onApplicationBootstrap(): void {
    super.onApplicationBootstrap();
    void this.heartbeat().catch((e: unknown) => { this.log.error(`worker heartbeat failed: ${e instanceof Error ? e.message : String(e)}`); });
  }

  protected tick(): void {
    this.tickCount += 1;
    void this.heartbeat().catch((e: unknown) => { this.log.error(`worker heartbeat failed: ${e instanceof Error ? e.message : String(e)}`); });
    void this.cachePoll().catch((e: unknown) => { this.log.error(`cache poll failed: ${e instanceof Error ? e.message : String(e)}`); });
    if (!this.config.jobsEnabled) {
      // CORE-13: the API watches the worker. 3 missed 30 s beats raise
      // the admin alert; after 5 minutes stale one API process takes
      // over governance dispatch + SIEM drain through the advisory lock.
      void this.workerWatch().catch((e: unknown) => {
        this.log.error(`worker watch failed: ${e instanceof Error ? e.message : String(e)}`);
      });
    }
    if (this.config.jobsEnabled) {
      // CORE-09: drain every 30 s tick, so a failed sign-in reaches the
      // receiver within 60 seconds; governance dispatch stays every 60 s.
      void this.siemDrain().catch((e: unknown) => {
        this.log.error(`siem drain failed: ${e instanceof Error ? e.message : String(e)}`);
      });
      if (this.tickCount % 2 === 0) {
        void this.door.rows(Prisma.sql`SELECT plc_governance_dispatch(100) AS r`)
          .catch((e: unknown) => {
            this.log.error(`governance dispatch failed: ${e instanceof Error ? e.message : String(e)}`);
          });
      }
    }
  }

  async workerWatch(): Promise<Json> {
    const stale = await this.door.rows<{ r: Json }>(Prisma.sql`SELECT worker_stale_check() AS r`);
    const claim = await this.door.rows<{ r: { claimed: boolean } }>(
      Prisma.sql`SELECT worker_takeover_claim() AS r`);
    let tookOver = false;
    if (claim[0]?.r.claimed) {
      tookOver = true;
      this.log.warn('worker stale over 5 minutes: API takeover of governance dispatch + SIEM drain');
      await this.door.rows(Prisma.sql`SELECT plc_governance_dispatch(100) AS r`);
      await this.siemDrain();
    }
    return { ...(stale[0]?.r ?? {}), took_over: tookOver };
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

  private lastStamps: Record<string, string> = {};
  /** CORE-16 poll fallback (30 s): per-group stamps include row counts, so
   * a deleted setting/user/role/permission moves its stamp too. Changed
   * groups dispatch through the same CacheBus the LISTEN path uses. */
  async cachePoll(): Promise<void> {
    const rows = await this.door.rows<{ r: Record<string, string> }>(
      Prisma.sql`SELECT cache_stamp_json() AS r`);
    const stamps = rows[0]?.r ?? {};
    for (const group of CACHE_BUS_GROUPS) {
      const stamp = stamps[group] ?? '';
      if (this.lastStamps[group] && stamp !== this.lastStamps[group]) {
        this.cacheBus.dispatch(group);
        this.log.log(`cache_invalidate poll: group=${group} cleared`);
      }
      this.lastStamps[group] = stamp;
    }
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
      cache_bus: this.cacheBus.status(),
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
    const tokenRows = await this.door.rows<{ r: Json }>(Prisma.sql`SELECT siem_token_runtime() AS r`);
    const cursor = (rows[0]?.r ?? {}) as { items?: Json[] };
    const now = Date.now();
    const items = [];
    for (const c of cursor.items ?? []) {
      // CORE-09: lag is the age of the oldest unsent event in the stream.
      const probe = await this.door.rows<{ r: { oldest_at: string | null } }>(
        Prisma.sql`SELECT siem_events_json(${String(c.stream)}::text, ${Number(c.last_id ?? 0)}::bigint, 'info'::text, 1) AS r`);
      const oldest = probe[0]?.r.oldest_at ?? null;
      items.push({ ...c, oldest_unsent_at: oldest,
        lag_seconds: oldest ? Math.max(0, Math.floor((now - Date.parse(oldest)) / 1000)) : 0 });
    }
    return {
      config: { ...config, has_token: typeof tokenRows[0]?.r?.secret_enc === 'string' },
      cursor: { items },
    };
  }

  private async siemToken(): Promise<string | null> {
    const rows = await this.door.rows<{ r: Json }>(Prisma.sql`SELECT siem_token_runtime() AS r`);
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

  /** One SIEM drain pass (ARC-15, CORE-09): at-least-once per stream.
   * Events come from siem_events_json (real columns, one disjoint filter
   * per stream, min_severity applied in the door). The cursor advances to
   * scanned_up_to only after the receiver accepted the batch; a query or
   * send error is recorded through siem_cursor_advance(..., false, error)
   * and the oldest unsent event older than lag_alert_seconds raises the
   * admin alert. Nothing is swallowed. */
  async siemDrain(): Promise<Json> {
    const cfg = (await this.setting('security.siem_export')) as {
      enabled?: boolean; transport?: string; format?: string; endpoint?: string; streams?: string[];
      min_severity?: string; lag_alert_seconds?: number;
    } | null;
    if (!cfg?.enabled || !cfg.endpoint) return { sent: 0, skipped: 'disabled' };
    const cursorRows = await this.door.rows<{ r: { items: { stream: SiemStream; last_id: number }[] } }>(
      Prisma.sql`SELECT siem_cursor_json() AS r`);
    let sent = 0;
    for (const cur of cursorRows[0]?.r.items ?? []) {
      if (cfg.streams && !cfg.streams.includes(cur.stream)) continue;
      try {
        const batch = await this.siemEvents(cur.stream, Number(cur.last_id), cfg.min_severity ?? 'info');
        const threshold = Number(cfg.lag_alert_seconds ?? 300);
        if (siemLagExceeded(batch.oldestAt, Date.now(), threshold)) {
          const lag = Math.floor((Date.now() - Date.parse(batch.oldestAt!)) / 1000);
          await this.door.rows(Prisma.sql`SELECT siem_lag_alert(${cur.stream}::text, ${lag}::bigint, ${threshold}::bigint) AS r`);
        }
        if (batch.events.length) await this.siemSend(cfg, batch.events);
        if (batch.scannedUpTo > Number(cur.last_id)) {
          await this.door.rows(Prisma.sql`SELECT siem_cursor_advance(${cur.stream}::text, ${batch.scannedUpTo}::bigint, true, NULL::text) AS r`);
          sent += batch.events.length;
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        this.log.error(`siem drain ${cur.stream} failed: ${message}`);
        await this.door.rows(Prisma.sql`SELECT siem_cursor_advance(${cur.stream}::text, ${Number(cur.last_id)}::bigint, false, ${message}::text) AS r`);
      }
    }
    return { sent };
  }

  private async siemEvents(stream: SiemStream, afterId: number, minSeverity: string):
    Promise<{ events: SiemEvent[]; scannedUpTo: number; oldestAt: string | null }> {
    const rows = await this.door.rows<{ r: {
      items: { id: number; kind: string; at: string; actor: string | null; detail: string | null;
        severity: SiemEvent['severity'] }[];
      scanned_up_to: number; oldest_at: string | null;
    } }>(Prisma.sql`SELECT siem_events_json(${stream}::text, ${afterId}::bigint, ${minSeverity}::text, 200) AS r`);
    const r = rows[0]?.r;
    if (!r) throw new Error(`siem_events_json returned no row for stream ${stream}`);
    return {
      events: (r.items ?? []).map((e) => ({
        id: Number(e.id), stream, kind: e.kind, severity: e.severity,
        at: e.at, actor: e.actor, detail: e.detail,
      })),
      scannedUpTo: Number(r.scanned_up_to ?? afterId),
      oldestAt: r.oldest_at ?? null,
    };
  }

  /** CORE-09 Replay: rewind one stream so events from from_id are resent. */
  async siemReplay(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.requireAdmin();
    await this.stepUp.require(auth);
    const b = parse(siemReplayBody, raw);
    await this.door.rows(Prisma.sql`SELECT log_audit_write('siem_export.replay'::text, 'settings'::text,
      ${b.stream}::text, NULL::jsonb,
      ${JSON.stringify({ stream: b.stream, from_id: b.from_id })}::jsonb, ${b.reason}::text) AS r`);
    const rows = await this.door.rows<{ r: Json }>(
      Prisma.sql`SELECT siem_cursor_replay(${b.stream}::text, ${b.from_id}::bigint) AS r`);
    return { replayed: rows[0]?.r ?? {}, state: await this.siemState() };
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

  /** Approve/reject via the state-machine door; running/done execute for
   * real: erase walks personal_data_map in dsr_execute, access writes a
   * ZIP through the durable export job. Nothing is marked done here. */
  async dsrTransition(auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    await this.requireAdmin();
    await this.stepUp.require(auth);
    const b = parse(dsrTransitionBody, raw);
    if (b.state === 'approved' || b.state === 'rejected') {
      const rows = await this.door.rows<{ r: Json }>(Prisma.sql`
        SELECT dsr_transition(${id}::uuid, ${b.state}::text, ${auth.user.id}::uuid, NULL::text, NULL::text) AS r`);
      return rows[0]?.r ?? {};
    }
    const list = await this.dsrList();
    const req = ((list.items as Json[] | undefined) ?? []).find((i) => i.id === id);
    if (!req) throw problems.notFound('Data subject request not found.');
    if (req.kind !== 'access') {
      const rows = await this.door.rows<{ r: Json }>(Prisma.sql`SELECT dsr_execute(${id}::uuid) AS r`);
      return rows[0]?.r ?? {};
    }
    const begun = await this.door.rows<{ r: Json }>(Prisma.sql`SELECT dsr_export_begin(${id}::uuid) AS r`);
    const job = begun[0]?.r ?? {};
    const jobId = String(job.job_id ?? '');
    try {
      const zip = zipSync({
        'request.json': strToU8(JSON.stringify(job.request ?? {}, null, 2)),
        'data.json': strToU8(JSON.stringify(job.data ?? {}, null, 2)),
      }, { level: 6 });
      const dir = join(this.config.storage.localDir, 'privacy-exports');
      await mkdir(dir, { recursive: true });
      const file = join(dir, `${id}.zip`);
      await writeFile(file, zip, { mode: 0o600 });
      const sha = createHash('sha256').update(zip).digest('hex');
      const done = await this.door.rows<{ r: Json }>(Prisma.sql`
        SELECT dsr_export_complete(${jobId}::uuid, ${file}::text, ${sha}::text) AS r`);
      return done[0]?.r ?? {};
    } catch (e) {
      const failed = await this.door.rows<{ r: Json }>(Prisma.sql`
        SELECT dsr_export_fail(${jobId}::uuid, ${e instanceof Error ? e.message : 'export failed'}::text) AS r`);
      return failed[0]?.r ?? {};
    }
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
