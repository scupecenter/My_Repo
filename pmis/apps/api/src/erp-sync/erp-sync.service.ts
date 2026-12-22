import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { parse } from "../common/zod";
import { DbDoorService } from "../platform/db-door";
import { JobRunsService } from "../jobs/job-runs.service";
import { ExternalIntegrationsService } from "../integrations/external-integrations.service";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/outbound.service";
import { classifyErpPreview, ERP_PROVIDER_PRESETS, erpAllowsInbound, erpAllowsOutbound, erpAuthHeaders, erpCompanyMismatch, erpItemsUrl, erpPushPayload, erpPushUrl, erpRunAllowed, parseErpItems, type ErpDirection, type ErpItem } from "../common/erp-providers";
import { erpReasonSchema, erpRunSchema } from "./erp-sync.schema";

const TICK_MS = 60_000;
const TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;

export interface ErpRunResult {
  provider: string;
  direction: ErpDirection;
  fetched: number;
  stored: number;
  skipped: number;
  conflicts: number;
  pushed: number;
  push_status: "skipped" | "sent" | "failed";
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
export class ErpSyncService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("erp-sync");
  private timer: NodeJS.Timeout | undefined;
  private lastRunAt = 0;
  private busy: Promise<ErpRunResult> | null = null;

  constructor(
    private readonly door: DbDoorService,
    private readonly access: AccessService,
    private readonly runs: JobRunsService,
    private readonly ext: ExternalIntegrationsService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.runs.gatedPass("erp_sync", () => this.tick()), TICK_MS);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (this.busy) await this.busy.catch(() => undefined);
  }

  /** GET /integrations/erp/status */
  async getStatus() {
    await this.access.requireAdmin("admin.settings", "view");
    const cfg = await this.ext.erpConnection();
    const mirror = await this.door.doorJ<unknown>(Prisma.sql`SELECT erp_sync_info_json() AS j`);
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
    const fetched = await this.fetchRaw(false);
    const items = fetched?.items ?? null;
    const mirror = items ? await this.door.doorJ<{ items?: { item_code: string; name: string; unit: string | null; quantity_on_hand: number | null }[] }>(Prisma.sql`SELECT erp_items_json() AS j`).catch(() => null) : null;
    const preview = items ? classifyErpPreview(items, mirror?.items ?? []) : null;
    return {
      ok: items !== null && !fetched?.companyMismatch,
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
    const url = erpItemsUrl(cfg.baseUrl, cfg.maxItemsPerRun, cfg.readPath, cfg.readLimitParam);
    if (!url) return null;
    const resolved = await resolveWebhookUrl(url);
    if ("error" in resolved) return null;
    try {
      const res = await requestPinnedHttpsBody(resolved.target, {
        method: cfg.readMethod,
        timeoutMs: TIMEOUT_MS,
        maxResponseBytes: MAX_BODY_BYTES,
        headers: {
          accept: "application/json",
          ...(cfg.readMethod === "POST" ? { "content-type": "application/json" } : {}),
          ...erpAuthHeaders({ type: cfg.authType, header: cfg.authHeader, prefix: cfg.authPrefix }, cfg.secret),
          "user-agent": "sham-erp-sync/1.0 (item mirror; non-personal)",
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

  /** One outbound push of the mirror state to the saved push path, pinned like the read. Never throws. */
  private async pushItems(cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>, items: ErpItem[]): Promise<boolean> {
    if (!cfg.baseUrl || (cfg.authType !== "none" && !cfg.secret)) return false;
    const url = erpPushUrl(cfg.baseUrl, cfg.pushPath);
    if (!url) return false;
    const resolved = await resolveWebhookUrl(url);
    if ("error" in resolved) return false;
    try {
      const res = await requestPinnedHttpsBody(resolved.target, {
        method: "POST",
        timeoutMs: TIMEOUT_MS,
        maxResponseBytes: MAX_BODY_BYTES,
        headers: { accept: "application/json", "content-type": "application/json", ...erpAuthHeaders({ type: cfg.authType, header: cfg.authHeader, prefix: cfg.authPrefix }, cfg.secret), "user-agent": "sham-erp-sync/1.0 (item mirror; non-personal)" },
        body: JSON.stringify(erpPushPayload(items, cfg.companyCode, cfg.mapping)),
      });
      return res.status >= 200 && res.status < 300;
    } catch {
      return false;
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
  sync(job = false): Promise<ErpRunResult> {
    if (this.busy) return this.busy;
    const p = this.drain(job).finally(() => {
      this.busy = null;
    });
    this.busy = p;
    return p;
  }

  private async drain(job: boolean): Promise<ErpRunResult> {
    const cfg = await this.ext.erpConnection(job).catch(() => null);
    const out: ErpRunResult = {
      provider: cfg?.provider ?? "generic",
      direction: cfg?.direction ?? "inbound",
      fetched: 0, stored: 0, skipped: 0, conflicts: 0, pushed: 0, push_status: "skipped",
    };
    const run = await this.runs.start("erp_sync");
    if (!cfg || !erpRunAllowed(cfg.enabled, cfg.baseUrl, cfg.secret, cfg.authType)) {
      await this.runs.finish(run, "failed", 0, cfg && !cfg.enabled ? "ERP integration is off" : "ERP not configured or not reachable", { ...out });
      return out;
    }
    const circuitKey = `erp-sync:${cfg.provider}`;
    const circuitCfg = await this.circuitCfg();
    const gate = await this.circuitGate(circuitKey, circuitCfg);
    if (!gate.allowed) {
      // Open circuit: fail fast, touch nothing, and do not retry on the next minute tick.
      this.lastRunAt = Date.now();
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
      if (erpAllowsInbound(cfg.direction)) {
        const items = await this.fetchItems(job, cfg);
        if (!items) {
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
      await this.circuitRecord(circuitKey, circuitCfg, false, msg);
      this.lastRunAt = Date.now();
      await this.runs.finish(run, "failed", 0, msg, {
        ...out,
        dead_letter: { kind: "erp_sync_apply", replay: "next successful sync replays the full mirror state" },
      });
      return out;
    }
    if (erpAllowsOutbound(cfg.direction)) {
      const sent = await this.pushItems(cfg, snapshot);
      out.push_status = sent ? "sent" : "failed";
      out.pushed = sent ? snapshot.length : 0;
      if (!sent) {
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
