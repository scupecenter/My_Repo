import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DailyPlanService } from '../daily-plan/daily-plan.service';
import { DbCallService } from '../db/db-call.service';
import { RegistersService } from '../registers/registers.service';
import {
  decideConflict,
  resolveOfflineSyncSettings,
  type OfflineOp,
  type OfflineSyncSettings,
} from './mobile-offline.rules';

/**
 * Item 85 (migration 999655): offline-first replay over the existing encrypted
 * queue. Each op is claimed in the ledger first (client_op_id idempotency: a
 * replay returns the first answer and applies nothing twice), applied through
 * the existing register / daily-plan doors inside a savepoint (rights and
 * rules are re-checked by those doors, never by the queue), then finalized
 * with its offline_op -> target_record link. A version conflict follows the
 * settings-engine policy: manual review opens the unified review task with
 * both versions kept and writes nothing; server_wins / last_write_wins apply
 * only when an admin enabled auto-resolve. Events mobile.sync_completed /
 * sync_conflict / sync_failed go through the one automation outbox door.
 * The whole surface is OFF until mobile.offline_sync.enabled is turned on.
 */
const opBody = z.object({
  client_op_id: z.string().trim().min(1).max(128),
  kind: z.enum(['register_create', 'register_edit', 'daily_plan_add_site', 'daily_plan_save_row']),
  register_key: z.enum(['quality', 'permits_hse', 'field_assignments']).optional(),
  target_record_id: z.string().trim().min(1).max(128).optional(),
  base_version: z.number().int().min(0).optional(),
  client_updated_at: z.string().trim().max(64).optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
}).strict();

const replayBody = z.object({
  device_id: z.string().trim().min(1).max(128).optional(),
  batch_id: z.string().trim().min(1).max(128),
  ops: z.array(opBody).min(1).max(200),
}).strict();

const revokeBody = z.object({
  user_id: z.string().uuid().optional(),
  device_id: z.string().trim().min(1).max(128),
  wipe: z.boolean().default(false),
  reason: z.string().trim().min(3).max(500),
}).strict();

const resolveBody = z.object({
  choice: z.enum(['mine', 'theirs', 'merge']),
}).strict();

type Json = Record<string, unknown>;

interface ClaimResult {
  op_id: string;
  client_op_id: string;
  state: string;
  reason?: string | null;
  result?: Json | null;
  replayed: boolean;
}

@Injectable()
export class MobileOfflineService {
  constructor(
    private readonly db: DbCallService,
    private readonly registers: RegistersService,
    private readonly dailyPlan: DailyPlanService,
  ) {}

  private async call<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.rows<{ r: T }>(sql);
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async settings(): Promise<OfflineSyncSettings> {
    return resolveOfflineSyncSettings(
      await this.call<Json>(Prisma.sql`SELECT mobile_offline_sync_settings() AS r`));
  }

  async status(deviceId: string | undefined): Promise<Json> {
    return this.call<Json>(Prisma.sql`SELECT mobile_offline_status(${deviceId ?? null}::text) AS r`);
  }

  async delta(deviceId: string | undefined, cursor: string | undefined): Promise<Json> {
    return this.call<Json>(Prisma.sql`
      SELECT mobile_offline_delta(${deviceId ?? null}::text, ${cursor ?? null}::text) AS r`);
  }

  async reviews(): Promise<Json> {
    return this.call<Json>(Prisma.sql`SELECT mobile_conflict_reviews_json() AS r`);
  }

  async resolveReview(reviewId: string, raw: unknown): Promise<Json> {
    const b = parse(resolveBody, raw);
    return this.call<Json>(Prisma.sql`
      SELECT mobile_conflict_review_resolve(${reviewId}::uuid, ${b.choice}::text) AS r`);
  }

  async remoteRevoke(raw: unknown): Promise<Json> {
    const b = parse(revokeBody, raw);
    return this.call<Json>(Prisma.sql`
      SELECT mobile_device_remote_revoke(${b.user_id ?? null}::uuid, ${b.device_id}::text,
        ${b.wipe}::boolean, ${b.reason}::text) AS r`);
  }

  async wipeAck(deviceId: string): Promise<Json> {
    return this.call<Json>(Prisma.sql`SELECT mobile_device_wipe_ack(${deviceId}::text) AS r`);
  }

  /** Replay one queued batch in order; one refused op never blocks the rest. */
  async replay(auth: AuthContext, raw: unknown): Promise<Json> {
    // The bearer write scope (9732) may replay only while its switch is on;
    // a signed-in session is not narrowed by the switch.
    if (auth.apiToken) {
      if (!auth.apiToken.scopes.includes('connect-mobile.write')) {
        throw new ProblemException(403, 'action_forbidden', {
          detail: 'This API token does not carry the Connect Mobile write scope.',
        });
      }
      const f = await this.call<Json>(Prisma.sql`SELECT mobile_features() AS r`);
      if (f.bearer_write_enabled !== true) {
        throw new ProblemException(403, 'action_forbidden', {
          detail: 'The Connect Mobile bearer write scope is switched off.',
        });
      }
    }
    const b = parse(replayBody, raw);
    const settings = await this.settings();
    if (!settings.enabled) {
      throw new ProblemException(403, 'action_forbidden', {
        detail: 'Offline-first mobile sync is switched off.',
      });
    }
    if (b.ops.length > settings.max_ops_per_batch) {
      throw new ProblemException(422, 'validation_failed', {
        detail: `At most ${settings.max_ops_per_batch} operations per batch.`,
      });
    }
    const items: Json[] = [];
    const counts = { done: 0, conflict: 0, attention: 0, failed: 0, replayed: 0 };
    for (const op of b.ops as OfflineOp[]) {
      const item = await this.replayOne(auth, settings, b.device_id, op);
      items.push(item);
      if (item.replayed === true) counts.replayed++;
      const state = String(item.state);
      if (state === 'done') counts.done++;
      else if (state === 'conflict') counts.conflict++;
      else if (state === 'failed') counts.failed++;
      else counts.attention++;
    }
    await this.call(Prisma.sql`
      SELECT mobile_offline_batch_completed(${b.batch_id}::text, ${JSON.stringify(counts)}::jsonb) AS r`);
    return { batch_id: b.batch_id, counts, items };
  }

