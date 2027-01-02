import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { unifiedScheduler } from '../jobs/unified-scheduler';
import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { parse } from "../common/zod";
import type { ErpSyncPort } from "../common/erp-sync.port";
import { DbDoorService } from "../platform/db-door";
import { JobRunsService } from "../jobs/job-runs.service";
import { ExternalIntegrationsService } from "../integrations/external-integrations.service";
import { requestPinnedHttpsBody, resolveWebhookUrl, type PinnedTransportOptions } from "../common/pinned-https";
import { loadPrivateDestinationTransport } from "../common/private-destinations";
import { makeVault } from "../common/secret-vault";
import { APP_CONFIG, AppConfig } from "../config/config";
import { classifyErpPreview, ERP_PROVIDER_PRESETS, erpAllowsInbound, erpAllowsOutbound, erpAuthHeaders, erpCompanyMismatch, erpItemsUrl, erpPushPayload, erpPushUrl, erpRunAllowed, parseErpItems, type ErpDirection, type ErpItem } from "../common/erp-providers";
import { erpReasonSchema, erpRunSchema } from "./erp-sync.schema";
import { erpHealth, isNativeErpProvider } from "../common/erp-native-adapters";
import { fetchNativeErpItems, probeNativeErp, pushNativeErpItems } from "../integrations/erp-native-client";

const TICK_MS = 60_000;
const TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;

export interface ErpRunResult {
  provider: string;
  protocol: string;
  push_errors: string[];
  direction: ErpDirection;
  fetched: number;
  stored: number;
  skipped: number;
  conflicts: number;
  pushed: number;
  push_status: "skipped" | "sent" | "failed";
  /** Named failure of the run, or null. Callers (link pull/reconciliation) finish on this, never on counts. */
  error: string | null;
}

interface ErpApplyResult {
  stored: number;
  skipped: number;
  conflicts: number;
  items: ErpItem[];
}

/**
 * FT-34 (contract 0.15.12316): the ERP item-master mirror, off by default. Direct activation only:
 * a System Admin enters the base URL and secret in Settings > External integrations (kind `erp`,
 * secret sealed, never returned), tests the connection and enables it; the interval, the
 * per-run cap, the direction, the conflict policy and the push path ride in the same config and
 * are applied by every run: inbound reads the item master into erp_items (migration 12316),
 * outbound pushes the mirror state to the saved push path, two_way does both in that order, and
 * the conflict policy decides what a differing row does (external wins overwrites, local wins
 * keeps the mirror row, manual parks the difference and counts it for the admin to resolve by
 * choosing a policy and running again). Any ERP fits from the same screen: the read path and
 * method, the limit parameter, the response field mapping (items envelope path and each item
 * field name) and the auth presentation (Bearer, api-key header, Basic user:password, or none)
 * are saved config applied by the read, the push and the connection test alike, so no code
 * follows activation. No environment variable and no restart. The doors need
 * admin.settings; the job_runs row `erp_sync` is the run record. The connection is pinned to the
 * validated public addresses (resolveWebhookUrl + requestPinnedHttpsBody), https only, redirects
 * never followed; a failure leaves the old mirror in place. The run is circuit-gated through the
 * one breaker engine (99994, key erp-sync:<provider>, settings integrations.global.circuit): an
 * open circuit fails fast without touching the ERP, every outcome is recorded (audited/alerted
 * transitions), and a failed fetch or push is parked as a visible dead letter in the job_runs
 * detail — nothing is lost, because the mirror persists and the next successful run replays the
 * full state (fetch re-reads the item master, push re-sends the whole mirror).
 */
@Injectable()
export class ErpSyncService implements OnApplicationBootstrap, OnModuleDestroy, ErpSyncPort {
  private readonly log = new Logger("erp-sync");
  private lastRunAt = 0;
  private busy: Promise<ErpRunResult> | null = null;

