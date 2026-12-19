import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { applyContext, jobContext } from "../common/context";
import { JobRunsService } from "../logs/job-runs.service";
import { gated } from "../jobs/job-gate";
import { ExternalIntegrationsService } from "../integrations/external-integrations.service";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/outbound.service";
import { erpAuthHeader, erpItemsUrl, parseErpItems, type ErpItem } from "./erp-sync.providers";
import { erpRunSchema } from "./erp-sync.schema";

const TICK_MS = 60_000;
const TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;

/**
 * FT-34 (contract 0.15.12312): the ERP item-master mirror, off by default. Direct activation only:
 * a System Admin enters the base URL and secret in Settings > External integrations (kind `erp`,
 * secret sealed, never returned), tests the connection and enables it; the interval and the
 * per-run cap ride in the same config. No environment variable and no restart. One-way inbound:
 * the job reads the item master and mirrors it in erp_items (migration 12312). The doors need
 * admin.settings; the job_runs row `erp_sync` is the run record. The connection is pinned to the
 * validated public addresses (resolveWebhookUrl + requestPinnedHttpsBody), https only, redirects
 * never followed; a failure leaves the old mirror in place.
 */
@Injectable()
export class ErpSyncService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("erp-sync");
  private timer: NodeJS.Timeout | undefined;
  private lastRunAt = 0;
  private busy: Promise<unknown> | null = null;

  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly runs: JobRunsService,
    private readonly ext: ExternalIntegrationsService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void gated(this.db, "erp_sync", () => this.tick()), TICK_MS);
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
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT erp_sync_info_json() AS j`;
    return {
      enabled: cfg.enabled,
      sync_interval_minutes: cfg.syncIntervalMinutes,
      max_items_per_run: cfg.maxItemsPerRun,
      connected: Boolean(cfg.baseUrl && cfg.secret),
      base_url: cfg.baseUrl,
      mirror: r[0]!.j,
    };
  }

  /** GET /integrations/erp/items */
  async listItems() {
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT erp_items_json() AS j`;
    return r[0]!.j;
  }

  /** POST /integrations/erp/test: one read of the configured ERP, nothing stored. */
  async testConnection() {
    await this.access.requireAdmin("admin.settings", "view");
    const items = await this.fetchItems(false);
    return { ok: items !== null, items: items?.length ?? 0 };
  }

  /** POST /integrations/erp/run: a manual run, with a reason like every admin write. */
  async runNow(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    parse(erpRunSchema, raw);
    return this.sync();
  }

  /** The interval tick: run only while the `erp` integration is on and the interval has passed. */
  private async tick(): Promise<void> {
    const cfg = await this.ext.erpConnection(true).catch(() => null);
    if (!cfg?.enabled) return;
    if (Date.now() - this.lastRunAt < cfg.syncIntervalMinutes * 60_000) return;
    await this.sync(true);
  }

  /** One fetch of the item master. Returns the items, or null when the ERP did not answer as expected. Never throws. */
  async fetchItems(job = false): Promise<ErpItem[] | null> {
    const cfg = await this.ext.erpConnection(job).catch(() => null);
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

  /** The job: mirror the item master. One job_runs row (`erp_sync`) per run. Never throws. */
  sync(job = false): Promise<{ fetched: number; stored: number }> {
    if (this.busy) return this.busy as Promise<{ fetched: number; stored: number }>;
    const p = this.drain(job).finally(() => {
      this.busy = null;
    });
    this.busy = p;
    return p;
  }

  private async drain(job: boolean): Promise<{ fetched: number; stored: number }> {
    const out = { fetched: 0, stored: 0 };
    const run = await this.runs.start("erp_sync");
    const items = await this.fetchItems(job);
    if (!items) {
      await this.runs.finish(run, "failed", 0, "ERP not configured or not reachable", null);
      return out;
    }
    out.fetched = items.length;
    try {
      out.stored = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("erp_sync"));
        const r = await tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT erp_mirror_upsert(${JSON.stringify(items)}::jsonb) AS n`);
        return r[0]!.n;
      });
    } catch (e) {
      await this.runs.finish(run, "failed", 0, e instanceof Error ? e.message.split("\n")[0]! : "unknown", null);
      return out;
    }
    this.lastRunAt = Date.now();
    await this.runs.finish(run, "ok", out.stored, null, { fetched: out.fetched, stored: out.stored });
    return out;
  }
}
