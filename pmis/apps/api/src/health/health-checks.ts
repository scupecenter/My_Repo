import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { accessSync, constants, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { loadPdfEngineConfig } from '../db/pdf-engine-config';
import { applyContext, jobContext } from '../common/context';
import { gated } from '../jobs/job-gate';
import { TickingJobService } from '../platform/ticking-job.service';
import { externalMonitorPayload, heartbeatDue, parseExternalMonitorConfig } from './external-monitor.rules';
import { pdfHealthWord, type PdfHealthWord } from '../pdf/pdf.service';
import { sealVaultProcessState } from '../trust/trust-seal';
import { trustBundleWord, type TrustBundleWord } from '../common/release-trust';

export type StorageWord = 'ok' | 'failing';
/** ok: the database carries the level of the code. behind: it carries an older one. unmanaged: no level was recorded (a development or test database). */
export type MigrationsWord = 'ok' | 'behind' | 'unmanaged';
/** ok/missing/disabled from the central pmo_exports activation; unknown when that setting cannot be read. */
export type PdfWord = PdfHealthWord | 'unknown';
/** ARC-06: ok = vault open or not configured; locked = configured but this process cannot open it. */
export type SealWord = 'ok' | 'locked';
/** RUN-01: ok = a currently active vendor key; missing = packages refused, API still boots. */
export type TrustWord = TrustBundleWord;

/** Fallback only: the admin setting storage_timeout_ms (9373) governs; this is its default. */
const S3_TIMEOUT_MS = 3000;

/** The newest migration folder shipped with this code (names sort by their four digit number). Null when the folder cannot be read. */
export function shippedMigrationLevel(dir: string = join(process.cwd(), 'prisma', 'migrations')): string | null {
  try {
    const names = readdirSync(dir).filter((n) => /^\d{4,12}_[a-z0-9_]+$/.test(n)).sort();
    // ARC-05: timestamp folders apply after every legacy folder.
    const stamps = names.filter((n) => /^\d{12}_/.test(n));
    const ordered = stamps.length > 0 ? stamps : names;
    return ordered.length > 0 ? (ordered[ordered.length - 1] as string) : null;
  } catch {
    return null;
  }
}

/** Pure: how the level recorded in the database compares with the level of the code. */
export function migrationsWord(recorded: string | null, shipped: string | null): MigrationsWord {
  if (!recorded || !shipped) return 'unmanaged';
  return recorded >= shipped ? 'ok' : 'behind';
}

function nearestExisting(path: string): string {
  let p = resolve(path);
  while (!existsSync(p)) {
    const up = dirname(p);
    if (up === p) break;
    p = up;
  }
  return p;
}

/**
 * The checks behind GET /health that are not about mail, jobs or the log chain. Each answers one word and never an error text, a path or a
 * name: the endpoint has no session. The installer and update.sh read these words before they call an installation good.
 */
@Injectable()
export class HealthChecks {
  private s3?: S3Client;
  constructor(private readonly db: DbService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async storage(timeoutMs: number = S3_TIMEOUT_MS): Promise<StorageWord> {
    const st = this.config.storage;
    try {
      if (st.driver === 'local') {
        accessSync(nearestExisting(st.localDir), constants.W_OK);
        return 'ok';
      }
      const cfg = st.s3;
      if (!cfg) return 'failing';
      this.s3 ??= new S3Client({
        endpoint: cfg.endpoint, region: cfg.region, forcePathStyle: true,
        credentials: { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secretKey },
        maxAttempts: 1, requestHandler: { requestTimeout: timeoutMs, connectionTimeout: timeoutMs },
      });
      await this.s3.send(new HeadBucketCommand({ Bucket: cfg.bucket }));
      return 'ok';
    } catch {
      return 'failing';
    }
  }

  /** The installer records the level it applied as a database setting (`workspace.migration_level`); the app role reads it from the catalogue, no new right needed.
   * The level is read from the database setting, preferring `workspace.migration_level`; an alternate key is read when the first is unset, so databases
   * that have not re-recorded yet keep reporting their level. */
  async migrations(): Promise<MigrationsWord> {
    const rows = await this.db.client.$queryRaw<{ v: string }[]>(Prisma.sql`
      SELECT split_part(s, '=', 2) AS v
        FROM pg_db_role_setting r, unnest(r.setconfig) s
       WHERE r.setrole = 0 AND r.setdatabase = (SELECT oid FROM pg_database WHERE datname = current_database())
         AND (s LIKE 'workspace.migration_level=%' OR s LIKE 'sham.migration_level=%'
              OR s LIKE 'gsdn.migration_level=%')
       ORDER BY (s LIKE 'workspace.migration_level=%') DESC,
                (s LIKE 'sham.migration_level=%') DESC LIMIT 1`);
    return migrationsWord(rows[0]?.v ?? null, shippedMigrationLevel());
  }

  /** ARC-06 health word: a locked seal vault is visible on GET /health, one
   * word only, never a fingerprint, mode detail or error text. */
  seal(): SealWord {
    const st = sealVaultProcessState();
    return st.configured && !st.unlocked ? 'locked' : 'ok';
  }

  trust(): TrustWord {
    return trustBundleWord(this.config.trustAnchors?.trustBundle ?? null);
  }

  async pdf(): Promise<PdfWord> {
    // DIRECT-ACT-48: the same central pmo_exports activation every PDF consumer reads, through the
    // no-session pdf_engine_cfg() door: a switched-off engine answers disabled, an admin-entered
    // path must itself be executable (never a fallback to the usual paths), and no path is returned.
    try {
      return pdfHealthWord(await loadPdfEngineConfig(this.db));
    } catch {
      return 'unknown';
    }
  }
}

/**
 * Architecture item 21 (external monitoring): the settings-activated outbound
 * heartbeat. OFF by default (observability.external_monitor, migration 12433):
 * an admin enters an https URL and an interval in Settings and switches it on,
 * and the next tick sends — no code change, no restart. The pass runs through
 * the one worker gate (job registry code external_monitor + the item-18
 * single-operation advisory lock), so two worker processes never heartbeat
 * twice for one interval. The payload is status/version/uptime only: no
 * secrets, no record data, no settings values, and the URL is never logged.
 * Redirects are not followed, the request times out on the configured bound,
 * and a failed send is retried at the configured interval, never in a tight
 * loop. The send is circuit-gated through the one breaker engine (99994, key
 * external-monitor, settings integrations.global.circuit; the signed
 * external_monitor job is admitted by 99995): an open circuit defers the
 * heartbeat without touching the monitor, every outcome is recorded
 * (audited/alerted transitions), and a failed heartbeat is parked as a
 * visible dead letter in the log — a heartbeat is state, not a message, so
 * the replay is the next due heartbeat carrying fresh status/version/uptime,
 * never a stale payload.
 */
@Injectable()
export class ExternalMonitorService extends TickingJobService {
  private lastAttemptAtMs: number | null = null;
  private lastOutcomeOk: boolean | null = null;

  constructor(db: DbService, @Inject(APP_CONFIG) config: AppConfig) {
    super(db, 'external-monitor', config, 60_000);
  }

  protected tick(): void {
    void gated(this.db, 'external_monitor', () => this.heartbeat()).catch((err: unknown) => { console.warn('[p1] health-checks.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
  }

  /** Circuit settings: integrations.global.circuit, the same settings outbound destinations use (99994). */
  private async circuitCfg(): Promise<Record<string, unknown>> {
    try {
      const rows = await this.db.client.$queryRaw<{ v: Record<string, unknown> | null }[]>(
        Prisma.sql`SELECT value -> 'circuit' AS v FROM settings WHERE key = 'integrations.global'`);
      return rows[0]?.v ?? {};
    } catch {
      return {};
    }
  }

  /** Fail fast while the monitor circuit is open; a database error never blocks the heartbeat (fail open, like outbound). */
  private async circuitGate(cfg: Record<string, unknown>): Promise<{ allowed: boolean; retryAfter: number }> {
    try {
      const rows = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('external_monitor'));
        return tx.$queryRaw<{ j: { allowed?: boolean; retry_after_seconds?: number } }[]>(
          Prisma.sql`SELECT integration_circuit_allow('external-monitor'::text, ${JSON.stringify(cfg)}::jsonb) AS j`);
      });
      const j = rows[0]?.j ?? {};
      return { allowed: j.allowed === true, retryAfter: Number(j.retry_after_seconds ?? 60) };
    } catch {
      return { allowed: true, retryAfter: 0 };
    }
  }

  private async circuitRecord(cfg: Record<string, unknown>, ok: boolean, error: string | null): Promise<void> {
    await this.db.client
      .$transaction(async (tx) => {
        await applyContext(tx, jobContext('external_monitor'));
        await tx.$queryRaw(
          Prisma.sql`SELECT integration_circuit_record('external-monitor'::text, ${JSON.stringify(cfg)}::jsonb, ${ok}::boolean, ${error}::text) AS j`);
      })
      .catch((e) => this.log.warn(`circuit record failed: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`));
  }

  /** A failed heartbeat raises a system-log alert (never only a process log line); recovery writes an info row. */
  private async recordOutcome(ok: boolean, error: string | null): Promise<void> {
    if (ok && this.lastOutcomeOk !== false) { this.lastOutcomeOk = true; return; }
    const level = ok ? 'info' : 'error';
    const message = ok
      ? 'External monitoring heartbeat recovered.'
      : `external_monitor_heartbeat_failed: ${error ?? 'heartbeat send failed'}; the next due heartbeat replays fresh state.`;
    try {
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('external_monitor'));
        await tx.$queryRaw(Prisma.sql`SELECT log_system_write(${level}::text, 'external_monitor'::text, ${message}::text, '{"script":"external-monitor"}'::jsonb, NULL, NULL) AS r`);
      });
    } catch (e) {
      this.log.warn(`external monitor outcome log failed: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
    }
    this.lastOutcomeOk = ok;
  }

  /** One heartbeat when due. Returns true only when a heartbeat was actually sent and accepted. */
  async heartbeat(nowMs: number = Date.now()): Promise<boolean> {
    let row: { cfg: unknown; version: string | null } | undefined;
    try {
      const rows = await this.db.client.$queryRaw<{ cfg: unknown; version: string | null }[]>(Prisma.sql`
        SELECT public.external_monitor_cfg() AS cfg,
               public.installer_status() ->> 'installed_version' AS version`);
      row = rows[0];
    } catch {
      // No database, no config: send nothing rather than guess a destination.
      return false;
    }
    const config = parseExternalMonitorConfig(row?.cfg);
    if (!heartbeatDue(config, this.lastAttemptAtMs, nowMs)) return false;
    const circuitCfg = await this.circuitCfg();
    const gate = await this.circuitGate(circuitCfg);
    if (!gate.allowed) {
      // Open circuit: defer to the next interval, do not hammer a dead monitor every minute.
      this.lastAttemptAtMs = nowMs;
      this.log.warn(`dead_letter external_monitor_heartbeat deferred: circuit open, retry after ${gate.retryAfter}s`);
      return false;
    }
    const payload = externalMonitorPayload({
      status: row?.version ? 'ok' : 'degraded',
      version: row?.version ?? 'unknown',
      uptimeSeconds: process.uptime(),
    });
    try {
      const res = await fetch(config.url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(config.timeoutMs),
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        await this.circuitRecord(circuitCfg, false, `heartbeat HTTP ${res.status}`);
        await this.recordOutcome(false, `heartbeat HTTP ${res.status}`);
        this.lastAttemptAtMs = nowMs;
        this.log.warn('dead_letter external_monitor_heartbeat parked: monitor refused the heartbeat; next due heartbeat replays fresh state');
        return false;
      }
    } catch {
      await this.circuitRecord(circuitCfg, false, 'heartbeat send failed');
      await this.recordOutcome(false, 'heartbeat send failed');
      this.lastAttemptAtMs = nowMs;
      this.log.warn('dead_letter external_monitor_heartbeat parked: monitor unreachable; next due heartbeat replays fresh state');
      return false;
    }
    await this.circuitRecord(circuitCfg, true, null);
    await this.recordOutcome(true, null);
    this.lastAttemptAtMs = nowMs;
    return true;
  }

  /**
   * One explicit test ping from Settings (admin, reason at the controller):
   * sends the same status/version/uptime payload to the saved https URL
   * right now, whether or not the heartbeat switch is on yet, so IT can
   * prove the monitor receives and alerts before activation. The outcome
   * is recorded exactly like a scheduled heartbeat (system-log error on
   * failure, info on recovery, circuit outcome); the URL is never returned
   * or logged. No URL saved = a plain not_configured refusal, nothing sent.
   */
  async testPing(): Promise<{ ok: boolean; status: string; http_status: number | null; latency_ms: number; checked_at: string; detail: string }> {
    const started = Date.now();
    const done = (ok: boolean, status: string, http: number | null, detail: string) => ({
      ok, status, http_status: http, latency_ms: Date.now() - started,
      checked_at: new Date().toISOString(), detail,
    });
    let row: { cfg: unknown; version: string | null } | undefined;
    try {
      const rows = await this.db.client.$queryRaw<{ cfg: unknown; version: string | null }[]>(Prisma.sql`
        SELECT public.external_monitor_cfg() AS cfg,
               public.installer_status() ->> 'installed_version' AS version`);
      row = rows[0];
    } catch {
      return done(false, 'unreachable', null, 'The heartbeat settings could not be read; nothing was sent.');
    }
    const raw = (row?.cfg ?? {}) as Record<string, unknown>;
    const config = parseExternalMonitorConfig({ ...raw, enabled: true });
    if (!config.enabled || !config.url) {
      return done(false, 'not_configured', null, 'Save an https monitor URL first, then send the test ping.');
    }
    const circuitCfg = await this.circuitCfg();
    const payload = externalMonitorPayload({
      status: row?.version ? 'ok' : 'degraded',
      version: row?.version ?? 'unknown',
      uptimeSeconds: process.uptime(),
    });
    try {
      const res = await fetch(config.url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(config.timeoutMs),
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
      });
      await this.circuitRecord(circuitCfg, res.ok, res.ok ? null : `heartbeat HTTP ${res.status}`);
      await this.recordOutcome(res.ok, res.ok ? null : `heartbeat HTTP ${res.status}`);
      this.lastAttemptAtMs = Date.now();
      return res.ok
        ? done(true, 'ok', res.status, 'The monitor accepted the test ping.')
        : done(false, 'provider_error', res.status, `The monitor answered ${res.status}.`);
    } catch {
      await this.circuitRecord(circuitCfg, false, 'heartbeat send failed');
      await this.recordOutcome(false, 'heartbeat send failed');
      this.lastAttemptAtMs = Date.now();
      return done(false, 'unreachable', null, 'The monitor could not be reached (DNS, TLS or timeout).');
    }
  }
}
