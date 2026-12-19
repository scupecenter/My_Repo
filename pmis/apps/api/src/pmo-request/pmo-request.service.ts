import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';

export const PMO_REQUEST_KINDS = ['vehicle', 'advance', 'assignment'] as const;
export type PmoRequestKind = (typeof PMO_REQUEST_KINDS)[number];
export const PMO_REQUEST_STATES = ['received_pmo', 'in_preparation', 'ready_to_issue', 'issued', 'executed', 'returned_settled', 'closed_pmo', 'returned_for_gap'] as const;
export type PmoRequestState = (typeof PMO_REQUEST_STATES)[number];

/** One cycle for every kind: PMO receives, chooses the executor, issues, closes. */
export const PMO_REQUEST_NEXT: Record<PmoRequestState, PmoRequestState[]> = {
  received_pmo: ['in_preparation', 'returned_for_gap'],
  in_preparation: ['ready_to_issue', 'returned_for_gap'],
  ready_to_issue: ['issued', 'returned_for_gap'],
  issued: ['executed', 'returned_for_gap'],
  executed: ['returned_settled', 'closed_pmo'],
  returned_settled: ['closed_pmo'],
  returned_for_gap: ['received_pmo'],
  closed_pmo: [],
};
export function transitionRefusal(from: PmoRequestState, to: PmoRequestState, input: { executorId?: string | null; sealedRef?: string | null }): string | null {
  if (!PMO_REQUEST_NEXT[from].includes(to)) return 'invalid_transition';
  if (to === 'in_preparation' && !input.executorId) return 'executor_required';
  if (to === 'issued' && !input.sealedRef) return 'sealed_issue_required';
  return null;
}
/** The three requests a civil/TE site plan may raise; vehicle only when needed. */
export function planRequestKinds(input: { needsVehicle: boolean; needsAdvance: boolean; needsAssignment: boolean }): PmoRequestKind[] {
  const out: PmoRequestKind[] = [];
  if (input.needsVehicle) out.push('vehicle');
  if (input.needsAdvance) out.push('advance');
  if (input.needsAssignment) out.push('assignment');
  return out;
}
export interface PmoRequestSettings { enabled: boolean; positions: Record<PmoRequestKind, string> }
export const PMO_REQUEST_DEFAULTS: PmoRequestSettings = {
  enabled: false,
  positions: { vehicle: 'FLEET_DISPATCHER', advance: 'FIN_ADVISOR', assignment: 'PMO_MANAGER' },
};
export function normalizePmoRequestSettings(raw: unknown): PmoRequestSettings {
  const out: PmoRequestSettings = { enabled: false, positions: { ...PMO_REQUEST_DEFAULTS.positions } };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  if (typeof r.enabled === 'boolean') out.enabled = r.enabled;
  const pos = r.positions as Record<string, unknown> | undefined;
  if (pos) for (const k of PMO_REQUEST_KINDS) {
    if (typeof pos[k] === 'string' && (pos[k] as string).trim()) out.positions[k] = (pos[k] as string).trim();
  }
  return out;
}

/**
 * Unified Request to PMO then the specialist (PMO cycle): from a site civil/TE plan the vehicle
 * (when needed), financial advance and assignment requests arrive at PMO; PMO chooses the executor
 * from its agreed positions, issues/seals, tracks, and closes; the plan sees all three complete.
 */
@Injectable()
export class PmoRequestService {
  constructor(private readonly db: DbDoorService) {}

  private async settings(): Promise<PmoRequestSettings> {
    const rows = await this.db.queryRows<{ v: unknown }[]>(Prisma.sql`SELECT value AS v FROM settings WHERE key = 'pmo.requests'`).catch(() => []);
    return normalizePmoRequestSettings(rows[0]?.v);
  }
  private async requireEnabled() {
    const cfg = await this.settings();
    if (!cfg.enabled) throw problems.forbidden('action_forbidden', 'PMO requests are turned off in Settings > PMO > Requests.');
    return cfg;
  }

  async status() {
    const requests = await this.db.queryRows(Prisma.sql`SELECT * FROM pmo_requests ORDER BY created_at DESC LIMIT 200`).catch(() => []);
    return { settings: await this.settings(), requests };
  }

