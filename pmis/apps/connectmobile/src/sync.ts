/**
 * Connect Mobile sync contract, aligned with the existing field queue
 * (`apps/web/src/lib/fieldOutbox.ts` + `fieldSync.ts`) so the mobile client
 * reuses the same rules instead of inventing a second protocol:
 * ordered groups, idempotency key = client action id, attention instead of
 * silent drops, approvals never queued offline.
 */
export type ConnectMobileActionState = 'waiting' | 'attention' | 'done';

export interface ConnectMobileAction {
  /** Client id; also the Idempotency-Key, so a replay returns the first answer. */
  id: string;
  kind: string;
  /** Actions of one group are sent in order and stop together on attention. */
  groupId: string;
  label: string;
  payload?: Record<string, unknown>;
  createdAt: string;
  state: ConnectMobileActionState;
  tries: number;
  reason?: string;
  message?: string;
  /** Project the action belongs to; the server re-checks membership on send. */
  projectId?: string;
}

export const MAX_TRIES = 5;

/** Kinds that must never be queued offline (approvals and security changes). */
export const ONLINE_ONLY_KINDS: ReadonlySet<string> = new Set([
  'approval_decide',
  'role_change',
  'security_setting_change',
  'project_membership_change',
  // Item 45 sovereign operations: never queued, never executed from the queue
  // (the server door mobile_sync_action answers attention/online_only too).
  'pac_accept',
  'fac_accept',
  'custody_transfer',
  'retention_release',
  'financial_approve',
  'ptw_lift',
  'loto_remove',
  'handover_accept',
]);

/** Item 45 draft kinds: field capture that lands as a draft, never a write. */
export const OFFLINE_DRAFT_KINDS: ReadonlySet<string> = new Set([
  'qr_scan_draft', 'inspection_draft', 'readiness_draft', 'note_draft',
  'photo_draft', 'ticket_draft', 'progress_draft',
]);

export const canQueueOffline = (kind: string): boolean =>
  OFFLINE_DRAFT_KINDS.has(kind) || kind === 'notification_read' || kind === 'device_heartbeat';

export type SendOutcome =
  | { kind: 'ok' }
  | { kind: 'skip'; note: string }
  | { kind: 'refused'; reason: string; message: string }
  | { kind: 'retry' }
  | { kind: 'auth' };

export interface SyncStore {
  list(): Promise<ConnectMobileAction[]>;
  put(action: ConnectMobileAction): Promise<void>;
}

export interface SyncResult {
  sent: number;
  attention: number;
  stopped: 'offline' | 'auth' | null;
}

/** Same ordering/blocking rules as fieldSync.syncOutbox, storage-agnostic for SQLite on device. */
const syncInFlight = new WeakMap<SyncStore, Promise<SyncResult>>();

/**
 * Concurrent sync triggers over the same store (push wake + app resume +
 * connectivity regain) share ONE pass, so no action is sent twice. The
 * guard is forgotten when the pass settles; it is not a cache.
 */
export function syncActions(
  store: SyncStore,
  send: (action: ConnectMobileAction) => Promise<SendOutcome>,
): Promise<SyncResult> {
  const existing = syncInFlight.get(store);
  if (existing) return existing;
  const pass = syncActionsOnce(store, send);
  syncInFlight.set(store, pass);
  const forget = () => { if (syncInFlight.get(store) === pass) syncInFlight.delete(store); };
  pass.then(forget, forget);
  return pass;
}

async function syncActionsOnce(
  store: SyncStore,
  send: (action: ConnectMobileAction) => Promise<SendOutcome>,
): Promise<SyncResult> {
  const res: SyncResult = { sent: 0, attention: 0, stopped: null };
  const all = [...(await store.list())].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const blocked = new Set(all.filter((a) => a.state === 'attention').map((a) => a.groupId));
  for (const a of all) {
    if (a.state !== 'waiting') continue;
    if (!canQueueOffline(a.kind)) {
      await store.put({ ...a, state: 'attention', reason: 'online_only' });
      blocked.add(a.groupId);
      res.attention++;
      continue;
    }
    if (blocked.has(a.groupId)) {
      await store.put({ ...a, state: 'attention', reason: 'earlier_failed', message: undefined });
      res.attention++;
      continue;
    }
    const out = await send(a);
    if (out.kind === 'ok' || out.kind === 'skip') {
      await store.put({
        ...a,
        state: 'done',
        reason: undefined,
        message: out.kind === 'skip' ? out.note : undefined,
      });
      res.sent++;
    } else if (out.kind === 'refused') {
      await store.put({ ...a, state: 'attention', reason: out.reason, message: out.message });
      blocked.add(a.groupId);
      res.attention++;
    } else if (out.kind === 'auth') {
      res.stopped = 'auth';
      return res;
    } else {
      const tries = a.tries + 1;
      if (tries >= MAX_TRIES) {
        await store.put({ ...a, tries, state: 'attention', reason: 'retries_exhausted' });
        blocked.add(a.groupId);
        res.attention++;
      } else {
        await store.put({ ...a, tries });
        res.stopped = 'offline';
        return res;
      }
    }
  }
  return res;
}
