import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { parse } from "../common/zod";
import { DbDoorService } from "../platform/db-door";
import { JobRunsService } from "../jobs/job-runs.service";
import { ExternalIntegrationsService } from "../integrations/external-integrations.service";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/outbound.service";
import { erpAllowsInbound, erpAllowsOutbound, erpAuthHeader, erpItemsUrl, erpPushPayload, erpPushUrl, erpRunAllowed, parseErpItems, type ErpDirection, type ErpItem } from "./erp-sync.providers";
import { erpRunSchema } from "./erp-sync.schema";

const TICK_MS = 60_000;
const TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;

export interface ErpRunResult {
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
 * choosing a policy and running again). No environment variable and no restart. The doors need
 * admin.settings; the job_runs row `erp_sync` is the run record. The connection is pinned to the
 * validated public addresses (resolveWebhookUrl + requestPinnedHttpsBody), https only, redirects
 * never followed; a failure leaves the old mirror in place.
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
      company_code: cfg.companyCode,
      connected: Boolean(cfg.baseUrl && cfg.secret),
      base_url: cfg.baseUrl,
      mirror,
    };
  }

  /** GET /integrations/erp/items */
  async listItems() {
    await this.access.requireAdmin("admin.settings", "view");
    return this.door.doorJ<unknown>(Prisma.sql`SELECT erp_items_json() AS j`);
  }

  /** POST /integrations/erp/test: one read of the configured ERP, nothing stored. */
  async testConnection() {
    await this.access.requireAdmin("admin.settings", "view");
    const cfg = await this.ext.erpConnection().catch(() => null);
    // A read probe in every direction: it proves the base URL and secret and stores/pushes nothing.
    const items = await this.fetchItems(false);
    return {
      ok: items !== null,
      items: items?.length ?? 0,
      direction: cfg?.direction ?? "inbound",
      conflict_policy: cfg?.conflictPolicy ?? "external_wins",
      push_path: cfg?.pushPath ?? "/sync",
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
    const b = parse(erpRunSchema, raw);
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
    const cfg = known ?? (await this.ext.erpConnection(job).catch(() => null));
    if (!cfg?.baseUrl || !cfg.secret) return null;
    const url = erpItemsUrl(cfg.baseUrl, cfg.maxItemsPerRun);
    if (!url) return null;
    const resolved = await resolveWebhookUrl(url);
    if ("error" in resolved) return null;
    try {
      const res = await requestPinnedHttpsBody(resolved.target, {
        method: "GET",
        timeoutMs: TIMEOUT_MS,
        maxResponseBytes: MAX_BODY_BYTES,
        headers: { accept: "application/json", authorization: erpAuthHeader(cfg.secret), "user-agent": "sham-erp-sync/1.0 (item mirror; non-personal)" },
      });
      if (res.status !== 200) return null;
      return parseErpItems(JSON.parse(res.body.toString("utf8")) as unknown);
    } catch {
      return null;
    }
  }

  /** One outbound push of the mirror state to the saved push path, pinned like the read. Never throws. */
  private async pushItems(cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>, items: ErpItem[]): Promise<boolean> {
    if (!cfg.baseUrl || !cfg.secret) return false;
    const url = erpPushUrl(cfg.baseUrl, cfg.pushPath);
    if (!url) return false;
    const resolved = await resolveWebhookUrl(url);
    if ("error" in resolved) return false;
    try {
      const res = await requestPinnedHttpsBody(resolved.target, {
        method: "POST",
        timeoutMs: TIMEOUT_MS,
        maxResponseBytes: MAX_BODY_BYTES,
        headers: { accept: "application/json", "content-type": "application/json", authorization: erpAuthHeader(cfg.secret), "user-agent": "sham-erp-sync/1.0 (item mirror; non-personal)" },
        body: JSON.stringify(erpPushPayload(items, cfg.companyCode)),
      });
      return res.status >= 200 && res.status < 300;
    } catch {
      return false;
    }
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
      direction: cfg?.direction ?? "inbound",
      fetched: 0, stored: 0, skipped: 0, conflicts: 0, pushed: 0, push_status: "skipped",
    };
    const run = await this.runs.start("erp_sync");
    if (!cfg || !erpRunAllowed(cfg.enabled, cfg.baseUrl, cfg.secret)) {
      await this.runs.finish(run, "failed", 0, cfg && !cfg.enabled ? "ERP integration is off" : "ERP not configured or not reachable", { ...out });
      return out;
    }
    let snapshot: ErpItem[] = [];
    try {
      if (erpAllowsInbound(cfg.direction)) {
        const items = await this.fetchItems(job, cfg);
        if (!items) {
          await this.runs.finish(run, "failed", 0, "ERP not configured or not reachable", { ...out });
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
      await this.runs.finish(run, "failed", 0, e instanceof Error ? e.message.split("\n")[0]! : "unknown", { ...out });
      return out;
    }
    if (erpAllowsOutbound(cfg.direction)) {
      const sent = await this.pushItems(cfg, snapshot);
      out.push_status = sent ? "sent" : "failed";
      out.pushed = sent ? snapshot.length : 0;
      if (!sent) {
        await this.runs.finish(run, "failed", out.stored, "ERP push failed", { ...out });
        return out;
      }
    }
    this.lastRunAt = Date.now();
    await this.runs.finish(run, "ok", out.stored + out.pushed, null, { ...out });
    return out;
  }
}