  async saveSettings(auth: AuthContext, raw: unknown) {
    if (!auth.state.isAdmin) throw problems.forbidden('action_forbidden', 'PMO request settings are System Admin / PMO only.');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(500), settings: z.unknown() }).strict(), raw);
    const cfg = normalizePmoRequestSettings(b.settings);
    await this.db.execute(Prisma.sql`
      INSERT INTO settings (key, value, description, updated_at)
      VALUES ('pmo.requests', ${JSON.stringify(cfg)}::jsonb, ${`PMO request setting: ${b.reason}`}, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`);
    return this.status();
  }

  async create(auth: AuthContext, raw: unknown) {
    const cfg = await this.requireEnabled();
    const b = parse(z.object({
      kind: z.enum(PMO_REQUEST_KINDS), reason: z.string().trim().min(3).max(1000),
      source_key: z.string().trim().min(1).max(200), plan_ref: z.string().trim().max(200).optional(),
      discipline: z.enum(['civil', 'te']).optional(), amount: z.number().positive().optional(),
      vehicle_type: z.string().trim().max(120).optional(),
    }).strict(), raw);
    if (b.kind === 'advance' && !b.amount) throw problems.validation([{ path: '/amount', code: 'invalid', message: 'An advance request needs an amount.' }]);
    const rows = await this.db.queryRows<{ id: string }[]>(Prisma.sql`
      INSERT INTO pmo_requests (kind, plan_ref, discipline, requester_id, executor_position, amount, vehicle_type, reason, source_key)
      VALUES (${b.kind}, ${b.plan_ref ?? null}, ${b.discipline ?? null}, ${auth.user.id}::uuid,
              ${cfg.positions[b.kind]}, ${b.amount ?? null}, ${b.vehicle_type ?? null}, ${b.reason}, ${b.source_key})
      ON CONFLICT (source_key) DO UPDATE SET updated_at = now() RETURNING id`);
    const created = rows[0];
    if (!created) throw problems.validation([{ path: '/source_key', code: 'invalid', message: 'The PMO request could not be created.' }]);
    await this.db.execute(Prisma.sql`
      INSERT INTO pmo_request_events (request_id, to_state, actor_id, note)
      VALUES (${created.id}::uuid, 'received_pmo', ${auth.user.id}::uuid, ${b.reason})`);
    return this.status();
  }

  async transition(auth: AuthContext, raw: unknown) {
    await this.requireEnabled();
    const b = parse(z.object({
      id: z.string().uuid(), to: z.enum(PMO_REQUEST_STATES),
      executor_id: z.string().uuid().optional(), sealed_ref: z.string().trim().max(500).optional(),
      note: z.string().trim().max(1000).optional(),
    }).strict(), raw);
    const rows = await this.db.queryRows<{ state: PmoRequestState; executor_id: string | null }[]>(
      Prisma.sql`SELECT state, executor_id FROM pmo_requests WHERE id = ${b.id}::uuid`);
    if (!rows[0]) throw problems.notFound('PMO request not found.');
    const refusal = transitionRefusal(rows[0].state, b.to, { executorId: b.executor_id ?? rows[0].executor_id, sealedRef: b.sealed_ref });
    if (refusal) throw problems.validation([{ path: '/to', code: 'invalid', message: refusal }]);
    if (b.to === 'closed_pmo' && !auth.state.isAdmin) {
      throw problems.forbidden('action_forbidden', 'Only PMO closes a PMO request.');
    }
    await this.db.execute(Prisma.sql`
      UPDATE pmo_requests SET state = ${b.to},
        executor_id = COALESCE(${b.executor_id ?? null}::uuid, executor_id),
        sealed_ref = COALESCE(${b.sealed_ref ?? null}, sealed_ref),
        locked = (locked OR ${b.to} = 'closed_pmo'), updated_at = now()
      WHERE id = ${b.id}::uuid`);
    await this.db.execute(Prisma.sql`
      INSERT INTO pmo_request_events (request_id, from_state, to_state, actor_id, note)
      VALUES (${b.id}::uuid, ${rows[0].state}, ${b.to}, ${auth.user.id}::uuid, ${b.note ?? null})`);
    return this.status();
  }
}
