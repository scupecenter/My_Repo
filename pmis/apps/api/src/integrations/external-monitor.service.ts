import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { ProblemException, problems } from '../common/problem';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbCallService } from '../db/db-call.service';
import { integrationEncKeys } from './external-integrations.service';
import { makeVault } from './framework/secret-vault';
import { checkWebhookUrl, requestPinnedHttps, resolveWebhookUrl } from './outbound.service';
import {
  EXTERNAL_MONITOR_DEFAULTS,
  EXTERNAL_MONITOR_MAX_ATTEMPTS,
  externalMonitorDecision,
  externalMonitorDeliveryState,
  externalMonitorPayload,
  externalMonitorRetryDelayMs,
  isExternalMonitorUrl,
  normaliseExternalMonitorSettings,
  type ExternalMonitorSettings,
  type ExternalMonitorState,
} from '../health/external-monitor';
import { HealthChecks } from '../health/health-checks';

type Json = Record<string, unknown>;
const VAULT_KEY = 'external_monitoring';

/**
 * ARCH46-21 transport: the heartbeat/alert sender. Every cycle re-reads the
 * settings (a save applies from the next cycle, no restart), decrypts the
 * sealed URLs in memory only, and posts status words over the pinned-https
 * transport (public addresses only, no redirects, SSRF-safe). Results and the
 * threshold/cooldown/escalation state fold through external_monitor_record();
 * retention through external_monitor_purge(). A failed cycle never throws into
 * the process: the external monitor's silence is itself the alarm.
 */
