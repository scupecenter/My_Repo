import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { parse } from "../common/zod";
import { DbDoorService } from "../platform/db-door";
import { JobRunsService } from "../jobs/job-runs.service";
import { ExternalIntegrationsService } from "../integrations/external-integrations.service";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/outbound.service";
import { classifyErpPreview, ERP_MAX_ATTEMPTS, ERP_PROVIDER_PRESETS, erpAllowsInbound, erpAllowsOutbound, erpAuthHeaders, erpCompanyMismatch, erpIdempotencyKey, erpItemsUrl, erpPushPayload, erpPushUrl, erpRetryDelayMs, erpRunAllowed, parseErpItems, type ErpDirection, type ErpItem } from "./erp-sync.providers";
import { erpReasonSchema, erpRunSchema } from "./erp-sync.schema";
import { classifyErpEntityPreview, erpEntityCompanyMismatch, erpEntityUrl, parseErpEdi, serializeErpEdi,
  type ErpEntityConfig, type ErpEntityRecord } from "./erp-sync.entities";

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
  entities: { entity: string; format: string; fetched: number; stored: number; skipped: number;
    conflicts: number; pushed: number; push_status: "skipped" | "sent" | "failed" }[];
}

interface ErpEntityApplyResult {
  entity: string; stored: number; skipped: number; conflicts: number; records: ErpEntityRecord[];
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

  /** Bounded retry with backoff for one ERP call; null/false is the transient-failure signal. */
  private async withRetry<T>(fn: () => Promise<T | null>): Promise<T | null> {
    for (let attempt = 1; attempt <= ERP_MAX_ATTEMPTS; attempt += 1) {
      const r = await fn();
      if (r !== null) return r;
      if (attempt < ERP_MAX_ATTEMPTS) await new Promise((res) => setTimeout(res, erpRetryDelayMs(attempt)));
    }
    return null;
  }

  /** Delivery/dead-letter log row (sync_events) for one outbound push; payload carries counts only, never the secret. */
  private async recordDelivery(key: string, entity: string, ok: boolean, count: number): Promise<void> {
    await this.door.jobDoorJ<unknown>("erp_sync",
      Prisma.sql`SELECT erp_delivery_record(${key}::text, ${entity}::text, ${ok ? "sent" : "failed"}::text, ${JSON.stringify({ entity, count })}::jsonb) AS j`,
    ).catch(() => null);
  }

