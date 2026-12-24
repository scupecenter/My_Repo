/**
 * Item 85: offline-first mobile client over the existing encrypted store
 * (offline-store.ts, AES-256-GCM) and queue rules (sync.ts). Queueable targets
 * are exactly daily_plan, quality, permits_hse and field_assignments. Every op
 * carries a client_op_id (its idempotency identity: the server ledger answers
 * a replay with the first result, so syncing twice never duplicates work).
 * Replay sends the waiting ops in order to POST /connect-mobile/offline/replay;
 * done ops leave the queue, conflict/attention ops stay visible for the unified
 * review task and are never overwritten silently. Delta sync keeps an opaque
 * cursor in the briefcase. A remote revoke/wipe reported by the status door
 * wipes the encrypted store and acknowledges. Everything is inert while the
 * server flag mobile.offline_sync.enabled is OFF (the doors refuse).
 */
import type { EncryptedOfflineStore } from './offline-store.js';
import type { ConnectMobileAction } from './sync.js';

export const OFFLINE_FIRST_REGISTERS = ['quality', 'permits_hse', 'field_assignments'] as const;
export type OfflineFirstRegister = (typeof OFFLINE_FIRST_REGISTERS)[number];
export type OfflineOpKind =
  | 'register_create'
  | 'register_edit'
  | 'daily_plan_add_site'
  | 'daily_plan_save_row';

export interface OfflineOp {
  client_op_id: string;
  kind: OfflineOpKind;
  register_key?: OfflineFirstRegister;
  target_record_id?: string;
  base_version?: number;
  client_updated_at: string;
  payload: Record<string, unknown>;
}

export interface OfflineTransport {
  post(path: string, body: unknown): Promise<Record<string, unknown>>;
  get(path: string): Promise<Record<string, unknown>>;
}

const CURSOR_KIND = 'mobile_sync_cursor';

let counter = 0;
export function newClientOpId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  counter += 1;
  return `op-${Date.now().toString(36)}-${counter.toString(36)}`;
}

const groupOf = (op: OfflineOp): string =>
  op.kind.startsWith('daily_plan')
    ? `daily_plan:${String(op.payload.region_id ?? '')}:${String(op.payload.date ?? '')}`
    : `${op.register_key}:${op.target_record_id ?? op.client_op_id}`;

/** Queue one op in the encrypted store. The action id IS the client_op_id. */
export async function enqueueOfflineOp(
  store: EncryptedOfflineStore,
  op: Omit<OfflineOp, 'client_op_id' | 'client_updated_at'> & Partial<Pick<OfflineOp, 'client_op_id' | 'client_updated_at'>>,
  label: string,
): Promise<OfflineOp> {
  const full: OfflineOp = {
    ...op,
    client_op_id: op.client_op_id ?? newClientOpId(),
    client_updated_at: op.client_updated_at ?? new Date().toISOString(),
  };
  const action: ConnectMobileAction = {
    id: full.client_op_id,
    kind: `offline_op:${full.kind}`,
    groupId: groupOf(full),
    label,
    payload: { op: full as unknown as Record<string, unknown> },
    createdAt: full.client_updated_at,
    state: 'waiting',
    tries: 0,
  };
  await store.put(action);
  return full;
}

export const enqueueDailyPlanSite = (
  store: EncryptedOfflineStore,
  input: { region_id: number; date: string; site_code: string; plan_version: number },
  label: string,
): Promise<OfflineOp> =>
  enqueueOfflineOp(store, {
    kind: 'daily_plan_add_site',
    base_version: input.plan_version,
    payload: { region_id: input.region_id, date: input.date, site_code: input.site_code },
  }, label);

export const enqueueRegisterCreate = (
  store: EncryptedOfflineStore,
  registerKey: OfflineFirstRegister,
  input: Record<string, unknown>,
  label: string,
): Promise<OfflineOp> =>
  enqueueOfflineOp(store, { kind: 'register_create', register_key: registerKey, payload: { input } }, label);

export const enqueueRegisterEdit = (
  store: EncryptedOfflineStore,
  registerKey: OfflineFirstRegister,
  recordId: string,
  baseVersion: number,
  patch: Record<string, unknown>,
  label: string,
): Promise<OfflineOp> =>
  enqueueOfflineOp(store, {
    kind: 'register_edit',
    register_key: registerKey,
    target_record_id: recordId,
    base_version: baseVersion,
    payload: { patch },
  }, label);

export interface ReplaySummary {
  sent: number;
  done: number;
  conflict: number;
  attention: number;
  replayed: number;
  stopped: 'offline' | 'auth' | null;
}

/**
 * Replay the waiting ops once, in queue order. A transport failure stops the
 * pass with the queue intact (airplane mode); the next pass replays the same
 * client_op_ids, and the server ledger dedupes anything already applied.
 */
