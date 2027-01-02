import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { unifiedScheduler } from '../jobs/unified-scheduler';
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { parse } from "../common/zod";
import { DbDoorService } from "../platform/db-door";
import { JobRunsService } from "../jobs/job-runs.service";
import { ExternalIntegrationsService } from "../integrations/external-integrations.service";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/pinned-https";
import { classifyErpPreview, ERP_MAX_ATTEMPTS, ERP_PROVIDER_PRESETS, erpAllowsInbound, erpAllowsOutbound, erpAuthHeaders, erpCompanyMismatch, erpIdempotencyKey, erpItemsUrl, erpPushPayload, erpPushUrl, erpRetryDelayMs, erpRunAllowed, parseErpItems, type ErpDirection, type ErpItem } from "../common/erp-providers";
import { erpHealth, isNativeErpProvider } from "../common/erp-native-adapters";
import { fetchNativeErpItems, probeNativeErp, pushNativeErpItems } from "../integrations/erp-native-client";
import { erpReasonSchema, erpRunSchema } from "./erp-sync.schema";
import { classifyErpEntityPreview, erpEntityCompanyMismatch, erpEntityUrl, parseErpEdi, serializeErpEdi,
  type ErpEntityConfig, type ErpEntityRecord } from "./erp-sync.entities";
import { ERP_FRAMEWORK, ERP_NATIVE_PROTOCOLS, ERP_REPORT_SOURCE, erpDlqCanResend, erpEdiChannel,
  erpMobileSummary, erpNativeHeaders, erpNetSuiteExternalIdsQuery, erpNetSuiteRecordPath,
  erpNetSuiteSuiteQl, erpNetSuiteUpsertPath, erpNetSuiteWriteBody, erpOAuthTokenRequest,
  erpOAuthTokenUsable, erpOdooAuthenticateBody, erpOdooCredentials, erpOdooReadBody,
  erpOdooWriteBody, erpOutboxRegister, erpQuickBooksQuery, erpRelationDescriptors,
  parseErpOAuthSecret, parseErpOAuthToken, type ErpOAuthToken, type ErpOdooSession } from "./erp-sync.framework";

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
  entities: { entity: string; format: string; fetched: number; stored: number; skipped: number;
    conflicts: number; pushed: number; push_status: "skipped" | "sent" | "failed";
    local_created: number; local_conflicts: number; outbox_enqueued: boolean }[];
  outbox_enqueued: boolean;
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
 * secret sealed, never returned), tests the connection and enables it; the interval,
 * the direction, the conflict policy and the push path ride in the same config and
 * are applied by every run: inbound reads the item master into erp_items (migration 999501),
 * outbound pushes the mirror state to the saved push path, two_way does both in that order, and
 * the conflict policy decides what a differing row does (external wins overwrites, local wins
 * keeps the mirror row, manual parks the difference and counts it for the admin to resolve by
 * choosing a policy and running again). Any ERP fits from the same screen: the read path and
 * method, the limit parameter, the response field mapping (items envelope path and each item
 * field name) and the auth presentation (Bearer, api-key header, Basic user:password, or none)
 * are saved config applied by the read, the push and the connection test alike, so no code
 * follows activation. No environment variable and no restart. The doors need
 * admin.settings; the job_runs row `erp_sync` is the run record. The connection is pinned to the
 * validated addresses (resolveWebhookUrl + requestPinnedHttpsBody; an on-premise SAP/Oracle on
 * the LAN only through the admin `lan_allowlist`, mTLS from the sealed envelope when enabled),
 * https only, redirects
 * never followed; a failure leaves the old mirror in place. SAP/Oracle speak their native
 * protocols through the native adapters (999501); every other provider uses the generic
 * paginated read/push and its native request shaping (erp-sync.framework.ts). The run is
 * circuit-gated through the one breaker engine (99994, key erp-sync:<provider>, settings
 * integrations.global.circuit): an open circuit fails fast without touching the ERP, every
 * outcome is recorded (audited/alerted transitions), and a failed fetch or push is parked
 * as a visible dead letter in the job_runs detail and the delivery log — nothing is lost,
 * because the mirror persists and the next successful run replays the full state.
 */
