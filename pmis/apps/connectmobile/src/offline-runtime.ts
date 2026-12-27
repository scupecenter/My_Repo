/**
 * Connect Mobile offline flow: the one runtime the shell drives for offline
 * work. It owns the encrypted offline store (briefcase entries and the sync
 * queue, sealed at rest under the device key) and runs every offline action
 * through the settings contract and the one sync engine:
 *
 *  - queueing refuses approvals and the other online-only kinds, and refuses
 *    everything while the app is disabled, the kill switch is on, or offline
 *    is off in settings; already-queued work is preserved, never dropped;
 *  - a sync pass first evicts briefcase entries past their horizon, then
 *    starts only when the network allows it (Wi-Fi-only rule) and the device
 *    is not revoked, and sends through syncActions so group order,
 *    idempotency and the attention queue keep their single implementation;
 *  - briefcase caching and reads go through the store, so the attachment
 *    policy and size budget are enforced on every write and nothing is ever
 *    kept in plaintext;
 *  - server revocation wipes the sealed briefcase and queue and reports the
 *    wipe; explicit sign-out wipe clears everything. The kill switch calls
 *    neither: it preserves data and pending work.
 *
 * The shell supplies the plain key/value backend, the keystore key provider,
 * the live settings, the network reading and the send door; this flow adds
 * no second queue, no second store and no transport of its own.
 */
import { syncAllowedOn, type BriefcaseState } from './offline.js';
import {
  EncryptedOfflineStore,
  type DeviceKeyProvider,
  type KeyValueBackend,
  type StoredBriefcaseEntry,
} from './offline-store.js';
import type { ConnectMobileSettings } from './settings.js';
import {
  canQueueOffline,
  syncActions,
  type ConnectMobileAction,
  type SendOutcome,
  type SyncResult,
} from './sync.js';
import type { RevocationReport } from './device-revocation.js';

export interface OfflineRuntimeDeps {
  /** Plain storage the shell supplies; values are always sealed records. */
  backend: KeyValueBackend;
  /** Device key from the platform keystore; never stored beside the data. */
  keys: DeviceKeyProvider;
  /** Live settings; read on every operation so admin switches apply at once. */
  settings: () => ConnectMobileSettings;
  /** The one send door for queued actions (idempotency key = action id). */
  send: (action: ConnectMobileAction) => Promise<SendOutcome>;
  /** Current network reading; defaults to Wi-Fi when the shell has none. */
  network?: () => 'wifi' | 'cellular' | 'none';
  /** Revoked device ids from the server; a revoked device never syncs. */
  revocation?: { deviceId: string; revokedDeviceIds: readonly string[] };
}

export type OfflineQueueResult =
  | { ok: true }
  | { ok: false; reason: 'disabled' | 'kill_switch' | 'offline_off' | 'online_only' };

export interface OfflineSyncResult extends Omit<SyncResult, 'stopped'> {
  stopped: SyncResult['stopped'] | 'disabled' | 'kill_switch';
}

export interface OfflineRuntime {
  queueAction(action: ConnectMobileAction): Promise<OfflineQueueResult>;
  pendingActions(): Promise<ConnectMobileAction[]>;
  cacheEntry(entry: StoredBriefcaseEntry): Promise<{ ok: true } | { ok: false; reason: string }>;
  readEntry(kind: string, id: string): Promise<StoredBriefcaseEntry | undefined>;
  removeEntry(kind: string, id: string): Promise<void>;
  briefcaseState(): Promise<BriefcaseState>;
  syncNow(): Promise<OfflineSyncResult>;
  wipeRevoked(deviceId: string, report: (r: RevocationReport) => Promise<void>): Promise<RevocationReport>;
  wipe(): Promise<void>;
}

/** Build the offline flow over the shell-supplied backend, key and send door. */
export function createOfflineRuntime(deps: OfflineRuntimeDeps): OfflineRuntime {
  const store = new EncryptedOfflineStore(deps.backend, deps.keys, deps.settings);

  return {
    async queueAction(action) {
      const settings = deps.settings();
      if (!settings.enabled) return { ok: false, reason: 'disabled' };
      if (settings.killSwitch) return { ok: false, reason: 'kill_switch' };
      if (!settings.offline.enabled) return { ok: false, reason: 'offline_off' };
      if (!canQueueOffline(action.kind)) return { ok: false, reason: 'online_only' };
      await store.put({ ...action, state: 'waiting' });
      return { ok: true };
    },

    pendingActions: () => store.list(),

    cacheEntry: (entry) => store.putEntry(entry),

    async readEntry(kind, id) {
      return (await store.getEntry(kind, id)) ?? undefined;
    },

    removeEntry: (kind, id) => store.removeEntry(kind, id),

    briefcaseState: () => store.state(),

    async syncNow() {
      const settings = deps.settings();
      if (!settings.enabled) return { sent: 0, attention: 0, stopped: 'disabled' };
      if (settings.killSwitch) return { sent: 0, attention: 0, stopped: 'kill_switch' };
      if (!syncAllowedOn(settings, deps.network?.() ?? 'wifi')) {
        return { sent: 0, attention: 0, stopped: 'offline' };
      }
      await store.evictExpired();
      return syncActions(store, deps.send, deps.revocation);
    },

    wipeRevoked: (deviceId, report) => store.wipeRevoked(deviceId, report),

    wipe: () => store.wipe(),
  };
}
