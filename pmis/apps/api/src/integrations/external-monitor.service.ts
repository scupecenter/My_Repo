import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { ProblemException, problems } from '../common/problem';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbCallService } from '../db/db-call.service';
import { integrationEncKeys } from './external-integrations.service';
import { makeVault } from './framework/secret-vault';
import { checkWebhookUrl, requestPinnedHttpsMeta, resolveWebhookUrl, retryAfterOf } from './pinned-https';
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
import {
  buildMonitoringRequest, monitoringFingerprint, normaliseMonitoringProviders,
  parseMonitoringWebhook, type MonitoringAction, type MonitoringProvider,
  type MonitoringProviderConfig,
} from './monitoring-adapters';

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
  private testInflight = false;
  private lastTestAt = 0;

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
      const rows = await this.db.jobRows<{ j: Json }>('external_monitor', Prisma.sql`SELECT external_monitor_cfg() AS j`);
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

  /** Provider configs from the job cfg, secrets unsealed in memory only. */
  private providersFrom(cfg: Json): MonitoringProviderConfig[] {
    const raw = Array.isArray(cfg.providers_enc) ? cfg.providers_enc : [];
    const decoded = raw.map((e) => {
      const r = (e && typeof e === 'object' ? e : {}) as Json;
      let secret = '';
      if (typeof r.secret_enc === 'string' && r.secret_enc) {
        try { secret = this.vault().decrypt(VAULT_KEY, r.secret_enc); } catch { secret = ''; }
      }
      return { provider: r.provider, enabled: r.enabled, base_url: r.base_url,
        secret, routing_key: r.routing_key, project_id: r.project_id,
        field_map: r.field_map, conflict_policy: r.conflict_policy };
    });
    try { return normaliseMonitoringProviders(decoded); } catch { return []; }
  }

  /** Settings for the screen: flags and state only, never a URL. */
  async settings(): Promise<Json> {
    const rows = await this.db.rows<{ j: Json }>(Prisma.sql`SELECT external_monitor_settings_json() AS j`);
    return rows[0]?.j ?? {};
  }

  /** Save: URLs arrive in clear over the admin session, are validated public-https, sealed, and never returned. */
  async saveSettings(body: unknown): Promise<Json> {
    const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Json;
    const { reason, heartbeat_url, alert_url, providers, ...rest } = b;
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
    if (providers !== undefined) {
      let normalisedProviders: MonitoringProviderConfig[];
      try {
        normalisedProviders = normaliseMonitoringProviders(providers);
      } catch (e) {
        throw problems.validation([{ path: '/providers', code: 'invalid', message: e instanceof Error ? e.message : 'invalid providers' }]);
      }
      // Keep the stored sealed secret when the screen sends none for a
      // provider (write-only secret: absent means unchanged, clear_secret wipes).
      const curRows = await this.db.rows<{ j: Json }>(Prisma.sql`SELECT external_monitor_cfg_for_job() AS j`);
      const stored = this.providersFrom(curRows[0]?.j ?? {});
      const rawList = Array.isArray(providers) ? providers as Json[] : [];
      const sealed = normalisedProviders.map((cfg) => {
        const rawEntry = rawList.find((e) => e?.provider === cfg.provider) ?? {};
        const previous = stored.find((e) => e.provider === cfg.provider);
        const secret = rawEntry.clear_secret === true ? ''
          : cfg.secret || previous?.secret || '';
        return {
          provider: cfg.provider, enabled: cfg.enabled, base_url: cfg.base_url,
          routing_key: cfg.routing_key, project_id: cfg.project_id,
          // Absent field_map/conflict_policy (the screen sends neither) keeps
          // the stored mapping, like the sealed secret above; an explicit
          // value replaces it. The mapping's caller is providerWebhook and
          // the conflict policy's caller is external_monitor_link_apply.
          field_map: rawEntry.field_map === undefined ? (previous?.field_map ?? {}) : cfg.field_map,
          conflict_policy: rawEntry.conflict_policy === undefined
            ? (previous?.conflict_policy ?? 'newest_wins') : cfg.conflict_policy,
          secret_enc: secret ? this.vault().encrypt(VAULT_KEY, secret) : '',
        };
      });
      // Point 4 gate: enabling a provider (or changing its shape) probes it
      // in this same save; a failed probe refuses the whole save.
      for (const cfg of normalisedProviders.filter((c) => c.enabled)) {
        const previous = stored.find((e) => e.provider === cfg.provider);
        const effective = { ...cfg, secret: cfg.secret || previous?.secret || '' };
        if (previous?.enabled && monitoringFingerprint(previous) === monitoringFingerprint(effective)) continue;
        const probe = await this.sendMonitoring(effective, 'test', 0,
          typeof patch.timeout_ms === 'number' ? patch.timeout_ms : EXTERNAL_MONITOR_DEFAULTS.timeout_ms);
        if (!probe.ok) {
          throw problems.validation([{ path: `/providers/${cfg.provider}`, code: 'connection_test_failed',
            message: `${cfg.provider} was not enabled: its connection test failed (${probe.error ?? probe.status}).` }]);
        }
      }
      patch.providers = sealed;
    }
    const rows = await this.db.rows<{ j: Json }>(Prisma.sql`
      SELECT admin_set_external_monitor_settings(${JSON.stringify(patch)}::jsonb, ${reason}::text) AS j`);
    return rows[0]?.j ?? {};
  }

  /** One provider-native request over the pinned transport, with retry. */
  private async sendMonitoring(
    cfg: MonitoringProviderConfig, action: MonitoringAction, failures: number, timeoutMs: number,
  ): Promise<{ ok: boolean; status: number | null; error: string | null; latency: number }> {
    const req = buildMonitoringRequest(cfg, action,
      { dedupe_key: 'external-monitoring', failures });
    if (!req.url.startsWith('https://')) {
      return { ok: false, status: null, error: 'url_refused', latency: 0 };
    }
    return this.postRaw(req.url, req.method, req.headers, req.body, timeoutMs);
  }

  private async postRaw(
    url: string, method: string, headers: Record<string, string>, body: string, timeoutMs: number,
  ): Promise<{ ok: boolean; status: number | null; error: string | null; latency: number; retryAfterSeconds?: number }> {
    const started = Date.now();
    try {
      const resolved = await resolveWebhookUrl(url);
      if ('error' in resolved) return { ok: false, status: null, error: 'url_refused', latency: Date.now() - started };
      const { status, headers: respHeaders } = await requestPinnedHttpsMeta(resolved.target, {
        method, headers: { 'User-Agent': 'ExternalMonitor/1', ...headers }, body, timeoutMs,
      });
      return { ok: status >= 200 && status < 300, status,
        error: status >= 200 && status < 300 ? null : 'http_status',
        latency: Date.now() - started, retryAfterSeconds: retryAfterOf(respHeaders) };
    } catch {
      return { ok: false, status: null, error: 'unreachable', latency: Date.now() - started };
    }
  }

  /**
   * Inbound provider webhook (machine auth): the caller proves the sealed
   * provider secret in x-monitoring-secret; the incident is normalised and
   * applied to the linked local ticket through the definer door.
   */
  async providerWebhook(provider: string, presentedSecret: string | undefined, body: unknown): Promise<Json> {
    const rows = await this.db.jobRows<{ j: Json }>('external_monitor',
      Prisma.sql`SELECT external_monitor_cfg_for_job() AS j`);
    const cfg = this.providersFrom(rows[0]?.j ?? {})
      .find((c) => c.provider === provider && c.enabled);
    if (!cfg || !cfg.secret || !presentedSecret) throw problems.forbidden();
    const a = Buffer.from(presentedSecret);
    const b = Buffer.from(cfg.secret);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw problems.forbidden();
    const event = parseMonitoringWebhook(cfg.provider, body, cfg.field_map ?? {});
    if (!event) {
      throw problems.validation([{ path: '/', code: 'invalid', message: 'The webhook names no incident.' }]);
    }
    const applied = await this.db.jobRows<{ j: Json }>('external_monitor', Prisma.sql`
      SELECT external_monitor_link_apply(${event.provider}::text, ${event.external_id}::text,
        ${event.state}::text, ${event.severity}::text, ${event.summary}::text,
        ${cfg.conflict_policy ?? 'newest_wins'}::text) AS j`);
    return applied[0]?.j ?? {};
  }

  /**
   * GET /settings/external-monitoring/deliveries?cursor=&limit= — delivery
   * log page by page (point 6 pagination, no fixed cap).
   */
  async deliveriesPage(cursor?: string, limitRaw?: string): Promise<Json> {
    const limit = Math.min(500, Math.max(1, Number(limitRaw) || 50));
    const before = cursor && !Number.isNaN(Date.parse(cursor)) ? new Date(cursor).toISOString() : null;
    const rows = await this.db.rows<{ j: Json }>(Prisma.sql`
      SELECT external_monitor_deliveries_page(${before}::timestamptz, ${limit}::int) AS j`);
    return rows[0]?.j ?? { items: [], next_cursor: null };
  }

  /** Full delete of one provider: config, sealed secret and links (point 5). */
  async deleteProvider(provider: string, body: unknown): Promise<Json> {
    const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Json;
    const reason = typeof b.reason === 'string' ? b.reason : '';
    if (reason.trim().length < 3) {
      throw problems.validation([{ path: '/reason', code: 'required', message: 'a reason of at least 3 characters is required.' }]);
    }
    const rows = await this.db.rows<{ j: Json }>(Prisma.sql`
      SELECT external_monitor_provider_delete(${provider}::text, ${reason}::text) AS j`);
    return rows[0]?.j ?? {};
  }

  private async post(url: string, payload: unknown, timeoutMs: number): Promise<{ ok: boolean; status: number | null; error: string | null; latency: number; retryAfterSeconds?: number }> {
    const started = Date.now();
    try {
      const resolved = await resolveWebhookUrl(url);
      if ('error' in resolved) return { ok: false, status: null, error: 'url_refused', latency: Date.now() - started };
      const { status, headers } = await requestPinnedHttpsMeta(resolved.target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'ExternalMonitor/1' },
        body: JSON.stringify(payload),
        timeoutMs,
      });
      return { ok: status >= 200 && status < 300, status, error: status >= 200 && status < 300 ? null : 'http_status', latency: Date.now() - started, retryAfterSeconds: retryAfterOf(headers) };
    } catch {
      return { ok: false, status: null, error: 'unreachable', latency: Date.now() - started };
    }
  }

  private async record(kind: string, r: { ok: boolean; status: number | null; error: string | null; latency: number }, failures: number, action: string, attempt = 1, deliveryState?: string,
    opts: { healthOk?: boolean | null; dedupeKey?: string | null } = {}): Promise<void> {
    const state = deliveryState ?? externalMonitorDeliveryState(r.ok, attempt, r.status, r.error);
    await this.db.jobRows('external_monitor', Prisma.sql`
      SELECT external_monitor_record(${kind}::text, ${r.ok}::boolean,
        ${r.status}::integer, ${r.error}::text, ${r.latency}::integer,
        ${failures}::integer, ${action}::text, ${attempt}::integer, ${state}::text,
        ${opts.healthOk ?? null}::boolean, ${opts.dedupeKey ?? null}::text) AS j`);
  }

  /**
   * Bounded retry with dead-letter (item 13): up to 3 attempts on transient
   * failure (network, 429, 5xx) with backoff; every attempt is recorded
   * (retry_pending, then delivered or dead_letter). Intermediate attempts use
   * action 'none' so state folds once, on the final attempt. A record/audit
   * failure propagates to the caller — it is never swallowed.
   */
  private async postWithRetry(kind: string, url: string, payload: unknown, timeoutMs: number,
    failures: number | ((r: { ok: boolean }, final: boolean) => number), action: string,
    opts: { healthOkForFinal?: (r: { ok: boolean }) => boolean; dedupePrefix?: string } = {}) {
    let last = { ok: false, status: null as number | null, error: 'unreachable' as string | null, latency: 0, retryAfterSeconds: undefined as number | undefined };
    for (let attempt = 1; attempt <= EXTERNAL_MONITOR_MAX_ATTEMPTS; attempt += 1) {
      last = await this.post(url, payload, timeoutMs);
      const state = externalMonitorDeliveryState(last.ok, attempt, last.status, last.error);
      const final = state !== 'retry_pending';
      const n = typeof failures === 'function' ? failures(last, final) : failures;
      await this.record(kind, last, n, final ? action : 'none', attempt, state, {
        healthOk: final && opts.healthOkForFinal ? opts.healthOkForFinal(last) : null,
        dedupeKey: opts.dedupePrefix ? `${opts.dedupePrefix}:${attempt}` : null,
      });
      if (final) return { ...last, attempts: attempt, delivery_state: state };
      await new Promise((resolve) => { setTimeout(resolve, externalMonitorRetryDelayMs(attempt, last.retryAfterSeconds)); });
    }
    return { ...last, attempts: EXTERNAL_MONITOR_MAX_ATTEMPTS, delivery_state: 'dead_letter' as const };
  }

  /** Connection test from the screen: one test message to each configured URL, recorded like a cycle. */
  async test(): Promise<Json> {
    // One test per minute per process; the DB door enforces the same window
    // across processes from the recorded test deliveries.
    if (this.testInflight || Date.now() - this.lastTestAt < 60000)
      throw new ProblemException(429, 'rate_limited', { detail: 'Wait a minute between external monitoring test sends.' });
    this.testInflight = true;
    this.lastTestAt = Date.now();
    try {
    const rows = await this.db.rows<{ j: Json }>(Prisma.sql`SELECT external_monitor_cfg_for_job() AS j`);
    const cfg = rows[0]?.j ?? {};
    const timeout = typeof cfg.timeout_ms === 'number' ? cfg.timeout_ms : EXTERNAL_MONITOR_DEFAULTS.timeout_ms;
    // Audited before anything leaves: if the audit write fails, no test is sent.
    await this.db.rows(Prisma.sql`SELECT external_monitor_test_audit() AS j`);
    const results: Json = {};
    for (const [name, enc] of [['heartbeat', cfg.heartbeat_url_enc], ['alert', cfg.alert_url_enc]] as const) {
      const url = this.unseal(enc);
      if (!url) { results[name] = { configured: false }; continue; }
      const r = await this.postWithRetry('test', url, externalMonitorPayload('test', { database: 'ok' }, 0), timeout, 0, 'none',
        { dedupePrefix: `test:${name}:${randomUUID()}` });
      results[name] = { configured: true, ok: r.ok, status_code: r.status, error_code: r.error,
        latency_ms: r.latency, attempts: r.attempts, delivery_state: r.delivery_state };
    }
    for (const cfg of this.providersFrom(cfg).filter((c) => c.enabled)) {
      const r = await this.sendMonitoring(cfg, 'test', 0, timeout);
      await this.record('test', r, 0, 'none', 1,
        r.ok ? 'delivered' : 'dead_letter',
        { dedupeKey: `test:${cfg.provider}:${randomUUID()}:1` });
      results[cfg.provider] = { configured: true, ok: r.ok, status_code: r.status,
        error_code: r.error, latency_ms: r.latency,
        config_fingerprint: monitoringFingerprint(cfg) };
    }
    return { results };
    } finally {
      this.testInflight = false;
    }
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
      if (heartbeatUrl) {
        // The heartbeat retries and dead-letters like every other delivery;
        // transport outcome (ok/status) and cycle health fold separately, so a
        // delivered ping during a health failure is never a dead letter.
        const r = await this.postWithRetry('heartbeat', heartbeatUrl,
          externalMonitorPayload('heartbeat', words, st.consecutive_failures), settings.timeout_ms,
          (res, final) => (final && res.ok && healthOk ? 0 : st.consecutive_failures + 1), 'none',
          { healthOkForFinal: (res) => res.ok && healthOk });
        delivered = r.ok;
        if (!r.ok) this.log.warn(`external monitor heartbeat delivery ${r.delivery_state} after ${r.attempts} attempts (${r.error ?? r.status})`);
      } else if (cfg.has_heartbeat_url === true) {
        // Configured but unreadable (sealed value/key): a dead letter, never a fake delivery.
        delivered = false;
        await this.record('heartbeat', { ok: false, status: null, error: 'no_target', latency: 0 },
          st.consecutive_failures + 1, 'none', EXTERNAL_MONITOR_MAX_ATTEMPTS, 'dead_letter', { healthOk: false });
        this.log.error('external monitor heartbeat dead-lettered: configured URL could not be read');
      } else {
        // Alert-only mode: no heartbeat is configured, recorded as such while
        // the health outcome still folds into the failure state.
        await this.record('heartbeat', { ok: healthOk, status: null, error: 'no_heartbeat', latency: 0 },
          healthOk ? 0 : st.consecutive_failures + 1, 'none', 1, 'not_configured', { healthOk });
      }
      const ok = delivered && healthOk;
      const decision = externalMonitorDecision(settings, st, ok, new Date());
      if (decision.action !== 'none') {
        const target = cfg.has_alert_url === true ? alertUrl : (alertUrl ?? heartbeatUrl);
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
      if (decision.action !== 'none') {
        for (const cfg of this.providersFrom(cfg).filter((c) => c.enabled)) {
          const r = await this.sendMonitoring(cfg, decision.action,
            decision.consecutive_failures, settings.timeout_ms);
          await this.record(decision.action, r, decision.consecutive_failures, 'none', 1,
            r.ok ? 'delivered' : 'dead_letter',
            { dedupeKey: `${cfg.provider}:${decision.action}:${Date.now()}:1` });
          if (!r.ok) this.log.warn(`external monitor ${cfg.provider} ${decision.action} dead-lettered (${r.error ?? r.status})`);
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