export async function replayOfflineOps(
  store: EncryptedOfflineStore,
  transport: OfflineTransport,
  deviceId: string,
  batchId: string = newClientOpId(),
): Promise<ReplaySummary> {
  const waiting = (await store.list()).filter(
    (a) => a.state === 'waiting' && a.kind.startsWith('offline_op:'));
  const summary: ReplaySummary = { sent: 0, done: 0, conflict: 0, attention: 0, replayed: 0, stopped: null };
  if (waiting.length === 0) return summary;
  let answer: Record<string, unknown>;
  try {
    answer = await transport.post('/connect-mobile/offline/replay', {
      device_id: deviceId,
      batch_id: batchId,
      ops: waiting.map((a) => (a.payload as { op: OfflineOp }).op),
    });
  } catch (e) {
    const status = (e as { status?: number })?.status;
    summary.stopped = status === 401 ? 'auth' : 'offline';
    return summary;
  }
  const items = Array.isArray(answer.items) ? (answer.items as Record<string, unknown>[]) : [];
  const byOp = new Map(items.map((i) => [String(i.client_op_id), i]));
  for (const a of waiting) {
    const item = byOp.get(a.id);
    if (!item) continue;
    summary.sent++;
    if (item.replayed === true) summary.replayed++;
    if (item.state === 'done') {
      summary.done++;
      await store.put({ ...a, state: 'done' });
    } else if (item.state === 'conflict') {
      summary.conflict++;
      await store.put({
        ...a, state: 'attention', reason: String(item.reason ?? 'conflict_manual_review'),
        message: 'conflict_review',
      });
    } else {
      summary.attention++;
      await store.put({
        ...a, state: 'attention', reason: String(item.reason ?? 'attention'),
        message: typeof item.reason === 'string' ? item.reason : undefined,
      });
    }
  }
  return summary;
}

/** Delta sync: fetch changes since the stored cursor and advance it. */
export async function deltaSync(
  store: EncryptedOfflineStore,
  transport: OfflineTransport,
  deviceId: string,
): Promise<{ items: unknown[]; cursor: string | null; hasMore: boolean }> {
  const saved = await store.getEntry(CURSOR_KIND, deviceId);
  const cursor = typeof saved?.data === 'string' ? saved.data : null;
  const q = new URLSearchParams({ device_id: deviceId, ...(cursor ? { cursor } : {}) });
  const answer = await transport.get(`/connect-mobile/offline/delta?${q.toString()}`);
  const next = typeof answer.cursor === 'string' ? answer.cursor : cursor;
  if (next && next !== cursor) {
    await store.putEntry({
      kind: CURSOR_KIND, id: deviceId, version: next, fetchedAt: new Date().toISOString(),
      sizeBytes: next.length, attachmentLevel: 'none', data: next,
    });
  }
  return {
    items: Array.isArray(answer.items) ? answer.items : [],
    cursor: next,
    hasMore: answer.has_more === true,
  };
}

export interface SyncStatusSummary {
  waiting: number;
  attention: number;
  conflicts: number;
  lastOpAt: string | null;
  wipeRequested: boolean;
  revoked: boolean;
  enabled: boolean;
}

/** Pure sync-status summary for the UI, from the queue plus the status door. */
export function syncStatusSummary(
  actions: readonly ConnectMobileAction[],
  status: Record<string, unknown> | null,
): SyncStatusSummary {
  const ops = actions.filter((a) => a.kind.startsWith('offline_op:'));
  const device = (status?.device ?? null) as Record<string, unknown> | null;
  const settings = (status?.settings ?? null) as Record<string, unknown> | null;
  return {
    waiting: ops.filter((a) => a.state === 'waiting').length,
    attention: ops.filter((a) => a.state === 'attention' && a.reason !== 'conflict_manual_review').length,
    conflicts: ops.filter((a) => a.state === 'attention' && a.reason === 'conflict_manual_review').length,
    lastOpAt: typeof status?.last_op_at === 'string' ? status.last_op_at : null,
    wipeRequested: device?.wipe_requested === true,
    revoked: device?.revoked === true,
    enabled: settings?.enabled === true,
  };
}

/**
 * Remote revoke/wipe: when the status door reports a wipe, erase the encrypted
 * store (briefcase + queue) and acknowledge. Returns true when a wipe ran.
 */
export async function applyRemoteWipeIfRequested(
  store: EncryptedOfflineStore,
  transport: OfflineTransport,
  deviceId: string,
): Promise<boolean> {
  const status = await transport.get(
    `/connect-mobile/offline/status?device_id=${encodeURIComponent(deviceId)}`);
  const summary = syncStatusSummary([], status);
  if (!summary.wipeRequested) return false;
  await store.wipe();
  await transport.post(`/connect-mobile/offline/devices/${encodeURIComponent(deviceId)}/wipe-ack`, {});
  return true;
}