  private async replayOne(
    auth: AuthContext,
    settings: OfflineSyncSettings,
    deviceId: string | undefined,
    op: OfflineOp,
  ): Promise<Json> {
    const claim = await this.call<ClaimResult>(Prisma.sql`
      SELECT mobile_offline_op_claim(${deviceId ?? null}::text, ${op.client_op_id}::text,
        ${op.kind}::text, ${op.register_key ?? null}::text, ${op.target_record_id ?? null}::text,
        ${op.base_version ?? null}::int,
        ${op.client_updated_at ?? null}::timestamptz,
        ${JSON.stringify(op.payload ?? {})}::jsonb) AS r`);
    if (claim.replayed) {
      return {
        client_op_id: op.client_op_id, op_id: claim.op_id, state: claim.state,
        reason: claim.reason ?? undefined, result: claim.result ?? undefined, replayed: true,
      };
    }
    try {
      const applied = await this.db.guarded(() => this.apply(auth, settings, op));
      return await this.finalize(claim.op_id, applied);
    } catch (e) {
      const p = e instanceof ProblemException ? e : null;
      const status = p?.getStatus() ?? 500;
      const state = status >= 500 ? 'failed' : 'attention';
      return this.finalize(claim.op_id, {
        state,
        reason: p?.code ?? 'apply_failed',
        result: { detail: p?.opts.detail ?? 'The operation could not be applied.' },
      });
    }
  }

  private finalize(opId: string, a: {
    state: 'done' | 'conflict' | 'attention' | 'failed';
    reason?: string;
    result?: Json;
    targetKind?: string;
    targetId?: string;
    serverSnapshot?: Json;
  }): Promise<Json> {
    return this.call<Json>(Prisma.sql`
      SELECT mobile_offline_op_finalize(${opId}::uuid, ${a.state}::text, ${a.reason ?? null}::text,
        ${a.result ? JSON.stringify(a.result) : null}::jsonb, ${a.targetKind ?? null}::text,
        ${a.targetId ?? null}::text,
        ${a.serverSnapshot ? JSON.stringify(a.serverSnapshot) : null}::jsonb) AS r`);
  }

  /** Apply through the existing doors; conflict decisions write nothing silently. */
  private async apply(
    auth: AuthContext,
    settings: OfflineSyncSettings,
    op: OfflineOp,
  ): Promise<Parameters<MobileOfflineService['finalize']>[1]> {
    const p = op.payload ?? {};
    if (op.kind === 'register_create') {
      const made = await this.registers.create(auth, op.register_key!, p.input ?? p);
      return {
        state: 'done', targetKind: 'register_record',
        targetId: String(made.id), result: { id: made.id, version: made.version },
      };
    }
    if (op.kind === 'register_edit') {
      const id = op.target_record_id ?? (typeof p.record_id === 'string' ? p.record_id : undefined);
      if (!id) {
        return { state: 'attention', reason: 'invalid_payload', result: { detail: 'target_record_id is required.' } };
      }
      const server = await this.registers.get(auth, op.register_key!, id);
      const serverVersion = Number(server.version);
      const decision = decideConflict(settings, op, {
        version: serverVersion,
        updated_at: typeof server.updated_at === 'string' ? server.updated_at : null,
      });
      if (decision.outcome === 'manual_review') {
        return {
          state: 'conflict', reason: decision.reason, targetKind: 'register_record', targetId: id,
          result: { server_version: serverVersion, base_version: op.base_version },
          serverSnapshot: { id, version: serverVersion, state: server.state, data: server.data ?? {} },
        };
      }
      if (decision.outcome === 'server_wins') {
        return {
          state: 'done', reason: decision.reason, targetKind: 'register_record', targetId: id,
          result: { server_version: serverVersion, applied: false },
        };
      }
      const saved = await this.registers.update(
        auth, op.register_key!, id, String(serverVersion), p.patch ?? { data: p.data ?? {} });
      return {
        state: 'done', targetKind: 'register_record', targetId: id,
        result: { id, version: saved.version, applied: true },
      };
    }
    if (op.kind === 'daily_plan_add_site') {
      const plan = await this.dailyPlan.addSite(
        String(p.date ?? ''), String(p.region_id ?? ''),
        op.base_version === undefined ? undefined : String(op.base_version),
        { site_code: p.site_code });
      return {
        state: 'done', targetKind: 'daily_plan',
        targetId: String(plan.id ?? `${p.region_id}:${p.date}`), result: { plan },
      };
    }
    // daily_plan_save_row
    const row = await this.dailyPlan.saveRow(
      String(p.date ?? ''), String(p.region_id ?? ''), String(p.site_id ?? ''),
      op.base_version === undefined ? undefined : String(op.base_version),
      (p.row ?? {}) as Json);
    return {
      state: 'done', targetKind: 'daily_plan_row',
      targetId: String(p.site_id ?? ''), result: { row },
    };
  }
}
