import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { parse } from "../common/zod";
import { APP_CONFIG, AppConfig } from "../config/config";
import { DbCallService } from "../db/db-call.service";
import { JobRunsService } from "../jobs/job-runs.service";
import { jiraAuthHeader, jiraSearchUrl, parseJiraSearch, type JiraIssue } from "./jira-sync.providers";
import { jiraRunSchema } from "./jira-sync.schema";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../common/pinned-https";
import { privateDestinationTransport } from "../common/private-destinations";
import { makeVault } from "../common/secret-vault";

const TICK_MS = 60_000;
const TIMEOUT_MS = 10_000;
const USER_AGENT = "workspace-jira-sync/1.0 (issue mirror; non-personal)";

interface JiraConfig {
  enabled: boolean;
  sync_interval_minutes: number;
  max_items_per_run: number;
}

/**
 * FT-42 (contract 0.15.7230): the Jira sync, off by default (system-values group `jira`). The connection (base URL, user, API token, project key)
 * comes from the environment, never the database. One-way inbound: the job reads the issues of the configured project and mirrors them in
 * jira_issues (migration 7230). The doors need admin.settings; the job_runs row `jira_sync` is the run record. Fixed env host, https only,
 * no redirect, a timeout; a failure leaves the old mirror in place.
 */
@Injectable()
export class JiraSyncService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("jira-sync");
  private timer: NodeJS.Timeout | undefined;
  private lastRunAt = 0;
  private busy: Promise<unknown> | null = null;

  constructor(
    private readonly db: DbCallService,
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

  /** The `jira` system-values group as flat config, with the catalogue defaults when nothing is set. */
  private async jiraConfig(): Promise<JiraConfig> {
    const r = await this.db.rows<{ j: { items: { key: string; value: unknown }[] } }>(Prisma.sql`SELECT system_values_json(${'jira'}::text) AS j`);
    const items = r[0]!.j.items;
    const val = (k: string) => items.find((i) => i.key === k)?.value;
    return {
      enabled: val("jira.enabled") === true,
      sync_interval_minutes: typeof val("jira.sync_interval_minutes") === "number" ? (val("jira.sync_interval_minutes") as number) : 60,
      max_items_per_run: typeof val("jira.max_items_per_run") === "number" ? (val("jira.max_items_per_run") as number) : 50,
    };
  }

  /** GET /integrations/jira/status */
  async getStatus() {
    await this.access.requireAdmin("admin.settings", "view");
    const cfg = await this.jiraConfig();
    const r = await this.db.rows<{ j: unknown }>(Prisma.sql`SELECT jira_sync_info_json() AS j`);
    return {
      ...cfg,
      connected: Boolean(this.config.jira?.baseUrl && this.config.jira?.email && this.config.jira?.token && this.config.jira?.projectKey),
      base_url: this.config.jira?.baseUrl ?? null,
      project_key: this.config.jira?.projectKey ?? null,
      mirror: r[0]!.j,
    };
  }

  /** GET /integrations/jira/issues */
  async listIssues() {
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.rows<{ j: unknown }>(Prisma.sql`SELECT jira_issues_json() AS j`);
    return r[0]!.j;
  }

  /** POST /integrations/jira/run: a manual run, with a reason like every admin write. */
  async runNow(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    parse(jiraRunSchema, raw);
    return this.sync();
  }

  /** The interval tick: run only when the switch is on and the configured interval has passed. */
  private async tick(): Promise<void> {
    let cfg: JiraConfig;
    try {
      cfg = await this.jiraConfig();
    } catch {
      return;
    }
    if (!cfg.enabled) return;
    if (Date.now() - this.lastRunAt < cfg.sync_interval_minutes * 60_000) return;
    await this.sync();
  }

  /** One fetch of the configured project. Returns the issues, or null when Jira did not answer as expected. Never throws. */
  async fetchIssues(): Promise<JiraIssue[] | null> {
    const j = this.config.jira;
    if (!j?.baseUrl || !j.email || !j.token || !j.projectKey) return null;
    const cfg = await this.jiraConfig().catch(() => null);
    const url = jiraSearchUrl(j.baseUrl, j.projectKey, cfg?.max_items_per_run ?? 50);
    if (!url) return null;
    try {
      // INT-04: pinned transport (no bare fetch); an on-premise Jira opens
      // only through an admin-approved security.private_destinations row
      // (kind 'jira', optional CA/mTLS), metadata/link-local always refused.
      const pd = await this.db.rows<{ value: unknown }>(
        Prisma.sql`SELECT value FROM settings WHERE key = 'security.private_destinations'`)
        .catch(() => [] as { value: unknown }[]);
      const transport = privateDestinationTransport(pd[0]?.value, url, "jira", new Date(),
        (enc) => { try { return makeVault(this.config.fileEnc).decrypt("security.private_destination_mtls", enc); } catch { return null; } });
      const resolved = await resolveWebhookUrl(url, transport);
      if ("error" in resolved) return null;
      const res = await requestPinnedHttpsBody(resolved.target, {
        method: "GET", timeoutMs: TIMEOUT_MS, maxResponseBytes: 4_000_000,
        ca: transport?.ca, mtls: transport?.mtls,
        headers: { accept: "application/json", authorization: jiraAuthHeader(j.email, j.token), "user-agent": USER_AGENT },
      });
      if (res.status !== 200) return null;
      return parseJiraSearch(JSON.parse(res.body.toString("utf8")) as unknown, j.projectKey);
    } catch {
      return null;
    }
  }

  /** The job: mirror the project. One job_runs row (`jira_sync`) per run. Never throws. */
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
    const run = await this.runs.start("jira_sync");
    const issues = await this.fetchIssues();
    if (!issues) {
      await this.runs.finish(run, "failed", 0, "Jira not configured or not reachable", null);
      return out;
    }
    out.fetched = issues.length;
    try {
      out.stored = await this.db.jobCall<number>("jira_sync",
        Prisma.sql`SELECT jira_mirror_upsert(${JSON.stringify(issues)}::jsonb) AS n`);
    } catch (e) {
      await this.runs.finish(run, "failed", 0, e instanceof Error ? e.message.split("\n")[0]! : "unknown", null);
      return out;
    }
    this.lastRunAt = Date.now();
    await this.runs.finish(run, "ok", out.stored, null, { fetched: out.fetched, stored: out.stored });
    return out;
  }
}