  constructor(
    private readonly door: DbDoorService,
    private readonly access: AccessService,
    private readonly runs: JobRunsService,
    private readonly ext: ExternalIntegrationsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** INT-04: admin-approved private destination row for this ERP (kind 'erp'). */
  private privateTransport(url: string): Promise<PinnedTransportOptions | undefined> {
    return loadPrivateDestinationTransport({
      read: () => this.door.jobDoorJ<unknown>("erp_sync",
        Prisma.sql`SELECT value AS j FROM settings WHERE key = 'security.private_destinations'`),
      openSealedKey: (enc) => { try { return makeVault(this.config.fileEnc).decrypt("security.private_destination_mtls", enc); } catch { return null; } },
    }, url, "erp");
  }

  onApplicationBootstrap(): void {
    unifiedScheduler.register('erp_sync', TICK_MS, () => this.runs.gatedPass("erp_sync", () => this.tick()));
  }

  async onModuleDestroy(): Promise<void> {
    unifiedScheduler.unregister('erp_sync');
    if (this.busy) await this.busy.catch(() => undefined);
  }

  /** GET /integrations/erp/status */
  async getStatus() {
    await this.access.requireAdmin("admin.settings", "view");
    const cfg = await this.ext.erpConnection();
    const mirror = await this.door.doorJ<Record<string, unknown>>(Prisma.sql`SELECT erp_sync_info_json() AS j`);
    return {
      enabled: cfg.enabled,
      sync_interval_minutes: cfg.syncIntervalMinutes,
      max_items_per_run: cfg.maxItemsPerRun,
      direction: cfg.direction,
      conflict_policy: cfg.conflictPolicy,
      push_path: cfg.pushPath,
      read_path: cfg.readPath,
      read_method: cfg.readMethod,
      read_limit_param: cfg.readLimitParam,
      auth_type: cfg.authType,
      auth_header: cfg.authHeader,
      field_mapping: cfg.mapping,
      company_code: cfg.companyCode,
      provider: cfg.provider,
      provider_pack: ERP_PROVIDER_PRESETS[cfg.provider].pack,
      company_field: ERP_PROVIDER_PRESETS[cfg.provider].companyField,
      connected: Boolean(cfg.baseUrl && (cfg.secret || cfg.authType === "none")),
      base_url: cfg.baseUrl,
      protocol: cfg.native.protocol,
      sync_mode: cfg.native.syncMode,
      native: {
        sap_client: cfg.native.sapClient, sap_language: cfg.native.sapLanguage,
        sap_odata_version: cfg.native.sapOdataVersion, sap_service_path: cfg.native.sapServicePath,
        sap_entity_set: cfg.native.sapEntitySet, oracle_api_version: cfg.native.oracleApiVersion,
        oracle_organization_code: cfg.native.oracleOrganizationCode, oracle_resource: cfg.native.oracleResource,
      },
      health: erpHealth({
        enabled: cfg.enabled,
        configured: Boolean(cfg.baseUrl && cfg.companyCode && (cfg.secret || cfg.authType === "none")),
        lastRunOutcome: typeof mirror.last_run_outcome === "string" ? mirror.last_run_outcome : null,
        lastRunAt: typeof mirror.last_run_at === "string" ? mirror.last_run_at : null,
        lastSuccessAt: typeof mirror.last_success_at === "string" ? mirror.last_success_at : null,
        lastError: typeof mirror.last_error === "string" ? mirror.last_error : null,
        consecutiveFailures: typeof mirror.consecutive_failures === "number" ? mirror.consecutive_failures : 0,
      }),
      last_sync_at: typeof mirror.last_run_at === "string" ? mirror.last_run_at : null,
      last_success_at: typeof mirror.last_success_at === "string" ? mirror.last_success_at : null,
      last_error: typeof mirror.last_error === "string" ? mirror.last_error : null,
      mirror,
    };
  }

  /** GET /integrations/erp/items */
  async listItems() {
    await this.access.requireAdmin("admin.settings", "view");
    return this.door.doorJ<unknown>(Prisma.sql`SELECT erp_items_json() AS j`);
  }

  /**
   * POST /integrations/erp/test: one read of the configured ERP through the saved read path,
   * method, auth and field mapping, nothing stored. Available before enabling and after, in
   * every direction; the answer carries the first mapped item as the sample the admin checks
   * the mapping against (never the secret).
   */
  async testConnection() {
    await this.access.requireAdmin("admin.settings", "view");
    const cfg = await this.ext.erpConnection().catch(() => null);
    // Native adapters prove the credential through the provider protocol itself
    // (SAP OData $metadata, Oracle Fusion items page): a wrong secret answers
    // 401/403 and the test fails, even before any item read.
    const probe = cfg && isNativeErpProvider(cfg.provider)
      ? cfg.baseUrl && cfg.secret && cfg.authType !== "none"
        ? await probeNativeErp(cfg.native, cfg.baseUrl,
            erpAuthHeaders({ type: cfg.authType, header: cfg.authHeader, prefix: cfg.authPrefix }, cfg.secret),
            await this.privateTransport(cfg.baseUrl))
        : { ok: false, status: "not_configured", http_status: null,
            detail: "SAP S/4HANA OData and Oracle Fusion REST require a sealed credential; auth type none or a missing secret can never pass the native connection test.",
            protocol: cfg.native.protocol }
      : null;
    const fetched = probe && !probe.ok ? null : await this.fetchRaw(false);
    const items = fetched?.items ?? null;
    const mirror = items ? await this.door.doorJ<{ items?: { item_code: string; name: string; unit: string | null; quantity_on_hand: number | null }[] }>(Prisma.sql`SELECT erp_items_json() AS j`).catch(() => null) : null;
    const preview = items ? classifyErpPreview(items, mirror?.items ?? []) : null;
    return {
      ok: items !== null && !fetched?.companyMismatch && (probe?.ok ?? true),
      protocol: cfg?.native.protocol ?? "generic_rest",
      sync_mode: cfg?.native.syncMode ?? "full",
      probe,
      checks: [
        ...(probe ? [{ name: cfg?.provider === "sap" ? "sap_odata_metadata" : "oracle_fusion_items", ok: probe.ok, detail: probe.detail }] : []),
        { name: "item_read", ok: items !== null, detail: items !== null ? `${items.length} items read` : "The item read did not answer as expected." },
        { name: "company_match", ok: !fetched?.companyMismatch, detail: fetched?.companyMismatch ? "A foreign company row was refused." : "Company matches the configured company." },
      ],
      provider: cfg?.provider ?? "generic",
      provider_pack: cfg ? ERP_PROVIDER_PRESETS[cfg.provider].pack : "generic_rest_json",
      company_field: cfg ? ERP_PROVIDER_PRESETS[cfg.provider].companyField : "company_code",
      company_mismatch: fetched?.companyMismatch ?? false,
      source: cfg ? `${cfg.provider}:${ERP_PROVIDER_PRESETS[cfg.provider].pack}` : "generic:generic_rest_json",
      requires_confirmation_for_run: true,
      preview,
      items: items?.length ?? 0,
      sample: items?.[0] ?? null,
      direction: cfg?.direction ?? "inbound",
      conflict_policy: cfg?.conflictPolicy ?? "external_wins",
      push_path: cfg?.pushPath ?? "/sync",
      read_path: cfg?.readPath ?? "/api/v1/items",
      read_method: cfg?.readMethod ?? "GET",
      auth_type: cfg?.authType ?? "bearer",
      field_mapping: cfg?.mapping ?? null,
    };
  }

  /** POST /integrations/erp/run: a manual run, with a reason like every admin write. */
  async runNow(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    parse(erpRunSchema, raw);
    return this.sync();
  }

  /** DELETE /integrations/erp/connection: removes config and sealed secret, audited. The mirror stays. */
  async deleteConnection(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(erpReasonSchema, raw);
    return this.door.doorJ<unknown>(Prisma.sql`SELECT erp_connection_delete(${b.reason}::text) AS j`);
  }

  /** The interval tick: run only while the `erp` integration is on and the interval has passed. */
  private async tick(): Promise<void> {
    const cfg = await this.ext.erpConnection(true).catch(() => null);
    if (!cfg?.enabled) return;
    if (Date.now() - this.lastRunAt < cfg.syncIntervalMinutes * 60_000) return;
    await this.sync(true);
  }

  /** One fetch of the item master. Returns the items, or null when the ERP did not answer as expected. Never throws. */
  async fetchItems(job = false, known?: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>): Promise<ErpItem[] | null> {
    const r = await this.fetchRaw(job, known);
    return r && !r.companyMismatch ? r.items : null;
  }
  async fetchRaw(job = false, known?: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>): Promise<{ items: ErpItem[]; companyMismatch: boolean } | null> {
    const cfg = known ?? (await this.ext.erpConnection(job).catch(() => null));
    if (!cfg?.baseUrl || (cfg.authType !== "none" && !cfg.secret)) return null;
    if (isNativeErpProvider(cfg.provider)) {
      if (!cfg.secret || cfg.authType === "none") return null;
      // SAP OData / Oracle Fusion REST paged read; delta mode filters from the
      // last successful sync recorded in job_runs (erp_sync_info_json).
      let since: string | null = null;
      if (cfg.native.syncMode === "delta") {
        const info = await (job
          ? this.door.jobDoorJ<Record<string, unknown>>("erp_sync", Prisma.sql`SELECT erp_sync_info_json() AS j`)
          : this.door.doorJ<Record<string, unknown>>(Prisma.sql`SELECT erp_sync_info_json() AS j`)).catch(() => null);
        since = typeof info?.last_success_at === "string" ? info.last_success_at : null;
      }
      const items = await fetchNativeErpItems(cfg.native, cfg.baseUrl,
        erpAuthHeaders({ type: cfg.authType, header: cfg.authHeader, prefix: cfg.authPrefix }, cfg.secret),
        cfg.maxItemsPerRun, since, await this.privateTransport(cfg.baseUrl));
      return items ? { items, companyMismatch: false } : null;
    }
    const url = erpItemsUrl(cfg.baseUrl, cfg.maxItemsPerRun, cfg.readPath, cfg.readLimitParam);
    if (!url) return null;
    const transport = await this.privateTransport(url);
    const resolved = await resolveWebhookUrl(url, transport);
    if ("error" in resolved) return null;
    try {
      const res = await requestPinnedHttpsBody(resolved.target, {
        method: cfg.readMethod, ca: transport?.ca, mtls: transport?.mtls,
        timeoutMs: TIMEOUT_MS,
        maxResponseBytes: MAX_BODY_BYTES,
        headers: {
          accept: "application/json",
          ...(cfg.readMethod === "POST" ? { "content-type": "application/json" } : {}),
          ...erpAuthHeaders({ type: cfg.authType, header: cfg.authHeader, prefix: cfg.authPrefix }, cfg.secret),
          "user-agent": "workspace-erp-sync/1.0 (item mirror; non-personal)",
        },
        ...(cfg.readMethod === "POST" ? { body: JSON.stringify({ [cfg.readLimitParam]: cfg.maxItemsPerRun }) } : {}),
      });
      if (res.status !== 200) return null;
      const payload = JSON.parse(res.body.toString("utf8")) as unknown;
      return { items: parseErpItems(payload, cfg.mapping),
        companyMismatch: erpCompanyMismatch(payload, cfg.provider, cfg.companyCode, cfg.mapping) };
    } catch {
      return null;
    }
  }

  /**
   * One outbound push of the mirror state. SAP/Oracle upsert entity by entity
   * through the native adapter (never POST /sync); other providers keep the
   * saved push path. Pinned like the read. Never throws.
   */
  private async pushItems(cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>, items: ErpItem[]):
    Promise<{ ok: boolean; pushed: number; errors: string[] }> {
    if (!cfg.baseUrl || (cfg.authType !== "none" && !cfg.secret)) return { ok: false, pushed: 0, errors: ["ERP not configured"] };
    if (isNativeErpProvider(cfg.provider)) {
      if (!cfg.secret || cfg.authType === "none") return { ok: false, pushed: 0, errors: ["Native ERP adapter requires a sealed credential"] };
      const r = await pushNativeErpItems(cfg.native, cfg.baseUrl,
        erpAuthHeaders({ type: cfg.authType, header: cfg.authHeader, prefix: cfg.authPrefix }, cfg.secret), items,
        await this.privateTransport(cfg.baseUrl));
      return { ok: r.failed === 0, pushed: r.pushed, errors: r.errors };
    }
    const url = erpPushUrl(cfg.baseUrl, cfg.pushPath);
    if (!url) return { ok: false, pushed: 0, errors: ["ERP push URL refused"] };
    const transport = await this.privateTransport(url);
    const resolved = await resolveWebhookUrl(url, transport);
    if ("error" in resolved) return { ok: false, pushed: 0, errors: [`provider URL refused: ${resolved.error}`] };
    try {
      const res = await requestPinnedHttpsBody(resolved.target, {
        method: "POST", ca: transport?.ca, mtls: transport?.mtls,
        timeoutMs: TIMEOUT_MS,
        maxResponseBytes: MAX_BODY_BYTES,
        headers: { accept: "application/json", "content-type": "application/json", ...erpAuthHeaders({ type: cfg.authType, header: cfg.authHeader, prefix: cfg.authPrefix }, cfg.secret), "user-agent": "workspace-erp-sync/1.0 (item mirror; non-personal)" },
        body: JSON.stringify(erpPushPayload(items, cfg.companyCode, cfg.mapping)),
      });
      const ok = res.status >= 200 && res.status < 300;
      return { ok, pushed: ok ? items.length : 0, errors: ok ? [] : [`provider answered ${res.status}`] };
    } catch {
      return { ok: false, pushed: 0, errors: ["provider request failed"] };
    }
  }

  /** Circuit settings: integrations.global.circuit, the same settings outbound destinations use (99994). */
  private async circuitCfg(): Promise<Record<string, unknown>> {
    try {
      const j = await this.door.jobDoorJ<Record<string, unknown> | null>(
        "erp_sync",
        Prisma.sql`SELECT coalesce(value -> 'circuit', '{}'::jsonb) AS j FROM settings WHERE key = 'integrations.global'`,
      );
      return j ?? {};
    } catch {
      return {};
    }
  }

  /** Fail fast while the ERP circuit is open; a database error never blocks the sync (fail open, like outbound). */
  private async circuitGate(key: string, cfg: Record<string, unknown>): Promise<{ allowed: boolean; retryAfter: number }> {
    try {
      const j = await this.door.jobDoorJ<{ allowed?: boolean; retry_after_seconds?: number }>(
        "erp_sync",
        Prisma.sql`SELECT integration_circuit_allow(${key}::text, ${JSON.stringify(cfg)}::jsonb) AS j`,
      );
      return { allowed: j.allowed === true, retryAfter: Number(j.retry_after_seconds ?? 60) };
    } catch {
      return { allowed: true, retryAfter: 0 };
    }
  }

  private async circuitRecord(key: string, cfg: Record<string, unknown>, ok: boolean, error: string | null): Promise<void> {
    await this.door
      .jobDoorJ("erp_sync", Prisma.sql`SELECT integration_circuit_record(${key}::text, ${JSON.stringify(cfg)}::jsonb, ${ok}::boolean, ${error}::text) AS j`)
      .catch((e) => this.log.warn(`circuit record failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`));
  }

  /** The job: apply the saved direction and conflict policy. One job_runs row (`erp_sync`) per run. Never throws. */
  sync(job = false, pullOnly = false): Promise<ErpRunResult> {
    if (this.busy) return this.busy;
    const p = this.drain(job, pullOnly).finally(() => {
      this.busy = null;
    });
    this.busy = p;
    return p;
  }

  private async drain(job: boolean, pullOnly = false): Promise<ErpRunResult> {
    const cfg = await this.ext.erpConnection(job).catch(() => null);
    const out: ErpRunResult = {
      provider: cfg?.provider ?? "generic",
      protocol: cfg?.native.protocol ?? "generic_rest",
      push_errors: [],
      direction: cfg?.direction ?? "inbound",
      fetched: 0, stored: 0, skipped: 0, conflicts: 0, pushed: 0, push_status: "skipped", error: null,
    };
    const run = await this.runs.start("erp_sync");
    if (!cfg || !erpRunAllowed(cfg.enabled, cfg.baseUrl, cfg.secret, cfg.authType)
      || (isNativeErpProvider(cfg.provider) && (!cfg.secret || cfg.authType === "none"))) {
      out.error = cfg && !cfg.enabled ? "erp_integration_off" : "erp_not_configured_or_unreachable";
      await this.runs.finish(run, "failed", 0, cfg && !cfg.enabled ? "ERP integration is off" : "ERP not configured or not reachable", { ...out });
      return out;
    }
    const circuitKey = `erp-sync:${cfg.provider}`;
    const circuitCfg = await this.circuitCfg();
    const gate = await this.circuitGate(circuitKey, circuitCfg);
    if (!gate.allowed) {
      // Open circuit: fail fast, touch nothing, and do not retry on the next minute tick.
      this.lastRunAt = Date.now();
      out.error = "erp_circuit_open";
      await this.runs.finish(run, "failed", 0, `ERP circuit open; retry after ${gate.retryAfter}s`, {
        ...out,
        circuit: "open",
        retry_after_seconds: gate.retryAfter,
        dead_letter: { kind: "erp_sync_deferred", replay: "next successful sync replays the full mirror state" },
      });
      return out;
    }
    let snapshot!: ErpItem[];
    try {
      if (pullOnly || erpAllowsInbound(cfg.direction)) {
        const items = await this.fetchItems(job, cfg);
        if (!items) {
          out.error = "erp_fetch_failed";
          await this.circuitRecord(circuitKey, circuitCfg, false, "ERP fetch failed");
          this.lastRunAt = Date.now();
          await this.runs.finish(run, "failed", 0, "ERP not configured or not reachable", {
            ...out,
            dead_letter: { kind: "erp_sync_fetch", replay: "mirror unchanged; next successful sync re-reads the item master" },
          });
          return out;
        }
        out.fetched = items.length;
        const applied = await this.door.jobDoorJ<ErpApplyResult>(
          "erp_sync",
          Prisma.sql`SELECT erp_mirror_apply(${JSON.stringify(items)}::jsonb, ${cfg.conflictPolicy}::text, ${cfg.maxItemsPerRun}::int) AS j`,
        );
        out.stored = applied.stored;
        out.skipped = applied.skipped;
        out.conflicts = applied.conflicts;
        snapshot = applied.items;
      } else {
        // Outbound only: no fetch; the snapshot is the current mirror, read through the same job door.
        const applied = await this.door.jobDoorJ<ErpApplyResult>(
          "erp_sync",
          Prisma.sql`SELECT erp_mirror_apply('[]'::jsonb, ${cfg.conflictPolicy}::text, ${cfg.maxItemsPerRun}::int) AS j`,
        );
        snapshot = applied.items;
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message.split("\n")[0]! : "unknown";
      out.error = "erp_apply_failed";
      await this.circuitRecord(circuitKey, circuitCfg, false, msg);
      this.lastRunAt = Date.now();
      await this.runs.finish(run, "failed", 0, msg, {
        ...out,
        dead_letter: { kind: "erp_sync_apply", replay: "next successful sync replays the full mirror state" },
      });
      return out;
    }
    if (!pullOnly && erpAllowsOutbound(cfg.direction)) {
      const sent = await this.pushItems(cfg, snapshot);
      out.push_status = sent.ok ? "sent" : "failed";
      out.pushed = sent.pushed;
      out.push_errors = sent.errors;
      if (!sent.ok) {
        out.error = "erp_push_failed";
        await this.circuitRecord(circuitKey, circuitCfg, false, "ERP push failed");
        this.lastRunAt = Date.now();
        await this.runs.finish(run, "failed", out.stored, "ERP push failed", {
          ...out,
          dead_letter: {
            kind: "erp_sync_push",
            items: snapshot.length,
            replay: "mirror persists; next successful sync re-pushes the full mirror",
          },
        });
        return out;
      }
    }
    await this.circuitRecord(circuitKey, circuitCfg, true, null);
    this.lastRunAt = Date.now();
    await this.runs.finish(run, "ok", out.stored + out.pushed, null, { ...out });
    return out;
  }
}
