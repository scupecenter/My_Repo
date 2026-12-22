import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';
import { gated } from '../jobs/job-gate';
import { TickingJobService } from '../platform/ticking-job.service';
import {
  externalMonitorPayload,
  heartbeatDue,
  parseExternalMonitorConfig,
} from './external-monitor.rules';

/** The settings are re-read every minute; the configured interval decides when a heartbeat is due. */
const TICK_MS = 60_000;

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
  private readonly log = new Logger('external-monitor');
  private lastAttemptAtMs: number | null = null;

  constructor(db: DbService, @Inject(APP_CONFIG) config: AppConfig) {
    super(db, 'external-monitor', config, TICK_MS);
  }

  protected tick(): void {
    void gated(this.db, 'external_monitor', () => this.heartbeat()).catch(() => undefined);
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
      status: 'ok',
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
        this.lastAttemptAtMs = nowMs;
        this.log.warn('dead_letter external_monitor_heartbeat parked: monitor refused the heartbeat; next due heartbeat replays fresh state');
        return false;
      }
    } catch {
      await this.circuitRecord(circuitCfg, false, 'heartbeat send failed');
      this.lastAttemptAtMs = nowMs;
      this.log.warn('dead_letter external_monitor_heartbeat parked: monitor unreachable; next due heartbeat replays fresh state');
      return false;
    }
    await this.circuitRecord(circuitCfg, true, null);
    this.lastAttemptAtMs = nowMs;
    return true;
  }
}
