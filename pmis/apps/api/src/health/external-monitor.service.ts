import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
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
 * and a failed send is retried on the next due tick, never in a tight loop.
 */
@Injectable()
export class ExternalMonitorService extends TickingJobService {
  private lastSentAtMs: number | null = null;

  constructor(db: DbService, @Inject(APP_CONFIG) config: AppConfig) {
    super(db, 'external-monitor', config, TICK_MS);
  }

  protected tick(): void {
    void gated(this.db, 'external_monitor', () => this.heartbeat()).catch((err: unknown) => { console.warn('[p1] external-monitor.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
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
    if (!heartbeatDue(config, this.lastSentAtMs, nowMs)) return false;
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
      if (!res.ok) return false;
    } catch {
      return false;
    }
    this.lastSentAtMs = nowMs;
    return true;
  }
}
