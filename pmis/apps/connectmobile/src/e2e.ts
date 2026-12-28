/**
 * Connect Mobile E2E client (item 27): the real wired client for the Connect
 * end-to-end encryption endpoints of migration 9631, in the one mobile
 * application. The server is a relay and a key directory, never a reader:
 * this client only ever sends public keys, certificates, per-device
 * envelopes, ciphertext and the opaque sealed recovery backup. Any payload
 * carrying a private-key/secret field is refused on the device before it
 * leaves, so zero secrets ride in a payload by construction. Private keys
 * are generated and held by the shell's key store and never enter here.
 *
 * Behind the server switch connect.features.e2e (OFF by default) on top of
 * the app enabled/kill switches: the local settings are read before every
 * call and a server refusal (403 while off) is never retried. The shell
 * injects the transport (it owns the base URL and the authenticated HTTP
 * stack); this client never opens a socket itself. Transient failures
 * (network, 408, 429, 5xx) retry with backoff, at most 3 attempts, then the
 * attempt is dead-lettered in the bounded in-memory delivery log
 * (method/path/status/attempt only -- never a key, envelope or ciphertext).
 * Concurrent directory reads for the same users dedupe to one request.
 */
import type { ConnectMobileSettings } from './settings.js';

export interface E2eTransportResponse { status: number; body: unknown }
export type E2eTransport = (req: {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  body?: unknown;
  headers: Record<string, string>;
}) => Promise<E2eTransportResponse>;

export interface E2eDeliveryLogEntry {
  at: string;
  method: string;
  path: string;
  attempt: number;
  status: number | null;
  outcome: 'ok' | 'retry' | 'refused' | 'dead_letter';
}

export class E2eClientError extends Error {
  constructor(readonly reason: string, readonly status: number | null) {
    super(reason);
    this.name = 'E2eClientError';
  }
}

const SECRET_FIELD = /(private|secret|seed|mnemonic|recovery_code|password)/i;

/** True when a payload carries a secret field anywhere inside it. */
export function payloadCarriesSecret(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(payloadCarriesSecret);
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).some(
      ([k, v]) => SECRET_FIELD.test(k) || payloadCarriesSecret(v));
  }
  return false;
}

export const E2E_MAX_ATTEMPTS = 3;
export function shouldRetryE2e(attempt: number, status: number | null): boolean {
  if (attempt >= E2E_MAX_ATTEMPTS) return false;
  if (status === null) return true;
  return status === 408 || status === 429 || status >= 500;
}
export function e2eRetryDelayMs(attempt: number): number {
  return Math.min(400 * 2 ** Math.max(0, attempt - 1), 2000);
}

const LOG_MAX = 100;

export class ConnectE2eClient {
  private readonly log: E2eDeliveryLogEntry[] = [];
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(private readonly opts: {
    settings: () => ConnectMobileSettings;
    /** Bearer token when the shell holds one; the Capacitor web shell authenticates by session cookie and omits it. */
    accessToken?: () => Promise<string>;
    transport: E2eTransport;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
  }) {}

  deliveryLog(): readonly E2eDeliveryLogEntry[] {
    return [...this.log];
  }

  private record(e: E2eDeliveryLogEntry): void {
    this.log.push(e);
    if (this.log.length > LOG_MAX) this.log.splice(0, this.log.length - LOG_MAX);
  }

