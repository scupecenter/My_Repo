import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { circuitState, deadLetterReplayable, retryDelayMs, summarizeJobs, type JobRow, type JobState } from './job-monitor';

type Json = Record<string, unknown>;
const reason = z.string().trim().min(3).max(500);
const controlsBody = z.object({
  automation_enabled: z.boolean(),
  concurrency: z.number().int().min(1).max(16),
  retry_base_minutes: z.number().int().min(1).max(1440),
  retry_max_attempts: z.number().int().min(0).max(20),
  retention_days: z.number().int().min(7).max(3650),
  version: z.number().int().min(1).optional(),
  reason,
}).strict();
const actionBody = z.object({
  action: z.enum(['retry_dead_mail', 'replay_dead_events']),
  ids: z.array(z.string().trim().min(1).max(64)).min(1).max(100),
  reason,
}).strict();

/**
 * Point 26: the background-job monitor. One read model over job_runs (the
 * job_monitor_json door, migration 99983) with the operator controls beside
 * it: automation on/off, the concurrency ceiling for bulk retry/replay, the
 * retry base and attempt ceiling, and the job_runs retention the daily
 * log_purge job applies. Retry and replay ride the existing carriers (mail
 * outbox mail_retry, automation admin_automation_event_replay) — no second
 * queue engine. System Admin only; the database doors decide and audit.
 */
@Injectable()
export class JobMonitorService {
  constructor(private readonly db: DbService) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    const rows = await this.db.tx.$queryRaw<{ j: Json }[]>(sql);
    return rows[0]?.j ?? {};
  }

  /** GET /settings/job-monitor: counts, running now, per-code health, loops, controls. */
  async monitor(): Promise<Json> {
    const j = await this.door(Prisma.sql`SELECT job_monitor_json() AS j`);
    const controls = (j.controls ?? {}) as Json;
    const baseMs = Number(controls.retry_base_minutes ?? 15) * 60_000;
    const ceiling = Number(controls.retry_max_attempts ?? 5);
    const stateOf = (outcome: string): JobState => outcome === 'ok' ? 'succeeded'
      : outcome === 'failed' ? 'failed' : outcome === 'running' ? 'running' : 'skipped';
    const recent = (Array.isArray(j.recent) ? j.recent : []) as Json[];
    const rows: JobRow[] = recent.map((r) => ({
      code: String(r.code ?? ''),
      state: stateOf(String(r.outcome ?? '')),
      attempts: 1,
      maxAttempts: ceiling,
      queuedAt: String(r.started_at ?? ''),
      finishedAt: typeof r.finished_at === 'string' ? r.finished_at : null,
      lastError: typeof r.error === 'string' ? r.error : null,
    }));
    const now = new Date();
    const codes = [...new Set(rows.map((r) => r.code))].sort();
    return {
      ...j,
      summary: summarizeJobs(rows, now),
      circuits: codes.map((code) => ({
        code,
        state: circuitState(
          rows.filter((r) => r.code === code && r.state !== 'running' && r.state !== 'skipped')
            .map((r) => ({ ok: r.state === 'succeeded', at: r.finishedAt ?? r.queuedAt })),
          { failureThreshold: Math.max(1, ceiling), openMs: baseMs, now }),
      })),
      retry_preview: [1, 2, 3, 4, 5].map((attempt) => ({
        attempt,
        delay_minutes: Math.round(retryDelayMs('job_monitor', attempt, baseMs) / 60_000),
      })),
    };
  }

  /** PUT /settings/job-monitor: save the operator controls (reason, version, audited). */
  async saveControls(raw: unknown): Promise<Json> {
    const b = parse(controlsBody, raw);
    const { reason: why, version, ...controls } = b;
    return this.door(Prisma.sql`SELECT admin_save_job_monitor_controls(
      ${JSON.stringify(controls)}::jsonb, ${why}::text, ${version ?? null}::integer) AS j`);
  }

  /**
   * POST /settings/job-monitor: bulk retry of dead mail or replay of dead
   * automation events, chunked at the stored concurrency ceiling. Refused
   * while automation is switched off in the controls.
   */
  async act(raw: unknown): Promise<Json> {
    const b = parse(actionBody, raw);
    const j = await this.door(Prisma.sql`SELECT job_monitor_json() AS j`);
    const controls = (j.controls ?? {}) as Json;
    if (controls.automation_enabled !== true) {
      throw new ProblemException(409, 'invalid_transition', {
        detail: 'Automation is switched off in the job monitor controls; switch it on before retrying or replaying.',
      });
    }
    const concurrency = Math.min(16, Math.max(1, Number(controls.concurrency ?? 4)));
    const results: { id: string; ok: boolean; error?: string }[] = [];
    for (let i = 0; i < b.ids.length; i += concurrency) {
      const chunk = b.ids.slice(i, i + concurrency);
      // Sequential inside the request transaction; the ceiling bounds the batch
      // the operator can fire at once, the carriers stay the one queue.
      for (const id of chunk) {
        try {
          const ceiling = Number(controls.retry_max_attempts ?? 5);
          if (b.action === 'retry_dead_mail') {
            if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.validation([{ path: '/ids', code: 'invalid', message: 'A mail id is a uuid.' }]);
            const dead = await this.door(Prisma.sql`SELECT job_monitor_dead_mail_json(${id}::uuid) AS j`);
            const row: JobRow = { code: 'mail_send', state: 'dead', attempts: Number(dead.attempts ?? 0),
              maxAttempts: ceiling, queuedAt: '', finishedAt: null, lastError: null };
            if (dead.status !== 'dead' || !deadLetterReplayable(row, ceiling)) {
              throw new ProblemException(409, 'invalid_transition', {
                detail: `Mail ${id} is not replayable: status ${String(dead.status ?? 'missing')}, attempts ${row.attempts}, operator ceiling ${ceiling}.`,
              });
            }
            await this.db.tx.$queryRaw(Prisma.sql`SELECT mail_retry(${id}::uuid, ${b.reason}::text)`);
          } else {
            if (!/^[0-9]{1,18}$/.test(id)) throw problems.validation([{ path: '/ids', code: 'invalid', message: 'An event sequence is a number.' }]);
            const dead = await this.door(Prisma.sql`SELECT job_monitor_dead_event_json(${id}::bigint) AS j`);
            const row: JobRow = { code: 'automation_event_bus', state: 'dead', attempts: Number(dead.attempts ?? 0),
              maxAttempts: ceiling, queuedAt: '', finishedAt: null, lastError: null };
            if (dead.status !== 'dead' || !deadLetterReplayable(row, ceiling)) {
              throw new ProblemException(409, 'invalid_transition', {
                detail: `Event ${id} is not replayable: status ${String(dead.status ?? 'missing')}, attempts ${row.attempts}, operator ceiling ${ceiling}.`,
              });
            }
            await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_automation_event_replay(${id}::bigint, ${b.reason}::text) AS j`);
          }
          results.push({ id, ok: true });
        } catch (e) {
          results.push({ id, ok: false, error: e instanceof Error ? e.message.split('\n')[0]?.slice(0, 200) : 'failed' });
        }
      }
    }
    return { action: b.action, concurrency, results, ok: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length };
  }
}