@Injectable()
export class ExternalMonitorService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('ExternalMonitor');
  private timer: NodeJS.Timeout | undefined;
  private inflight = false;

  constructor(
    private readonly db: DbCallService,
    private readonly checks: HealthChecks,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    const tick = () => {
      void this.cycle()
        .catch((e: unknown) => {
          // Never silent, never secret-bearing: error class only, no URL/message.
          this.log.error(`external monitor cycle failed (${e instanceof Error ? e.name : 'unknown'})`);
        })
        .finally(() => { void this.schedule(tick); });
    };
    void this.schedule(tick);
  }

  onModuleDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
  }

  private async schedule(tick: () => void): Promise<void> {
    let minutes = EXTERNAL_MONITOR_DEFAULTS.heartbeat_interval_minutes;
    try {
      const rows = await this.db.rows<{ j: Json }>(Prisma.sql`SELECT external_monitor_cfg() AS j`);
      const v = rows[0]?.j?.heartbeat_interval_minutes;
      if (typeof v === 'number' && v > 0) minutes = v;
    } catch (e) { this.log.warn(`external monitor cadence read failed (${e instanceof Error ? e.name : 'unknown'}); default cadence stands`); }
    this.timer = setTimeout(tick, minutes * 60000);
    this.timer.unref();
  }

  private vault() {
    const keys = integrationEncKeys(this.config.totpEncKey, this.config.integrationEncKey);
    if (!keys) throw new ProblemException(500, 'internal_error', { detail: 'The integration secret key is not configured.' });
    return makeVault(this.config.fileEnc, keys[0] ?? null);
  }

  private unseal(enc: unknown): string | null {
    if (typeof enc !== 'string' || !enc) return null;
    try {
      const url = this.vault().decrypt(VAULT_KEY, enc);
      return isExternalMonitorUrl(url) ? url : null;
    } catch {
      return null;
    }
  }

  /** Settings for the screen: flags and state only, never a URL. */
  async settings(): Promise<Json> {
    const rows = await this.db.rows<{ j: Json }>(Prisma.sql`SELECT external_monitor_settings_json() AS j`);
    return rows[0]?.j ?? {};
  }

  /** Save: URLs arrive in clear over the admin session, are validated public-https, sealed, and never returned. */
  async saveSettings(body: unknown): Promise<Json> {
    const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Json;
    const { reason, heartbeat_url, alert_url, ...rest } = b;
    if (typeof reason !== 'string' || reason.trim().length < 3)
      throw problems.validation([{ path: '/reason', code: 'required', message: 'a reason of at least 3 characters is required.' }]);
    let normalised: ExternalMonitorSettings;
    try {
      normalised = normaliseExternalMonitorSettings(rest, EXTERNAL_MONITOR_DEFAULTS);
    } catch (e) {
      throw problems.validation([{ path: '/', code: 'invalid', message: e instanceof Error ? e.message : 'invalid settings' }]);
    }
    // Only the fields the admin actually sent are saved (partial save keeps the rest).
    const patch: Json = {};
    for (const k of Object.keys(EXTERNAL_MONITOR_DEFAULTS) as (keyof ExternalMonitorSettings)[])
      if (k in rest) patch[k] = normalised[k];
    for (const [field, value] of [['heartbeat_url_enc', heartbeat_url], ['alert_url_enc', alert_url]] as const) {
      if (value === undefined) continue;
      if (value === null || value === '') { patch[field] = ''; continue; }
      if (!isExternalMonitorUrl(value))
        throw problems.validation([{ path: `/${field.replace('_enc', '')}`, code: 'invalid', message: 'An https URL with a host is required.' }]);
      const bad = await checkWebhookUrl(value);
      if (bad) throw problems.validation([{ path: `/${field.replace('_enc', '')}`, code: 'invalid', message: `The URL is refused: ${bad}.` }]);
      patch[field] = this.vault().encrypt(VAULT_KEY, value);
    }
    const rows = await this.db.rows<{ j: Json }>(Prisma.sql`
      SELECT admin_set_external_monitor_settings(${JSON.stringify(patch)}::jsonb, ${reason}::text) AS j`);
    return rows[0]?.j ?? {};
  }

  private async post(url: string, payload: unknown, timeoutMs: number): Promise<{ ok: boolean; status: number | null; error: string | null; latency: number }> {
    const started = Date.now();
    try {
      const resolved = await resolveWebhookUrl(url);
      if ('error' in resolved) return { ok: false, status: null, error: 'url_refused', latency: Date.now() - started };
      const status = await requestPinnedHttps(resolved.target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'ShamEPM-ExternalMonitor/1' },
        body: JSON.stringify(payload),
        timeoutMs,
      });
      return { ok: status >= 200 && status < 300, status, error: status >= 200 && status < 300 ? null : 'http_status', latency: Date.now() - started };
    } catch {
      return { ok: false, status: null, error: 'unreachable', latency: Date.now() - started };
    }
  }

  private async record(kind: string, r: { ok: boolean; status: number | null; error: string | null; latency: number }, failures: number, action: string, attempt = 1, deliveryState?: string): Promise<void> {
    const state = deliveryState ?? externalMonitorDeliveryState(r.ok, attempt, r.status, r.error);
    await this.db.jobRows('external_monitor', Prisma.sql`
      SELECT external_monitor_record(${kind}::text, ${r.ok}::boolean,
        ${r.status}::integer, ${r.error}::text, ${r.latency}::integer,
        ${failures}::integer, ${action}::text, ${attempt}::integer, ${state}::text) AS j`);
  }

  /**
   * Bounded retry with dead-letter (item 13): up to 3 attempts on transient
   * failure (network, 429, 5xx) with backoff; every attempt is recorded
   * (retry_pending, then delivered or dead_letter). Intermediate attempts use
   * action 'none' so state folds once, on the final attempt. A record/audit
   * failure propagates to the caller — it is never swallowed.
   */
  private async postWithRetry(kind: string, url: string, payload: unknown, timeoutMs: number, failures: number, action: string) {
    let last = { ok: false, status: null as number | null, error: 'unreachable' as string | null, latency: 0 };
    for (let attempt = 1; attempt <= EXTERNAL_MONITOR_MAX_ATTEMPTS; attempt += 1) {
      last = await this.post(url, payload, timeoutMs);
      const state = externalMonitorDeliveryState(last.ok, attempt, last.status, last.error);
      const final = state !== 'retry_pending';
      await this.record(kind, last, failures, final ? action : 'none', attempt, state);
      if (final) return { ...last, attempts: attempt, delivery_state: state };
      await new Promise((resolve) => { setTimeout(resolve, externalMonitorRetryDelayMs(attempt)); });
    }
    return { ...last, attempts: EXTERNAL_MONITOR_MAX_ATTEMPTS, delivery_state: 'dead_letter' as const };
  }

  /** Connection test from the screen: one test message to each configured URL, recorded like a cycle. */
  async test(): Promise<Json> {
    const rows = await this.db.rows<{ j: Json }>(Prisma.sql`SELECT external_monitor_cfg_for_job() AS j`);
    const cfg = rows[0]?.j ?? {};
    const timeout = typeof cfg.timeout_ms === 'number' ? cfg.timeout_ms : EXTERNAL_MONITOR_DEFAULTS.timeout_ms;
    const results: Json = {};
    for (const [name, enc] of [['heartbeat', cfg.heartbeat_url_enc], ['alert', cfg.alert_url_enc]] as const) {
      const url = this.unseal(enc);
      if (!url) { results[name] = { configured: false }; continue; }
      const r = await this.postWithRetry('test', url, externalMonitorPayload('test', { database: 'ok' }, 0), timeout, 0, 'none');
      results[name] = { configured: true, ok: r.ok, status_code: r.status, error_code: r.error,
        latency_ms: r.latency, attempts: r.attempts, delivery_state: r.delivery_state };
    }
    return { results };
  }

  /** One heartbeat cycle. Public for tests; the timer is the normal caller. */
  async cycle(): Promise<void> {
    if (this.inflight) return;
    this.inflight = true;
    try {
      const cfg = await this.db.jobRows<{ j: Json }>('external_monitor',
        Prisma.sql`SELECT external_monitor_cfg_for_job() AS j`)
        .then((rows) => rows[0]?.j ?? {}).catch((e: unknown) => { this.log.warn(`external monitor config read failed (${e instanceof Error ? e.name : 'unknown'})`); return null; });
      if (!cfg || cfg.enabled !== true) return;
      const settings = normaliseExternalMonitorSettings(
        Object.fromEntries(Object.entries(cfg).filter(([k]) => k in EXTERNAL_MONITOR_DEFAULTS)),
        EXTERNAL_MONITOR_DEFAULTS,
      );
      const state = (cfg.state ?? {}) as Partial<ExternalMonitorState>;
      const st: ExternalMonitorState = {
        consecutive_failures: Number(state.consecutive_failures ?? 0),
        down_since: (state.down_since as string | null) ?? null,
        last_alert_at: (state.last_alert_at as string | null) ?? null,
        escalation_count: Number(state.escalation_count ?? 0),
        next_escalation_at: (state.next_escalation_at as string | null) ?? null,
      };
      const words: Record<string, string> = { database: 'ok' };
      if (settings.include_health_words) {
        words.storage = await this.checks.storage().catch(() => 'failing');
        words.migrations = await this.checks.migrations().catch(() => 'unknown');
        words.pdf = await this.checks.pdf().catch(() => 'unknown');
      }
      const healthOk = words.storage !== 'failing' && words.migrations !== 'behind';
      const heartbeatUrl = this.unseal(cfg.heartbeat_url_enc);
      const alertUrl = this.unseal(cfg.alert_url_enc);
      let delivered = true;
      let result = { ok: true, status: null as number | null, error: null as string | null, latency: 0 };
      if (heartbeatUrl) {
        result = await this.post(heartbeatUrl,
          externalMonitorPayload('heartbeat', words, st.consecutive_failures), settings.timeout_ms);
        delivered = result.ok;
      }
      const ok = delivered && healthOk;
      const decision = externalMonitorDecision(settings, st, ok, new Date());
      await this.record('heartbeat', { ...result, ok }, decision.consecutive_failures, 'none');
      if (decision.action !== 'none') {
        const target = alertUrl ?? heartbeatUrl;
        if (!target) {
          // Enabled with nowhere to send is a dead letter, recorded and
          // logged — never a silent drop.
          await this.record(decision.action,
            { ok: false, status: null, error: 'no_target', latency: 0 },
            decision.consecutive_failures, decision.action, EXTERNAL_MONITOR_MAX_ATTEMPTS, 'dead_letter');
          this.log.error(`external monitor ${decision.action} dead-lettered: no alert or heartbeat URL configured`);
        } else {
          const r = await this.postWithRetry(decision.action, target,
            externalMonitorPayload(decision.action, words, decision.consecutive_failures),
            settings.timeout_ms, decision.consecutive_failures, decision.action);
          if (!r.ok) this.log.warn(`external monitor ${decision.action} delivery ${r.delivery_state} after ${r.attempts} attempts (${r.error ?? r.status})`);
        }
      }
      await this.db.jobRows('external_monitor', Prisma.sql`SELECT external_monitor_purge() AS n`)
        .catch((e: unknown) => {
          this.log.warn(`external monitor retention purge failed (${e instanceof Error ? e.name : 'unknown'})`);
        });
    } finally {
      this.inflight = false;
    }
  }
}