  private async request<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
    const s = this.opts.settings();
    if (!s.enabled) throw new E2eClientError('disabled', null);
    if (s.killSwitch) throw new E2eClientError('killed', null);
    if (body !== undefined && payloadCarriesSecret(body)) {
      throw new E2eClientError('secret_in_payload', null);
    }
    const transport = this.opts.transport;
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    for (let attempt = 1; attempt <= E2E_MAX_ATTEMPTS; attempt++) {
      try {
        const token = await this.opts.accessToken?.();
        const res = await transport({
          method, path, body,
          headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
        });
        if (res.status >= 200 && res.status < 300) {
          this.record({ at: new Date(this.opts.now?.() ?? Date.now()).toISOString(), method, path, attempt, status: res.status, outcome: 'ok' });
          return res.body as T;
        }
        const willRetry = shouldRetryE2e(attempt, res.status);
        this.record({
          at: new Date(this.opts.now?.() ?? Date.now()).toISOString(), method, path, attempt, status: res.status,
          outcome: willRetry ? 'retry' : attempt >= E2E_MAX_ATTEMPTS && shouldRetryE2e(attempt - 1, res.status) ? 'dead_letter' : 'refused',
        });
        if (!willRetry) throw new E2eClientError(`http_${res.status}`, res.status);
      } catch (e) {
        if (e instanceof E2eClientError) throw e;
        const willRetry = shouldRetryE2e(attempt, null);
        this.record({
          at: new Date(this.opts.now?.() ?? Date.now()).toISOString(), method, path, attempt, status: null,
          outcome: willRetry ? 'retry' : 'dead_letter',
        });
        if (!willRetry) throw new E2eClientError('network', null);
      }
      await sleep(e2eRetryDelayMs(attempt));
    }
    throw new E2eClientError('dead_letter', null);
  }

  /** The server door state (connect.features.e2e); read before offering E2E. */
  e2eSettings(): Promise<Record<string, unknown>> {
    return this.request('GET', '/settings/connect-e2e');
  }

  identity(): Promise<Record<string, unknown>> {
    return this.request('GET', '/messages/e2e/identity');
  }

  createIdentity(identityPublicKey: string): Promise<Record<string, unknown>> {
    return this.request('POST', '/messages/e2e/identity', { identity_public_key: identityPublicKey });
  }

  /** The opaque sealed recovery backup only; the recovery code never leaves the device. */
  saveRecoveryBackup(sealedBackup: string): Promise<{ saved: boolean }> {
    return this.request('POST', '/messages/e2e/identity/backup', { recovery_backup: sealedBackup });
  }

  /** My own sealed recovery backup for the restore flow; only the recovery code on the device opens it. */
  recoveryBackup(): Promise<{ has_recovery_backup: boolean; recovery_backup: string | null }> {
    return this.request('GET', '/messages/e2e/identity/backup');
  }

  /** Complete delete of my identity, sealed backup and devices; works while E2E is off. */
  deleteIdentity(reason: string): Promise<{ deleted: boolean; devices_deleted: number; has_identity: boolean }> {
    return this.request('DELETE', '/messages/e2e/identity', { reason });
  }

  devices(): Promise<unknown[]> {
    return this.request('GET', '/messages/e2e/devices');
  }

  registerDevice(devicePublicKey: string, deviceSigningPublicKey: string, certificate: string): Promise<{ id: string }> {
    return this.request('POST', '/messages/e2e/devices', {
      device_public_key: devicePublicKey,
      device_signing_public_key: deviceSigningPublicKey,
      certificate,
    });
  }

  approveDevice(id: string): Promise<{ approved: boolean }> {
    return this.request('POST', `/messages/e2e/devices/${encodeURIComponent(id)}/approve`);
  }

  revokeDevice(id: string): Promise<{ revoked: boolean }> {
    return this.request('POST', `/messages/e2e/devices/${encodeURIComponent(id)}/revoke`);
  }

  /** Public-key directory for the given users; concurrent identical reads dedupe. */
  directory(userIds: string[]): Promise<{ users: unknown[] }> {
    const key = [...userIds].sort().join(',');
    const flying = this.inFlight.get(key);
    if (flying) return flying as Promise<{ users: unknown[] }>;
    const p = this.request<{ users: unknown[] }>(
      'GET', `/messages/e2e/directory?user_ids=${encodeURIComponent(key)}`);
    this.inFlight.set(key, p);
    return p.finally(() => this.inFlight.delete(key));
  }

  threadKeys(threadId: string): Promise<{ versions: unknown[] }> {
    return this.request('GET', `/messages/threads/${encodeURIComponent(threadId)}/e2e/keys`);
  }

  distributeKeys(threadId: string, version: number, envelopes: Record<string, unknown>): Promise<{ version: number }> {
    return this.request('POST', `/messages/threads/${encodeURIComponent(threadId)}/e2e/keys`, { version, envelopes });
  }

  reply(threadId: string, ciphertext: string, keyVersion: number): Promise<Record<string, unknown>> {
    return this.request('POST', `/messages/threads/${encodeURIComponent(threadId)}/e2e/replies`,
      { ciphertext, key_version: keyVersion });
  }

  /** Start an encrypted thread; the client picks the thread id so the first message encrypts under it. */
  startThread(threadId: string, toUserId: string, subject: string, ciphertext: string,
    envelopes: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request('POST', '/messages/threads/e2e', {
      thread_id: threadId, to_user_id: toUserId, subject, ciphertext, key_version: 1, envelopes,
    });
  }

  /** Upgrade a plain thread to E2E (one-way; every participant needs an identity and an active device). */
  upgradeThread(threadId: string): Promise<Record<string, unknown>> {
    return this.request('POST', `/messages/threads/${encodeURIComponent(threadId)}/e2e/upgrade`);
  }
}