  /** GET /integrations/erp/status */
  async getStatus() {
    await this.access.requireAdmin("admin.settings", "view");
    const cfg = await this.ext.erpConnection();
    const mirror = await this.door.doorJ<unknown>(Prisma.sql`SELECT erp_sync_info_json() AS j`);
    const entity_mirror = await this.door.doorJ<unknown>(Prisma.sql`SELECT erp_entities_info_json() AS j`).catch(() => ({ entities: [] }));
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
      entities: cfg.entityConfigs,
      test_gate: cfg.testGate,
      entity_mirror,
      mirror,
    };
  }

  /** GET /integrations/erp/items */
  async listItems() {
    await this.access.requireAdmin("admin.settings", "view");
    return this.door.doorJ<unknown>(Prisma.sql`SELECT erp_items_json() AS j`);
  }

  /** GET /integrations/erp/entities: the complete catalogue with effective mapping per entity. */
  async listEntities() {
    await this.access.requireAdmin("admin.settings", "view");
    const cfg = await this.ext.erpConnection();
    const entity_mirror = await this.door.doorJ<unknown>(Prisma.sql`SELECT erp_entities_info_json() AS j`).catch(() => ({ entities: [] }));
    return { provider: cfg.provider, entities: cfg.entityConfigs, entity_mirror };
  }

  /** GET /integrations/erp/records?entity=: mirrored records of one entity (or all). */
  async listRecords(entity?: string) {
    await this.access.requireAdmin("admin.settings", "view");
    return this.door.doorJ<unknown>(
      Prisma.sql`SELECT erp_entity_records_json(${entity ?? null}::text, 500::int) AS j`);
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
    const entityTests = cfg ? await Promise.all(cfg.entityConfigs.filter((c) => c.enabled).map(async (c) => {
      const records = await this.fetchEntity(cfg, c);
      const existing = records ? await this.door.doorJ<{ records?: ErpEntityRecord[] }>(
        Prisma.sql`SELECT erp_entity_records_json(${c.entity}::text, 5000::int) AS j`).catch(() => null) : null;
      return { entity: c.entity, format: c.format, ok: records !== null && !erpEntityCompanyMismatch(records ?? [], cfg.companyCode),
        company_mismatch: records ? erpEntityCompanyMismatch(records, cfg.companyCode) : false,
        records: records?.length ?? 0, sample: records?.[0] ?? null,
        preview: records ? classifyErpEntityPreview(records, existing?.records ?? []) : null,
        field_map: c.field_map, custom_fields: c.custom_fields };
    })) : [];
    const testOk = items !== null && !fetched?.companyMismatch && entityTests.every((e) => e.ok);
    // Record the result against the current configuration fingerprint: a later edit or
    // secret change invalidates it at the save/activation/run doors (erpTestGate).
    if (cfg) {
      await this.door.doorJ<unknown>(Prisma.sql`SELECT erp_test_record(${cfg.testGate.fingerprint}::text, ${testOk}::boolean) AS j`).catch(() => null);
    }
    return {
      ok: testOk,
      test_gate: cfg ? { ...cfg.testGate, ok: testOk, tested_at: new Date().toISOString() } : null,
      entities: entityTests,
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
    // Full pagination inside the per-run cap: provider-native offset parameter
    // ($skip/offset/startposition/page), page size 100, until a short page or the cap.
    const pageSize = Math.min(100, cfg.maxItemsPerRun);
    const offsetParam = ERP_PROVIDER_PRESETS[cfg.provider].offsetParam;
    const all: ErpItem[] = [];
    let companyMismatch = false;
    for (let offset = 0; offset < cfg.maxItemsPerRun; offset += pageSize) {
      const size = Math.min(pageSize, cfg.maxItemsPerRun - offset);
      const url = erpItemsUrl(cfg.baseUrl, size, cfg.readPath, cfg.readLimitParam, offsetParam, offset);
      if (!url) return null;
      const resolved = await resolveWebhookUrl(url);
      if ("error" in resolved) return null;
      const page = await this.withRetry(async () => {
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
            ...(cfg.readMethod === "POST" ? { body: JSON.stringify({ [cfg.readLimitParam]: size, [offsetParam]: offset }) } : {}),
          });
          if (res.status !== 200) return null;
          const payload = JSON.parse(res.body.toString("utf8")) as unknown;
          return { items: parseErpItems(payload, cfg.mapping),
            companyMismatch: erpCompanyMismatch(payload, cfg.provider, cfg.companyCode, cfg.mapping) };
        } catch {
          return null;
        }
      });
      if (!page) return all.length > 0 && offset > 0 ? { items: all, companyMismatch } : null;
      companyMismatch = companyMismatch || page.companyMismatch;
      all.push(...page.items);
      if (page.items.length < size) break;
    }
    return { items: all.slice(0, cfg.maxItemsPerRun), companyMismatch };
  }

  /** One fetch of one enabled entity in its configured EDI format. Never throws. */
  async fetchEntity(
    cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>, c: ErpEntityConfig,
  ): Promise<ErpEntityRecord[] | null> {
    if (!cfg.baseUrl || (cfg.authType !== "none" && !cfg.secret)) return null;
    const accept = { json: "application/json", csv: "text/csv", xml: "application/xml",
      edifact: "application/edifact", x12: "application/edi-x12" }[c.format];
    // JSON entities paginate with the provider offset parameter inside the cap;
    // file formats (CSV/XML/EDIFACT/X12) are one document per run by nature.
    const pageSize = c.format === "json" ? Math.min(100, cfg.maxItemsPerRun) : cfg.maxItemsPerRun;
    const offsetParam = ERP_PROVIDER_PRESETS[cfg.provider].offsetParam;
    const all: ErpEntityRecord[] = [];
    for (let offset = 0; offset < cfg.maxItemsPerRun; offset += pageSize) {
      const size = Math.min(pageSize, cfg.maxItemsPerRun - offset);
      const url = erpEntityUrl(cfg.baseUrl, c, size, cfg.readLimitParam, offsetParam, offset);
      if (!url) return null;
      const resolved = await resolveWebhookUrl(url);
      if ("error" in resolved) return null;
      const page = await this.withRetry(async () => {
        try {
          const res = await requestPinnedHttpsBody(resolved.target, {
            method: cfg.readMethod, timeoutMs: TIMEOUT_MS, maxResponseBytes: MAX_BODY_BYTES,
            headers: { accept, ...(cfg.readMethod === "POST" ? { "content-type": "application/json" } : {}),
              ...erpAuthHeaders({ type: cfg.authType, header: cfg.authHeader, prefix: cfg.authPrefix }, cfg.secret),
              "user-agent": "sham-erp-sync/1.0 (entity mirror; non-personal)" },
            ...(cfg.readMethod === "POST" ? { body: JSON.stringify({ [cfg.readLimitParam]: size, [offsetParam]: offset, entity: c.entity }) } : {}),
          });
          if (res.status !== 200) return null;
          return parseErpEdi(c.entity, res.body.toString("utf8"), c).slice(0, size);
        } catch { return null; }
      });
      if (!page) return all.length > 0 && offset > 0 ? all : null;
      all.push(...page);
      if (page.length < size) break;
    }
    const records = all.slice(0, cfg.maxItemsPerRun);
    return erpEntityCompanyMismatch(records, cfg.companyCode) ? null : records;
  }

  /** One outbound EDI push of one entity snapshot in its configured format. Retry/backoff,
   *  stable idempotency key, delivery/dead-letter log row. Never throws. */
  private async pushEntity(
    cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>, c: ErpEntityConfig,
    records: ErpEntityRecord[],
  ): Promise<boolean> {
    if (!cfg.baseUrl || (cfg.authType !== "none" && !cfg.secret)) return false;
    const url = erpPushUrl(cfg.baseUrl, c.push_path);
    if (!url) return false;
    const resolved = await resolveWebhookUrl(url);
    if ("error" in resolved) return false;
    const out = serializeErpEdi(c.entity, records, c, cfg.companyCode);
    const key = erpIdempotencyKey([cfg.provider, c.entity, c.format, out.body]);
    const sent = await this.withRetry(async () => {
      try {
        const res = await requestPinnedHttpsBody(resolved.target, {
          method: "POST", timeoutMs: TIMEOUT_MS, maxResponseBytes: MAX_BODY_BYTES,
          headers: { accept: "application/json", "content-type": out.contentType, "idempotency-key": key,
            ...erpAuthHeaders({ type: cfg.authType, header: cfg.authHeader, prefix: cfg.authPrefix }, cfg.secret),
            "user-agent": "sham-erp-sync/1.0 (entity mirror; non-personal)" },
          body: out.body,
        });
        return res.status >= 200 && res.status < 300 ? true : null;
      } catch { return null; }
    });
    await this.recordDelivery(key, c.entity, sent === true, records.length);
    return sent === true;
  }

  /** One outbound push of the mirror state to the saved push path, pinned like the read.
   *  Retry/backoff, stable idempotency key, delivery/dead-letter log row. Never throws. */
  private async pushItems(cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>, items: ErpItem[]): Promise<boolean> {
    if (!cfg.baseUrl || (cfg.authType !== "none" && !cfg.secret)) return false;
    const url = erpPushUrl(cfg.baseUrl, cfg.pushPath);
    if (!url) return false;
    const resolved = await resolveWebhookUrl(url);
    if ("error" in resolved) return false;
    const body = JSON.stringify(erpPushPayload(items, cfg.companyCode, cfg.mapping));
    const key = erpIdempotencyKey([cfg.provider, "items", body]);
    const sent = await this.withRetry(async () => {
      try {
        const res = await requestPinnedHttpsBody(resolved.target, {
          method: "POST",
          timeoutMs: TIMEOUT_MS,
          maxResponseBytes: MAX_BODY_BYTES,
          headers: { accept: "application/json", "content-type": "application/json", "idempotency-key": key, ...erpAuthHeaders({ type: cfg.authType, header: cfg.authHeader, prefix: cfg.authPrefix }, cfg.secret), "user-agent": "sham-erp-sync/1.0 (item mirror; non-personal)" },
          body,
        });
        return res.status >= 200 && res.status < 300 ? true : null;
      } catch {
        return null;
      }
    });
    await this.recordDelivery(key, "items", sent === true, items.length);
    return sent === true;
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
      fetched: 0, stored: 0, skipped: 0, conflicts: 0, pushed: 0, push_status: "skipped", entities: [],
    };
    const run = await this.runs.start("erp_sync");
    if (!cfg || !erpRunAllowed(cfg.enabled, cfg.baseUrl, cfg.secret, cfg.authType)) {
      await this.runs.finish(run, "failed", 0, cfg && !cfg.enabled ? "ERP integration is off" : "ERP not configured or not reachable", { ...out });
      return out;
    }
    if (!cfg.testGate.ok) {
      await this.runs.finish(run, "failed", 0, cfg.testGate.reason, { ...out });
      return out;
    }
    let snapshot: ErpItem[] = [];
    let failure: string | null = null;
    try {
      if (erpAllowsInbound(cfg.direction)) {
        const items = await this.fetchItems(job, cfg);
        if (!items) failure = "ERP not configured or not reachable";
        else {
          out.fetched = items.length;
          const applied = await this.door.jobDoorJ<ErpApplyResult>(
            "erp_sync",
            Prisma.sql`SELECT erp_mirror_apply(${JSON.stringify(items)}::jsonb, ${cfg.conflictPolicy}::text, ${cfg.maxItemsPerRun}::int) AS j`,
          );
          out.stored = applied.stored; out.skipped = applied.skipped;
          out.conflicts = applied.conflicts; snapshot = applied.items;
        }
      } else {
        const applied = await this.door.jobDoorJ<ErpApplyResult>(
          "erp_sync",
          Prisma.sql`SELECT erp_mirror_apply('[]'::jsonb, ${cfg.conflictPolicy}::text, ${cfg.maxItemsPerRun}::int) AS j`,
        );
        snapshot = applied.items;
      }
    } catch (e) {
      failure = e instanceof Error ? e.message.split("\n")[0]! : "unknown";
    }
    if (!failure && erpAllowsOutbound(cfg.direction)) {
      const sent = await this.pushItems(cfg, snapshot);
      out.push_status = sent ? "sent" : "failed";
      out.pushed = sent ? snapshot.length : 0;
      if (!sent) failure = "ERP push failed";
    }
    // Complete entities: every admin-enabled entity runs in the same direction/conflict
    // policy, sequentially (bounded), even when the legacy item mirror failed.
    for (const c of cfg.entityConfigs.filter((x) => x.enabled)) {
      const row = { entity: c.entity, format: c.format, fetched: 0, stored: 0, skipped: 0,
        conflicts: 0, pushed: 0, push_status: "skipped" as "skipped" | "sent" | "failed" };
      try {
        let records: ErpEntityRecord[] = [];
        if (erpAllowsInbound(cfg.direction)) {
          const fetched = await this.fetchEntity(cfg, c);
          if (!fetched) { failure = failure ?? `ERP entity ${c.entity} not reachable or company mismatch`; out.entities.push(row); continue; }
          row.fetched = fetched.length; records = fetched;
        }
        const applied = await this.door.jobDoorJ<ErpEntityApplyResult>(
          "erp_sync",
          Prisma.sql`SELECT erp_entity_mirror_apply(${c.entity}::text, ${JSON.stringify(records)}::jsonb, ${cfg.conflictPolicy}::text, ${cfg.maxItemsPerRun}::int) AS j`,
        );
        row.stored = applied.stored; row.skipped = applied.skipped; row.conflicts = applied.conflicts;
        if (erpAllowsOutbound(cfg.direction)) {
          const sent = await this.pushEntity(cfg, c, applied.records);
          row.push_status = sent ? "sent" : "failed";
          row.pushed = sent ? applied.records.length : 0;
          if (!sent) failure = failure ?? `ERP entity ${c.entity} push failed`;
        }
      } catch (e) {
        failure = failure ?? (e instanceof Error ? e.message.split("\n")[0]! : "unknown");
      }
      out.entities.push(row);
    }
    if (failure) {
      await this.runs.finish(run, "failed", out.stored, failure, { ...out });
      return out;
    }
    this.lastRunAt = Date.now();
    await this.runs.finish(run, "ok", out.stored + out.pushed + out.entities.reduce((n, e) => n + e.stored + e.pushed, 0), null, { ...out });
    return out;
  }
}