@Injectable()
export class ErpSyncService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("erp-sync");
  private lastRunAt = 0;
  private busy: Promise<ErpRunResult> | null = null;
  private oauthToken: ErpOAuthToken | null = null;
  private oauthFingerprint = "";
  private oauthRefreshToken: string | null = null;
  private odooSessionCache: { fingerprint: string; session: ErpOdooSession } | null = null;

  constructor(
    private readonly door: DbDoorService,
    private readonly access: AccessService,
    private readonly runs: JobRunsService,
    private readonly ext: ExternalIntegrationsService,
  ) {}

  onApplicationBootstrap(): void {
    unifiedScheduler.register('erp_sync', TICK_MS, () => this.runs.gatedPass("erp_sync", () => this.tick()));
  }

  async onModuleDestroy(): Promise<void> {
    unifiedScheduler.unregister('erp_sync');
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
    ).catch((err: unknown) => { this.log.warn('[p1] erp-sync.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
  }

  /** The credential presented to the ERP: the sealed secret, or for OAuth2 a
   * short-lived access token exchanged from it (cached until near expiry,
   * keyed by the config fingerprint so an edit never rides an old token). */
  private async presentedSecret(
    cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>,
  ): Promise<string | null> {
    if (!cfg.oauth) return cfg.secret;
    if (this.oauthFingerprint !== cfg.testGate.fingerprint) {
      this.oauthToken = null;
      this.oauthRefreshToken = null;
      this.oauthFingerprint = cfg.testGate.fingerprint;
    }
    if (erpOAuthTokenUsable(this.oauthToken, Date.now())) return this.oauthToken!.accessToken;
    const parsedSecret = parseErpOAuthSecret(cfg.secret);
    // A rotated refresh token from the last exchange wins over the sealed one,
    // which the provider may have invalidated when it issued the rotation.
    if (this.oauthRefreshToken) parsedSecret.refreshToken = this.oauthRefreshToken;
    const req = erpOAuthTokenRequest(cfg.oauth, parsedSecret);
    if (!req) return null;
    const resolved = await resolveWebhookUrl(req.url, cfg.transport);
    if ("error" in resolved) return null;
    const token = await this.withRetry(async () => {
      try {
        const res = await requestPinnedHttpsBody(resolved.target, {
          method: "POST",
          mtls: cfg.transport.mtls, timeoutMs: TIMEOUT_MS, maxResponseBytes: 1024 * 1024,
          headers: { ...req.headers, "user-agent": "erp-sync/1.0 (oauth2; non-personal)" },
          body: req.body,
        });
        if (res.status < 200 || res.status >= 300) return null;
        return parseErpOAuthToken(JSON.parse(res.body.toString("utf8")) as unknown, Date.now());
      } catch { return null; }
    });
    this.oauthToken = token;
    if (token?.refreshToken) this.oauthRefreshToken = token.refreshToken;
    return token?.accessToken ?? null;
  }

  /** Native-protocol headers + the saved auth presentation for one ERP call. */
  private callHeaders(
    cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>,
    secret: string | null, extra: Record<string, string> = {},
  ): Record<string, string> {
    return {
      ...erpNativeHeaders(cfg.provider, cfg.companyCode),
      ...extra,
      ...erpAuthHeaders({ type: cfg.authType, header: cfg.authHeader, prefix: cfg.authPrefix }, secret),
      "user-agent": "erp-sync/1.0 (entity mirror; non-personal)",
    };
  }

  /** Central outbox row for one ERP change (automation_event_outbox only, register erp:<entity>). */
  private async enqueueOutbox(entity: string, op: string, count: number): Promise<boolean> {
    const r = await this.door.jobDoorJ<{ enqueued?: boolean }>("erp_sync",
      Prisma.sql`SELECT erp_outbox_enqueue(${entity}::text, ${op}::text, ${JSON.stringify({ entity, count, register: erpOutboxRegister(entity) })}::jsonb) AS j`,
    ).catch((err: unknown) => { this.log.warn('[p1] erp-sync.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
    return r?.enqueued === true;
  }

  /** Inbound to the local entity: drafts/conflicts through the central doors. */
  private async applyLocal(c: ErpEntityConfig, records: ErpEntityRecord[]):
    Promise<{ created: number; conflicts: number; skipped: number }> {
    if (c.local.mode === "off" || !c.local.register || records.length === 0) {
      return { created: 0, conflicts: 0, skipped: 0 };
    }
    const r = await this.door.jobDoorJ<{ created: number; conflicts: number; skipped: number }>("erp_sync",
      Prisma.sql`SELECT erp_local_apply(${c.entity}::text, ${JSON.stringify(records)}::jsonb, ${JSON.stringify(c.local)}::jsonb) AS j`,
    ).catch((err: unknown) => { this.log.warn('[p1] erp-sync.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
    return r ?? { created: 0, conflicts: 0, skipped: records.length };
  }

  /** GET /integrations/erp/framework: the central registration + live counts. */
  async framework() {
    await this.access.requireAdmin("admin.settings", "view");
    const cfg = await this.ext.erpConnection();
    const live = await this.door.doorJ<unknown>(Prisma.sql`SELECT erp_framework_json() AS j`).catch((err: unknown) => { this.log.warn('[p1] erp-sync.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
    return {
      ...ERP_FRAMEWORK, provider: cfg.provider,
      protocol: ERP_NATIVE_PROTOCOLS[cfg.provider].protocol,
      oauth: cfg.oauth ? { grant: cfg.oauth.grant, token_url: cfg.oauth.tokenUrl, scope: cfg.oauth.scope } : null,
      live,
    };
  }

  /** GET /integrations/erp/deliveries: the dead-letter queue (failed pushes). */
  async listDeliveries() {
    await this.access.requireAdmin("admin.settings", "view");
    return this.door.doorJ<unknown>(Prisma.sql`SELECT erp_dlq_json(NULL::int) AS j`);
  }

  /** POST /integrations/erp/deliveries/:id/resend: resend one dead letter now.
   * The original idempotency key is reused, so the ERP can dedupe the retry. */
  async resendDelivery(id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(erpRunSchema, raw);
    void b;
    const cfg = await this.ext.erpConnection();
    if (!cfg.enabled || !cfg.testGate.ok) {
      return { resent: false, reason: cfg.enabled ? cfg.testGate.reason : "ERP integration is off", event_id: id };
    }
    const claimed = await this.door.doorJ<{ event_id: string; entity: string; dedup_key: string; resends: number }>(
      Prisma.sql`SELECT erp_dlq_claim_resend(${id}::uuid, ${b.reason}::text) AS j`);
    if (!erpDlqCanResend("failed", claimed.resends - 1)) {
      await this.recordDelivery(claimed.dedup_key, claimed.entity, false, 0);
      return { resent: false, reason: "resend cap reached", ...claimed };
    }
    let sent = false;
    if (claimed.entity === "items") {
      const applied = await this.door.jobDoorJ<ErpApplyResult>("erp_sync",
        Prisma.sql`SELECT erp_mirror_apply('[]'::jsonb, ${cfg.conflictPolicy}::text) AS j`);
      sent = (await this.pushItems(cfg, applied.items, claimed.dedup_key)).ok;
    } else {
      const c = cfg.entityConfigs.find((x) => x.entity === claimed.entity);
      if (c) {
        const applied = await this.door.jobDoorJ<ErpEntityApplyResult>("erp_sync",
          Prisma.sql`SELECT erp_entity_mirror_apply(${c.entity}::text, '[]'::jsonb, ${cfg.conflictPolicy}::text) AS j`);
        sent = await this.pushEntity(cfg, c, applied.records, claimed.dedup_key);
      }
    }
    // Any unsent path (missing entity config, unreachable ERP, refused push)
    // returns the letter to failed; a claimed letter must never stick queued.
    if (!sent) await this.recordDelivery(claimed.dedup_key, claimed.entity, false, 0);
    return { resent: sent, entity: claimed.entity, event_id: claimed.event_id, resends: claimed.resends };
  }

  /** GET /integrations/erp/report: the Report Center source (erp_sync_overview). */
  async report() {
    await this.access.requireAdmin("admin.settings", "view");
    const data = await this.door.doorJ<unknown>(Prisma.sql`SELECT erp_report_json() AS j`).catch((err: unknown) => { this.log.warn('[p1] erp-sync.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
    return { source: ERP_REPORT_SOURCE, data };
  }

  /** GET /integrations/erp/mobile-summary: compact counts for Mobile. */
  async mobileSummary() {
    await this.access.requireAdmin("admin.settings", "view");
    const cfg = await this.ext.erpConnection();
    const live = await this.door.doorJ<{ items?: number; entities?: { entity: string; count: number }[];
      dead_letters?: number; outbox_pending?: number }>(
      Prisma.sql`SELECT erp_mobile_summary_json() AS j`).catch((err: unknown) => { this.log.warn('[p1] erp-sync.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
    return erpMobileSummary({
      enabled: cfg.enabled, provider: cfg.provider, items: live?.items ?? 0,
      entities: live?.entities ?? [], deadLetters: live?.dead_letters ?? 0,
      outboxPending: live?.outbox_pending ?? 0,
    });
  }

  /** GET /integrations/erp/relations: entity -> local register + live sync links. */
  async relations() {
    await this.access.requireAdmin("admin.settings", "view");
    const cfg = await this.ext.erpConnection();
    const live = await this.door.doorJ<unknown>(Prisma.sql`SELECT erp_relations_json(NULL::int) AS j`).catch((err: unknown) => { this.log.warn('[p1] erp-sync.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
    return { descriptors: erpRelationDescriptors(cfg.entityConfigs), live };
  }

  /** GET /integrations/erp/status */
  async getStatus() {
    await this.access.requireAdmin("admin.settings", "view");
    const cfg = await this.ext.erpConnection();
    const mirror = await this.door.doorJ<Record<string, unknown>>(Prisma.sql`SELECT erp_sync_info_json() AS j`);
    const entity_mirror = await this.door.doorJ<unknown>(Prisma.sql`SELECT erp_entities_info_json() AS j`).catch(() => ({ entities: [] }));
    return {
      enabled: cfg.enabled,
      sync_interval_minutes: cfg.syncIntervalMinutes,
      lan_allowlist: cfg.transport.allowPrivateHosts,
      mtls_enabled: cfg.transport.mtlsEnabled,
      mtls_configured: cfg.transport.mtlsConfigured,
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
      odoo_database: typeof cfg.config.odoo_database === "string" ? cfg.config.odoo_database : null,
      odoo_username: typeof cfg.config.odoo_username === "string" ? cfg.config.odoo_username : null,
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
      entities: cfg.entityConfigs,
      framework: { ...ERP_FRAMEWORK, protocol: ERP_NATIVE_PROTOCOLS[cfg.provider].protocol },
      oauth: cfg.oauth ? { grant: cfg.oauth.grant, token_url: cfg.oauth.tokenUrl, scope: cfg.oauth.scope } : null,
      report_source: ERP_REPORT_SOURCE,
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
      Prisma.sql`SELECT erp_entity_records_json(${entity ?? null}::text, NULL::int) AS j`);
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
    // 401/403 and the test fails, even before any item read. OAuth2 presents
    // the exchanged access token, never the sealed client credential.
    const presented = cfg ? await this.presentedSecret(cfg) : null;
    const probe = cfg && isNativeErpProvider(cfg.provider)
      ? cfg.baseUrl && presented && cfg.authType !== "none"
        ? await probeNativeErp(cfg.native, cfg.baseUrl,
            erpAuthHeaders({ type: cfg.authType, header: cfg.authHeader, prefix: cfg.authPrefix }, presented), cfg.transport)
        : { ok: false, status: "not_configured", http_status: null,
            detail: "SAP S/4HANA OData and Oracle Fusion REST require a sealed credential; auth type none or a missing secret can never pass the native connection test.",
            protocol: cfg.native.protocol }
      : null;
    const fetched = probe && !probe.ok ? null : await this.fetchRaw(false);
    const items = fetched?.items ?? null;
    const mirror = items ? await this.door.doorJ<{ items?: { item_code: string; name: string; unit: string | null; quantity_on_hand: number | null }[] }>(Prisma.sql`SELECT erp_items_json() AS j`).catch(() => null) : null;
    const preview = items ? classifyErpPreview(items, mirror?.items ?? []) : null;
    const entityTests = cfg ? await Promise.all(cfg.entityConfigs.filter((c) => c.enabled).map(async (c) => {
      const records = await this.fetchEntity(cfg, c);
      const existing = records ? await this.door.doorJ<{ records?: ErpEntityRecord[] }>(
        Prisma.sql`SELECT erp_entity_records_json(${c.entity}::text, NULL::int) AS j`).catch((err: unknown) => { this.log.warn('[p1] erp-sync.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; }) : null;
      return { entity: c.entity, format: c.format, ok: records !== null && !erpEntityCompanyMismatch(records ?? [], cfg.companyCode),
        company_mismatch: records ? erpEntityCompanyMismatch(records, cfg.companyCode) : false,
        records: records?.length ?? 0, sample: records?.[0] ?? null,
        preview: records ? classifyErpEntityPreview(records, existing?.records ?? []) : null,
        field_map: c.field_map, custom_fields: c.custom_fields };
    })) : [];
    const testOk = items !== null && !fetched?.companyMismatch && (probe?.ok ?? true) && entityTests.every((e) => e.ok);
    // Record the result against the current configuration fingerprint: a later edit or
    // secret change invalidates it at the save/activation/run doors (erpTestGate).
    if (cfg) {
      await this.door.doorJ<unknown>(Prisma.sql`SELECT erp_test_record(${cfg.testGate.fingerprint}::text, ${testOk}::boolean) AS j`).catch((err: unknown) => { this.log.warn('[p1] erp-sync.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
    }
    return {
      ok: testOk,
      protocol: cfg?.native.protocol ?? "generic_rest",
      sync_mode: cfg?.native.syncMode ?? "full",
      probe,
      checks: [
        ...(probe ? [{ name: cfg?.provider === "sap" ? "sap_odata_metadata" : "oracle_fusion_items", ok: probe.ok, detail: probe.detail }] : []),
        { name: "item_read", ok: items !== null, detail: items !== null ? `${items.length} items read` : "The item read did not answer as expected." },
        { name: "company_match", ok: !fetched?.companyMismatch, detail: fetched?.companyMismatch ? "A foreign company row was refused." : "Company matches the configured company." },
      ],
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

  /** DELETE /integrations/erp/connection: removes config, sealed secret, mirrors, sync links/events and the central registration, audited. */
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


  /** NetSuite SuiteQL endpoint: the native REST query door on the admin-entered
   *  account host (an admin read_path naming suiteql wins). Pinned like every call. */
  private suiteQlUrl(cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>,
    entity: string, size: number, offset: number): { url: string; body: string } | null {
    if (!cfg.baseUrl) return null;
    const q = erpNetSuiteSuiteQl(entity as never, size, offset);
    const path = cfg.readPath.includes("suiteql") ? cfg.readPath : "/services/rest/query/v1/suiteql";
    const base = erpPushUrl(cfg.baseUrl, path);
    if (!base) return null;
    return { url: `${base}?limit=${q.limit}&offset=${q.offset}`, body: JSON.stringify({ q: q.q }) };
  }

  /** The Odoo JSON-RPC door: /jsonrpc on the admin-entered base (an admin
   *  path naming jsonrpc wins), pinned like every ERP call. */
  private odooUrl(cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>,
    pathHint: string): string | null {
    if (!cfg.baseUrl) return null;
    return erpPushUrl(cfg.baseUrl, pathHint.includes("jsonrpc") ? pathHint : "/jsonrpc");
  }

  /** One raw Odoo JSON-RPC POST; the envelope `result`, or null on any error
   *  (retry/backoff bounded). No auth header: Odoo authenticates inside the
   *  JSON-RPC params (common.authenticate, then execute_kw). */
  private async odooRpc(
    cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>,
    pathHint: string, body: string,
  ): Promise<unknown> {
    const url = this.odooUrl(cfg, pathHint);
    if (!url) return null;
    const resolved = await resolveWebhookUrl(url, cfg.transport);
    if ("error" in resolved) return null;
    return this.withRetry(async () => {
      try {
        const res = await requestPinnedHttpsBody(resolved.target, {
          method: "POST", mtls: cfg.transport.mtls, timeoutMs: TIMEOUT_MS,
          maxResponseBytes: MAX_BODY_BYTES,
          headers: { accept: "application/json", "content-type": "application/json",
            "user-agent": "erp-sync/1.0 (odoo jsonrpc; non-personal)" },
          body,
        });
        if (res.status < 200 || res.status >= 300) return null;
        const payload = JSON.parse(res.body.toString("utf8")) as Record<string, unknown>;
        if (payload.error) return null;
        return payload.result ?? true;
      } catch { return null; }
    });
  }

  /** Authenticate to Odoo (common.authenticate -> uid), cached per config
   *  fingerprint so pagination does not re-login per page. Null when the
   *  database/username/password set is incomplete or Odoo refuses it. */
  private async odooSession(
    cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>,
    presented: string | null, pathHint: string,
  ): Promise<ErpOdooSession | null> {
    if (this.odooSessionCache?.fingerprint === cfg.testGate.fingerprint) {
      return this.odooSessionCache.session;
    }
    const creds = erpOdooCredentials(cfg.config, presented, cfg.authType);
    if (!creds) return null;
    const uid = await this.odooRpc(cfg, pathHint, erpOdooAuthenticateBody(creds));
    if (typeof uid !== "number" || !Number.isInteger(uid) || uid <= 0) return null;
    const session: ErpOdooSession = { ...creds, uid };
    this.odooSessionCache = { fingerprint: cfg.testGate.fingerprint, session };
    return session;
  }

  /** Odoo native upsert of one snapshot: search_read by the mapped key field,
   *  then create or write through erpOdooWriteBody; with the admin's
   *  sync_delete_propagation on (off by default) rows absent from the whole
   *  snapshot are unlinked. Identity + name + admin-mapped custom fields only:
   *  computed stock (qty_available) is never written as if it were a field. */
  private async pushOdoo(
    cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>,
    presented: string | null, entity: string, pushPath: string, keyField: string,
    rows: { key: string; values: Record<string, unknown> }[],
  ): Promise<boolean> {
    if (!/^[A-Za-z0-9_]+$/.test(keyField)) return false;
    const session = await this.odooSession(cfg, presented, pushPath);
    if (!session) return false;
    for (const row of rows) {
      const found = await this.odooRpc(cfg, pushPath,
        erpOdooReadBody(session, entity as never, ["id", keyField], 1, 0, [[keyField, "=", row.key]]));
      if (found === null) return false;
      const hit = Array.isArray(found) && found.length > 0
        && typeof (found[0] as Record<string, unknown>).id === "number"
        ? (found[0] as Record<string, unknown>).id as number : null;
      const done = await this.odooRpc(cfg, pushPath,
        hit !== null
          ? erpOdooWriteBody(session, entity as never, "write", row.values, [hit])
          : erpOdooWriteBody(session, entity as never, "create", row.values));
      if (done === null) return false;
    }
    if (cfg.deletePropagation) {
      const keep = new Set(rows.map((r) => r.key));
      const stale: number[] = [];
      for (let offset = 0, pages = 0; ; offset += 500, pages += 1) {
        if (pages >= 10000) return false;
        const page = await this.odooRpc(cfg, pushPath,
          erpOdooReadBody(session, entity as never, ["id", keyField], 500, offset));
        if (!Array.isArray(page)) return false;
        for (const r of page as Record<string, unknown>[]) {
          if (typeof r.id === "number" && !keep.has(String(r[keyField] ?? ""))) stale.push(r.id);
        }
        if (page.length < 500) break;
      }
      if (stale.length > 0) {
        const done = await this.odooRpc(cfg, pushPath,
          erpOdooWriteBody(session, entity as never, "unlink", {}, stale));
        if (done === null) return false;
      }
    }
    return true;
  }

  /** One NetSuite SuiteTalk REST call (record API / SuiteQL), pinned, with
   *  the saved auth presentation (OAuth2 access token as Bearer). */
  private async netSuiteCall(
    cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>,
    presented: string | null, method: string, path: string, body?: string,
  ): Promise<{ status: number; json: unknown } | null> {
    if (!cfg.baseUrl) return null;
    const url = erpPushUrl(cfg.baseUrl, path.split("?")[0]!);
    if (!url) return null;
    const full = path.includes("?") ? `${url}?${path.split("?")[1]}` : url;
    const resolved = await resolveWebhookUrl(full, cfg.transport);
    if ("error" in resolved) return null;
    return this.withRetry(async () => {
      try {
        const res = await requestPinnedHttpsBody(resolved.target, {
          method, mtls: cfg.transport.mtls, timeoutMs: TIMEOUT_MS,
          maxResponseBytes: MAX_BODY_BYTES,
          headers: this.callHeaders(cfg, presented,
            { accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) }),
          ...(body ? { body } : {}),
        });
        if (res.status === 429 || res.status >= 500) return null;
        let json: unknown = null;
        try { json = JSON.parse(res.body.toString("utf8")) as unknown; } catch { json = null; }
        return { status: res.status, json };
      } catch { return null; }
    });
  }

  /** NetSuite native push of one snapshot: SuiteTalk upsert by externalId
   *  (PATCH record/v1/<type>/eid:<key>) per row, so replays never duplicate;
   *  with delete propagation on, records absent from the snapshot are listed
   *  through SuiteQL and DELETEd by internal id. */
  private async pushNetSuite(
    cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>,
    presented: string | null, entity: string,
    rows: { key: string; values: Record<string, unknown> }[],
  ): Promise<boolean> {
    for (const row of rows) {
      const res = await this.netSuiteCall(cfg, presented, "PATCH",
        erpNetSuiteUpsertPath(entity as never, row.key),
        erpNetSuiteWriteBody(row.key, row.values));
      if (!res || res.status < 200 || res.status >= 300) return false;
    }
    if (cfg.deletePropagation) {
      const keep = new Set(rows.map((r) => r.key));
      const stale: string[] = [];
      for (let offset = 0, pages = 0; ; offset += 500, pages += 1) {
        if (pages >= 10000) return false;
        const q = erpNetSuiteExternalIdsQuery(entity as never, 500, offset);
        const res = await this.netSuiteCall(cfg, presented, "POST",
          `/services/rest/query/v1/suiteql?limit=${q.limit}&offset=${q.offset}`,
          JSON.stringify({ q: q.q }));
        if (!res || res.status !== 200) return false;
        const items = (res.json as { items?: Record<string, unknown>[] } | null)?.items ?? [];
        for (const r of items) {
          const ext = typeof r.externalid === "string" ? r.externalid : "";
          if (r.id !== undefined && ext && !keep.has(ext)) stale.push(String(r.id));
        }
        if (items.length < 500) break;
      }
      for (const id of stale) {
        const res = await this.netSuiteCall(cfg, presented, "DELETE",
          erpNetSuiteRecordPath(entity as never, id));
        if (!res || res.status < 200 || res.status >= 300) return false;
      }
    }
    return true;
  }

  /** One fetch of the item master. Returns the items, or null when the ERP did not answer as expected. Never throws. */
  async fetchItems(job = false, known?: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>): Promise<ErpItem[] | null> {
    const r = await this.fetchRaw(job, known);
    return r && !r.companyMismatch ? r.items : null;
  }
  async fetchRaw(job = false, known?: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>): Promise<{ items: ErpItem[]; companyMismatch: boolean } | null> {
    const cfg = known ?? (await this.ext.erpConnection(job).catch(() => null));
    if (!cfg?.baseUrl || (cfg.authType !== "none" && !cfg.secret)) return null;
    const presented = await this.presentedSecret(cfg);
    if (cfg.authType !== "none" && !presented) return null;
    if (isNativeErpProvider(cfg.provider)) {
      if (!presented || cfg.authType === "none") return null;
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
        erpAuthHeaders({ type: cfg.authType, header: cfg.authHeader, prefix: cfg.authPrefix }, presented),
        since, cfg.transport);
      return items ? { items, companyMismatch: false } : null;
    }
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
          "user-agent": "workspace-erp-sync/1.0 (item mirror; non-personal)",
        },
        ...(cfg.readMethod === "POST" ? { body: JSON.stringify({ [cfg.readLimitParam]: cfg.maxItemsPerRun }) } : {}),
    // Full native pagination followed to the end (no total cap): provider
    // offset parameter ($skip/offset/startposition/page), page size 500,
    // until a short page; a repeated/full runaway list fails closed.
    const pageSize = 500;
    const offsetParam = ERP_PROVIDER_PRESETS[cfg.provider].offsetParam;
    const all: ErpItem[] = [];
    let companyMismatch = false;
    for (let offset = 0, pages = 0; ; offset += pageSize, pages += 1) {
      if (pages >= 10000) return null;
      const size = pageSize;
      const native = ERP_NATIVE_PROTOCOLS[cfg.provider];
      let url = erpItemsUrl(cfg.baseUrl, size, cfg.readPath, cfg.readLimitParam, offsetParam, offset);
      if (!url) return null;
      if (native.bodyKind === "quickbooks_query") {
        url = `${url}&query=${encodeURIComponent(erpQuickBooksQuery("items", size, offset))}`;
      }
      const suiteql = native.bodyKind === "netsuite_suiteql" ? this.suiteQlUrl(cfg, "items", size, offset) : null;
      if (native.bodyKind === "netsuite_suiteql") {
        if (!suiteql) return null;
        url = suiteql.url;
      const resolved = await resolveWebhookUrl(url, cfg.transport);
      if ("error" in resolved) return null;
      const odooSession = native.bodyKind === "odoo_jsonrpc"
        ? await this.odooSession(cfg, presented, cfg.readPath) : null;
      if (native.bodyKind === "odoo_jsonrpc" && !odooSession) return null;
      const page = await this.withRetry(async () => {
        try {
          if (odooSession) {
            const result = await this.odooRpc(cfg, cfg.readPath, erpOdooReadBody(odooSession, "items",
              [cfg.mapping.item_code, cfg.mapping.name, cfg.mapping.unit,
               cfg.mapping.quantity_on_hand, cfg.mapping.erp_updated_at, "company_id"]
                .filter((f): f is string => Boolean(f)), size, offset));
            if (!Array.isArray(result)) return null;
            const payload = { result };
            return { items: parseErpItems(payload, cfg.mapping),
              companyMismatch: erpCompanyMismatch(payload, cfg.provider, cfg.companyCode, cfg.mapping) };
          }
          const res = await requestPinnedHttpsBody(resolved.target, {
            method: suiteql ? "POST" : cfg.readMethod,
            mtls: cfg.transport.mtls,
            timeoutMs: TIMEOUT_MS,
            maxResponseBytes: MAX_BODY_BYTES,
            headers: this.callHeaders(cfg, presented,
              cfg.readMethod === "POST" || suiteql ? { "content-type": "application/json" } : {}),
            ...(suiteql ? { body: suiteql.body }
              : cfg.readMethod === "POST"
                ? { body: JSON.stringify({ [cfg.readLimitParam]: size, [offsetParam]: offset }) } : {}),
          });
          if (res.status !== 200) return null;
          const payload = JSON.parse(res.body.toString("utf8")) as unknown;
          return { items: parseErpItems(payload, cfg.mapping),
            companyMismatch: erpCompanyMismatch(payload, cfg.provider, cfg.companyCode, cfg.mapping) };
        } catch {
          return null;
        }
      });
      if (!page) return null; // a partial page set is never applied or test-gated as complete
      companyMismatch = companyMismatch || page.companyMismatch;
      all.push(...page.items);
      if (page.items.length < size) break;
    }
    return { items: all, companyMismatch };
  }

  /** One fetch of one enabled entity in its configured EDI format. Never throws. */
  async fetchEntity(
    cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>, c: ErpEntityConfig,
  ): Promise<ErpEntityRecord[] | null> {
    if (!cfg.baseUrl || (cfg.authType !== "none" && !cfg.secret)) return null;
    const presented = await this.presentedSecret(cfg);
    if (cfg.authType !== "none" && !presented) return null;
    const accept = erpEdiChannel(c.format)?.contentType ?? "application/json";
    // JSON entities follow native pagination to the end (no total cap);
    // file formats (CSV/XML/EDIFACT/X12) are one document per run by nature.
    const pageSize = 500;
    const offsetParam = ERP_PROVIDER_PRESETS[cfg.provider].offsetParam;
    const all: ErpEntityRecord[] = [];
    for (let offset = 0, pages = 0; ; offset += pageSize, pages += 1) {
      if (pages >= 10000) return null;
      const size = pageSize;
      const native = ERP_NATIVE_PROTOCOLS[cfg.provider];
      let url = erpEntityUrl(cfg.baseUrl, c, size, cfg.readLimitParam, offsetParam, offset);
      if (!url) return null;
      if (native.bodyKind === "quickbooks_query" && c.format === "json") {
        url = `${url}&query=${encodeURIComponent(erpQuickBooksQuery(c.entity, size, offset))}`;
      }
      const suiteql = native.bodyKind === "netsuite_suiteql" && c.format === "json"
        ? this.suiteQlUrl(cfg, c.entity, size, offset) : null;
      if (native.bodyKind === "netsuite_suiteql" && c.format === "json") {
        if (!suiteql) return null;
        url = suiteql.url;
      }
      const resolved = await resolveWebhookUrl(url, cfg.transport);
      if ("error" in resolved) return null;
      const odooSession = native.bodyKind === "odoo_jsonrpc" && c.format === "json"
        ? await this.odooSession(cfg, presented, c.read_path) : null;
      if (native.bodyKind === "odoo_jsonrpc" && c.format === "json" && !odooSession) return null;
      const page = await this.withRetry(async () => {
        try {
          if (odooSession) {
            const result = await this.odooRpc(cfg, c.read_path, erpOdooReadBody(odooSession, c.entity,
              [...Object.values(c.field_map), ...Object.values(c.custom_fields)]
                .filter((f): f is string => Boolean(f)), size, offset));
            if (!Array.isArray(result)) return null;
            return parseErpEdi(c.entity, JSON.stringify({ result }), c).slice(0, size);
          }
          const res = await requestPinnedHttpsBody(resolved.target, {
            method: suiteql ? "POST" : cfg.readMethod,
            mtls: cfg.transport.mtls, timeoutMs: TIMEOUT_MS, maxResponseBytes: MAX_BODY_BYTES,
            headers: this.callHeaders(cfg, presented,
              { accept, ...(cfg.readMethod === "POST" || suiteql ? { "content-type": "application/json" } : {}) }),
            ...(suiteql ? { body: suiteql.body }
              : cfg.readMethod === "POST"
                ? { body: JSON.stringify({ [cfg.readLimitParam]: size, [offsetParam]: offset, entity: c.entity }) } : {}),
          });
          if (res.status !== 200) return null;
          return c.format === "json" ? parseErpEdi(c.entity, res.body.toString("utf8"), c).slice(0, size) : parseErpEdi(c.entity, res.body.toString("utf8"), c);
        } catch { return null; }
      });
      if (!page) return null; // a partial page set is never applied as complete
      all.push(...page);
      if (c.format !== "json" || page.length < size) break;
    }
    const records = all;
    return erpEntityCompanyMismatch(records, cfg.companyCode) ? null : records;
  }

  /** One outbound EDI push of one entity snapshot in its configured format. Retry/backoff,
   *  stable idempotency key, delivery/dead-letter log row. Never throws. */
  private async pushEntity(
    cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>, c: ErpEntityConfig,
    records: ErpEntityRecord[], existingKey?: string,
  ): Promise<boolean> {
    if (!cfg.baseUrl || (cfg.authType !== "none" && !cfg.secret)) return false;
    const presented = await this.presentedSecret(cfg);
    if (cfg.authType !== "none" && !presented) return false;
    const out = serializeErpEdi(c.entity, records, c, cfg.companyCode);
    const key = existingKey ?? erpIdempotencyKey([cfg.provider, c.entity, c.format, out.body]);
    if (cfg.provider === "odoo" && c.format === "json") {
      const keyField = c.field_map.external_id ?? "ref";
      const nameField = c.field_map.name ?? "name";
      const sentOdoo = await this.pushOdoo(cfg, presented, c.entity, c.push_path, keyField,
        records.map((r) => ({
          key: r.external_id,
          values: {
            [keyField]: r.external_id, [nameField]: r.name,
            ...Object.fromEntries(Object.entries(c.custom_fields)
              .filter(([k]) => r.custom_fields[k] !== null && r.custom_fields[k] !== undefined)
              .map(([k, f]) => [f, r.custom_fields[k]])),
          },
        })));
      await this.recordDelivery(key, c.entity, sentOdoo, records.length);
      return sentOdoo;
    }
    if (cfg.provider === "netsuite" && c.format === "json") {
      const keyField = c.field_map.external_id ?? "entityId";
      const nameField = c.field_map.name ?? "companyName";
      const sentNs = await this.pushNetSuite(cfg, presented, c.entity,
        records.map((r) => ({
          key: r.external_id,
          values: {
            [keyField]: r.external_id, [nameField]: r.name,
            ...Object.fromEntries(Object.entries(c.custom_fields)
              .filter(([k]) => r.custom_fields[k] !== null && r.custom_fields[k] !== undefined)
              .map(([k, f]) => [f, r.custom_fields[k]])),
          },
        })));
      await this.recordDelivery(key, c.entity, sentNs, records.length);
      return sentNs;
    }
    const url = erpPushUrl(cfg.baseUrl, c.push_path);
    if (!url) return false;
    const resolved = await resolveWebhookUrl(url, cfg.transport);
    if ("error" in resolved) return false;
    const sent = await this.withRetry(async () => {
      try {
        const res = await requestPinnedHttpsBody(resolved.target, {
          method: "POST",
          mtls: cfg.transport.mtls, timeoutMs: TIMEOUT_MS, maxResponseBytes: MAX_BODY_BYTES,
          headers: this.callHeaders(cfg, presented,
            { accept: "application/json",
              "content-type": erpEdiChannel(c.format)?.contentType ?? out.contentType,
              "idempotency-key": key }),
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
  private async pushItems(cfg: Awaited<ReturnType<ExternalIntegrationsService["erpConnection"]>>, items: ErpItem[], existingKey?: string):
    Promise<{ ok: boolean; pushed: number; errors: string[] }> {
    if (!cfg.baseUrl || (cfg.authType !== "none" && !cfg.secret)) return { ok: false, pushed: 0, errors: ["ERP not configured"] };
    const presented = await this.presentedSecret(cfg);
    if (cfg.authType !== "none" && !presented) return { ok: false, pushed: 0, errors: ["ERP credential could not be presented"] };
    const body0 = JSON.stringify(erpPushPayload(items, cfg.companyCode, cfg.mapping));
    const key0 = existingKey ?? erpIdempotencyKey([cfg.provider, "items", body0]);
    if (isNativeErpProvider(cfg.provider)) {
      if (!presented || cfg.authType === "none") return { ok: false, pushed: 0, errors: ["Native ERP adapter requires a sealed credential"] };
      // SAP/Oracle upsert entity by entity through the native adapter (never POST /sync).
      const r = await pushNativeErpItems(cfg.native, cfg.baseUrl,
        erpAuthHeaders({ type: cfg.authType, header: cfg.authHeader, prefix: cfg.authPrefix }, presented), items, cfg.transport);
      await this.recordDelivery(key0, "items", r.failed === 0, items.length);
      return { ok: r.failed === 0, pushed: r.pushed, errors: r.errors };
    }
    if (cfg.provider === "odoo") {
      const keyField = cfg.mapping.item_code ?? "default_code";
      const nameField = cfg.mapping.name ?? "name";
      const sentOdoo = await this.pushOdoo(cfg, presented, "items", cfg.pushPath, keyField,
        items.map((it) => ({
          key: it.item_code,
          values: { [keyField]: it.item_code, [nameField]: it.name },
        })));
      await this.recordDelivery(key0, "items", sentOdoo, items.length);
      return { ok: sentOdoo, pushed: sentOdoo ? items.length : 0,
        errors: sentOdoo ? [] : ["Odoo JSON-RPC push failed"] };
    }
    if (cfg.provider === "netsuite") {
      const keyField = cfg.mapping.item_code ?? "itemId";
      const nameField = cfg.mapping.name ?? "displayName";
      const sentNs = await this.pushNetSuite(cfg, presented, "items",
        items.map((it) => ({
          key: it.item_code,
          values: { [keyField]: it.item_code, [nameField]: it.name },
        })));
      await this.recordDelivery(key0, "items", sentNs, items.length);
      return { ok: sentNs, pushed: sentNs ? items.length : 0,
        errors: sentNs ? [] : ["NetSuite SuiteTalk push failed"] };
    }
    const url = erpPushUrl(cfg.baseUrl, cfg.pushPath);
    if (!url) return { ok: false, pushed: 0, errors: ["ERP push URL refused"] };
    const resolved = await resolveWebhookUrl(url, cfg.transport);
    if ("error" in resolved) return { ok: false, pushed: 0, errors: [`provider URL refused: ${resolved.error}`] };
    try {
      const res = await requestPinnedHttpsBody(resolved.target, {
        method: "POST",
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
    const body = body0;
    const key = key0;
    const sent = await this.withRetry(async () => {
      try {
        const res = await requestPinnedHttpsBody(resolved.target, {
          method: "POST",
          mtls: cfg.transport.mtls,
          timeoutMs: TIMEOUT_MS,
          maxResponseBytes: MAX_BODY_BYTES,
          headers: this.callHeaders(cfg, presented,
            { accept: "application/json", "content-type": "application/json", "idempotency-key": key }),
          body,
        });
        return res.status >= 200 && res.status < 300 ? true : null;
      } catch {
        return null;
      }
    });
    await this.recordDelivery(key, "items", sent === true, items.length);
    return { ok: sent === true, pushed: sent === true ? items.length : 0,
      errors: sent === true ? [] : ["ERP push failed"] };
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
      protocol: cfg?.native.protocol ?? "generic_rest",
      push_errors: [],
      direction: cfg?.direction ?? "inbound",
      fetched: 0, stored: 0, skipped: 0, conflicts: 0, pushed: 0, push_status: "skipped", entities: [],
      outbox_enqueued: false,
    };
    const run = await this.runs.start("erp_sync");
    if (!cfg || !erpRunAllowed(cfg.enabled, cfg.baseUrl, cfg.secret, cfg.authType)
      || (isNativeErpProvider(cfg.provider) && (!cfg.secret || cfg.authType === "none"))) {
      await this.runs.finish(run, "failed", 0, cfg && !cfg.enabled ? "ERP integration is off" : "ERP not configured or not reachable", { ...out });
      return out;
    }
    if (!cfg.testGate.ok) {
      await this.runs.finish(run, "failed", 0, cfg.testGate.reason, { ...out });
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
            Prisma.sql`SELECT erp_mirror_apply(${JSON.stringify(items)}::jsonb, ${cfg.conflictPolicy}::text) AS j`,
          );
          out.stored = applied.stored; out.skipped = applied.skipped;
          out.conflicts = applied.conflicts; snapshot = applied.items;
          out.outbox_enqueued = await this.enqueueOutbox("items", "upsert", applied.stored);
        }
      } else {
        const applied = await this.door.jobDoorJ<ErpApplyResult>(
          "erp_sync",
          Prisma.sql`SELECT erp_mirror_apply('[]'::jsonb, ${cfg.conflictPolicy}::text) AS j`,
        );
        snapshot = applied.items;
      }
    } catch (e) {
      failure = e instanceof Error ? e.message.split("\n")[0]! : "unknown";
    }
    if (!failure && erpAllowsOutbound(cfg.direction)) {
      const sent = await this.pushItems(cfg, snapshot);
      out.push_status = sent.ok ? "sent" : "failed";
      out.pushed = sent.pushed;
      out.push_errors = sent.errors;
      if (!sent.ok) failure = "ERP push failed";
    }
    // Complete entities: every admin-enabled entity runs in the same direction/conflict
    // policy, sequentially (bounded), even when the legacy item mirror failed.
    for (const c of cfg.entityConfigs.filter((x) => x.enabled)) {
      const row = { entity: c.entity, format: c.format, fetched: 0, stored: 0, skipped: 0,
        conflicts: 0, pushed: 0, push_status: "skipped" as "skipped" | "sent" | "failed",
        local_created: 0, local_conflicts: 0, outbox_enqueued: false };
      try {
        let records: ErpEntityRecord[] = [];
        if (erpAllowsInbound(cfg.direction)) {
          const fetched = await this.fetchEntity(cfg, c);
          if (!fetched) { failure = failure ?? `ERP entity ${c.entity} not reachable or company mismatch`; out.entities.push(row); continue; }
          row.fetched = fetched.length; records = fetched;
        }
        const applied = await this.door.jobDoorJ<ErpEntityApplyResult>(
          "erp_sync",
          Prisma.sql`SELECT erp_entity_mirror_apply(${c.entity}::text, ${JSON.stringify(records)}::jsonb, ${cfg.conflictPolicy}::text) AS j`,
        );
        row.stored = applied.stored; row.skipped = applied.skipped; row.conflicts = applied.conflicts;
        if (erpAllowsInbound(cfg.direction)) {
          const local = await this.applyLocal(c, records);
          row.local_created = local.created; row.local_conflicts = local.conflicts;
          row.outbox_enqueued = await this.enqueueOutbox(c.entity, "upsert", applied.stored);
        }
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
      await this.circuitRecord(circuitKey, circuitCfg, false, failure);
      this.lastRunAt = Date.now();
      await this.runs.finish(run, "failed", out.stored, failure, {
        ...out,
        dead_letter: out.push_status === "failed"
          ? { kind: "erp_sync_push", items: snapshot.length,
              replay: "mirror persists; next successful sync re-pushes the full mirror" }
          : { kind: "erp_sync_fetch", items: snapshot.length,
              replay: "mirror unchanged; next successful sync re-reads the item master" },
      });
      return out;
    }
    await this.circuitRecord(circuitKey, circuitCfg, true, null);
    this.lastRunAt = Date.now();
    await this.runs.finish(run, "ok", out.stored + out.pushed + out.entities.reduce((n, e) => n + e.stored + e.pushed, 0), null, { ...out });
    return out;
  }
}
