import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { parse } from "../common/zod";
import { APP_CONFIG, AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { applyContext, jobContext } from "../logs/context";
import { JobRunsService } from "../logs/job-runs.service";
import { erpAuthHeader, erpItemsUrl, parseErpItems, type ErpItem } from "./erp-sync.providers";
import { erpRunSchema } from "./erp-sync.schema";

const TICK_MS = 60_000;
const TIMEOUT_MS = 10_000;
const USER_AGENT = "GSDN-Workspace-erp-sync/1.0 (item mirror; non-personal)";

interface ErpConfig {
  enabled: boolean;
  sync_interval_minutes: number;
  max_items_per_run: number;
}

/**
 * FT-34 (contract 0.15.7231): the ERP sync, off by default (system-values group `erp`). The connection (base URL, API token) comes from the
 * environment, never the database. One-way inbound: the job reads the item master of the configured ERP and mirrors it in erp_items
 * (migration 7231). The doors need admin.settings; the job_runs row `erp_sync` is the run record. Fixed env host, https only, no redirect,
 * a timeout; a failure leaves the old mirror in place.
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
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (this.busy) await this.busy.catch(() => undefined);
  }

  /** The `erp` system-values group as flat config, with the catalogue defaults when nothing is set. */
  private async erpConfig(): Promise<ErpConfig> {
    const r = await this.db.tx.$queryRaw<{ j: { items: { key: string; value: unknown }[] }[] }[]>`SELECT system_values_json('erp'::text) AS j`;
    const items = r[0]!.j.items;
    const val = (k: string) => items.find((i) => i.key === k)?.value;
    return {
      enabled: val("erp.enabled") === true,
      sync_interval_minutes: typeof val("erp.sync_interval_minutes") === "number" ? (val("erp.sync_interval_minutes") as number) : 60,
      max_items_per_run: typeof val("erp.max_items_per_run") === "number" ? (val("erp.max_items_per_run") as number) : 100,
    };
  }

  /** GET /integrations/erp/status */
  async getStatus() {
    await this.access.requireAdmin("admin.settings", "view");
    const cfg = await this.erpConfig();
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT erp_sync_info_json() AS j`;
    return {
      ...cfg,
      connected: Boolean(this.config.erp?.baseUrl && this.config.erp?.token),
      base_url: this.config.erp?.baseUrl ?? null,
      mirror: r[0]!.j,
    };
  }

  /** GET /integrations/erp/items */
  async listItems() {
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT erp_items_json() AS j`;
    return r[0]!.j;
  }

  /** POST /integrations/erp/run: a manual run, with a reason like every admin write. */
  async runNow(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    parse(erpRunSchema, raw);
    return this.sync();
  }

  /** The interval tick: run only when the switch is on and the configured interval has passed. */
  private async tick(): Promise<void> {
    let cfg: ErpConfig;
    try {
      cfg = await this.erpConfig();
    } catch {
      return;
    }
    if (!cfg.enabled) return;
    if (Date.now() - this.lastRunAt < cfg.sync_interval_minutes * 60_000) return;
    await this.sync();
  }

  /** One fetch of the item master. Returns the items, or null when the ERP did not answer as expected. Never throws. */
  async fetchItems(): Promise<ErpItem[] | null> {
    const e = this.config.erp;
    if (!e?.baseUrl || !e.token) return null;
    const cfg = await this.erpConfig().catch(() => null);
    const url = erpItemsUrl(e.baseUrl, cfg?.max_items_per_run ?? 100);
    if (!url) return null;
    try {
      const res = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { accept: "application/json", authorization: erpAuthHeader(e.token), "user-agent": USER_AGENT },
      });
      if (res.status !== 200) return null;
      return parseErpItems(await res.json());
    } catch {
      return null;
    }
  }

  /** The job: mirror the item master. One job_runs row (`erp_sync`) per run. Never throws. */
  sync(): Promise<{ fetched: number; stored: number }> {
    if (this.busy) return this.busy as Promise<{ fetched: number; stored: number }>;
    const p = this.drain().finally(() => {
      this.busy = null;
    });
    this.busy = p;
    return p;
  }

  private async drain(): Promise<{ fetched: number; stored: number }> {
    const out = { fetched: 0, stored: 0 };
    const run = await this.runs.start("erp_sync");
    const items = await this.fetchItems();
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
