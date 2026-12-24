import { api, type RequestOptions } from '@/api/client';
import { enqueue, type FieldAction, type FieldStore } from './fieldOutbox';
import { outcomeOfError, registerFieldSender, type Sender, type SendOutcome } from './fieldSync';

/**
 * Item 85 (migration 999655): offline-first queue for daily_plan, quality,
 * permits_hse and field_assignments, over the existing encrypted IndexedDB
 * outbox (fieldOutbox, AES-256-GCM). Each action id is the client_op_id; the
 * sender replays the op through POST /connect-mobile/offline/replay, where the
 * server ledger dedupes by client_op_id (syncing twice never duplicates), the
 * existing register / daily-plan doors re-check rights, and a version conflict
 * opens the unified review task instead of overwriting silently. Inert while
 * the server flag mobile.offline_sync.enabled is OFF: the door refuses and the
 * action needs attention with that reason, nothing is sent anywhere else.
 */
export const OFFLINE_OP_KIND = 'offline_op';
export const OFFLINE_FIRST_REGISTERS = ['quality', 'permits_hse', 'field_assignments'] as const;
export type OfflineFirstRegister = (typeof OFFLINE_FIRST_REGISTERS)[number];

export interface OfflineOpPayload {
  client_op_id: string;
  kind: 'register_create' | 'register_edit' | 'daily_plan_add_site' | 'daily_plan_save_row';
  register_key?: OfflineFirstRegister;
  target_record_id?: string;
  base_version?: number;
  client_updated_at: string;
  payload: Record<string, unknown>;
}

export interface OfflineFirstClient {
  post<T>(path: string, opts?: RequestOptions): Promise<T>;
}

interface ReplayAnswer {
  items?: { client_op_id: string; state: string; reason?: string; replayed?: boolean }[];
}

export const createOfflineFirstSender = (client: OfflineFirstClient = api): Sender =>
  async (a: FieldAction): Promise<SendOutcome> => {
    const op = (a.payload as { op?: OfflineOpPayload } | undefined)?.op;
    if (!op || op.client_op_id !== a.id) return { kind: 'refused', reason: 'invalid_payload', message: a.kind };
    try {
      const answer = await client.post<ReplayAnswer>('/connect-mobile/offline/replay', {
        body: { batch_id: a.id, ops: [op] },
        idempotencyKey: a.id,
      });
      const item = answer.items?.[0];
      if (!item) return { kind: 'retry' };
      if (item.state === 'done') return { kind: 'ok' };
      return {
        kind: 'refused',
        reason: item.reason ?? item.state,
        message: item.state === 'conflict' ? 'conflict_review' : (item.reason ?? item.state),
      };
    } catch (e) {
      return outcomeOfError(e);
    }
  };

export const registerOfflineFirstSender = (client: OfflineFirstClient = api): void => {
  registerFieldSender(OFFLINE_OP_KIND, createOfflineFirstSender(client));
};

type Limits = { max_queue: number; max_photo_mb: number };

async function queueOp(
  store: FieldStore,
  limits: Limits,
  label: string,
  op: Omit<OfflineOpPayload, 'client_op_id' | 'client_updated_at'>,
): Promise<boolean> {
  // enqueue mints the action id; the op is stamped with it after queueing by
  // rewriting the stored action, so client_op_id === action id === Idempotency-Key.
  const r = await enqueue(store, {
    kind: OFFLINE_OP_KIND,
    groupId: op.kind.startsWith('daily_plan')
      ? `daily_plan:${String(op.payload.region_id ?? '')}:${String(op.payload.date ?? '')}`
      : `${op.register_key}:${op.target_record_id ?? 'new'}`,
    label,
    payload: {},
    capturedAt: new Date().toISOString(),
  }, limits);
  if (!r.ok) return false;
  const full: OfflineOpPayload = {
    ...op, client_op_id: r.action.id, client_updated_at: r.action.createdAt,
  };
  await store.put({ ...r.action, payload: { op: full as unknown as Record<string, unknown> } });
  return true;
}

export const queueDailyPlanSite = (
  store: FieldStore, limits: Limits, label: string,
  input: { region_id: number; date: string; site_code: string; plan_version: number },
): Promise<boolean> => queueOp(store, limits, label, {
  kind: 'daily_plan_add_site', base_version: input.plan_version,
  payload: { region_id: input.region_id, date: input.date, site_code: input.site_code },
});

export const queueRegisterCreate = (
  store: FieldStore, limits: Limits, label: string,
  registerKey: OfflineFirstRegister, input: Record<string, unknown>,
): Promise<boolean> => queueOp(store, limits, label, {
  kind: 'register_create', register_key: registerKey, payload: { input },
});

export const queueRegisterEdit = (
  store: FieldStore, limits: Limits, label: string,
  registerKey: OfflineFirstRegister, recordId: string, baseVersion: number,
  patch: Record<string, unknown>,
): Promise<boolean> => queueOp(store, limits, label, {
  kind: 'register_edit', register_key: registerKey, target_record_id: recordId,
  base_version: baseVersion, payload: { patch },
});

/** Sync-status counts for the queue tab, from the local queue alone. */
export function offlineSyncCounts(queue: readonly FieldAction[]): {
  waiting: number; attention: number; conflicts: number; done: number;
} {
  const ops = queue.filter((a) => a.kind === OFFLINE_OP_KIND);
  return {
    waiting: ops.filter((a) => a.state === 'waiting').length,
    attention: ops.filter((a) => a.state === 'attention' && a.reason !== 'conflict_manual_review').length,
    conflicts: ops.filter((a) => a.state === 'attention' && a.reason === 'conflict_manual_review').length,
    done: ops.filter((a) => a.state === 'done').length,
  };
}
