import { Inject, Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { createHash, randomBytes } from "node:crypto";
import { AccessService } from "../access/access.service";
import { decryptSecret, encryptSecret, parseEncKey } from "../common/totp";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { APP_CONFIG, AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { DbDoorService } from "../platform/db-door";
import { TickingJobService } from "../platform/ticking-job.service";
import { applyContext, jobContext } from "../common/context";
import { JobRunsService } from "../jobs/job-runs.service";
import { signPayload } from "./outbound.service";
import { ErpSyncPort } from "../common/erp-sync.port";
import { requestPinnedHttps, resolveWebhookUrl } from "../common/pinned-https";
import { privateDestinationTransport } from "../common/private-destinations";
import { makeVault } from "../common/secret-vault";
import {
  integrationArchiveSchema,
  integrationEdiTemplateSchema,
  integrationGlobalPutSchema,
  integrationIdentitySchema,
  integrationInboundLinkSchema,
  integrationLinkSaveSchema,
  integrationReconcileSchema,
  integrationLinkPoliciesPutSchema,
  integrationOwnershipPutSchema,
  integrationReasonOnlySchema,
  integrationResolveSchema,
  integrationRevokeSchema,
  integrationRunNowSchema,
  integrationSilenceSchema,
  integrationSubscriptionSchema,
  integrationValueMapsPutSchema, connectorBody } from "./erp.schema";

const TICK_MS = 60_000;
type J = Record<string, unknown>;

/**
 * The Integration backend (migrations 9569-9579, docs/spec/erp-linkage.md). Every rule lives in the database doors; this service is the
 * transport: admin gates (admin.integrations), zod at the edge, If-Match on the versioned saves, the outbound sender (pinned https,
 * HMAC signature, delivery id), and the one-minute scheduler tick. Identity and subscription secrets are encrypted with the existing
 * key and shown once. A pull/reconciliation run executes through the one ERP sync engine (native SAP/Oracle
 * adapters and the generic REST pack, sealed secret, pinned https) and finishes with its named result,
 * never silently skipped.
 */
@Injectable()
export class ErpIntegrationService extends TickingJobService {

  constructor(
    db: DbService,
    dbDoor: DbDoorService,
    private readonly access: AccessService,
    private readonly runs: JobRunsService,
    private readonly erpSync: ErpSyncPort,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    super(db, dbDoor, "erp-integrations", config, TICK_MS);
  }

  private key(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw new Error("The encryption key is not configured.");
    return k;
  }

  private async door<T>(sql: Prisma.Sql): Promise<T> {
    const r = await this.db.tx.$queryRaw<{ j: T }[]>(sql);
    return r[0]!.j;
  }

  // ------------------------------------------------------------------ global settings

  /** GET /settings/integration/global */
  async globalGet() {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integrations_global_json() AS j`);
  }

  /** PUT /settings/integration/global */
  async globalPut(ifMatch: string | undefined, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationGlobalPutSchema, body);
    return this.door<J>(Prisma.sql`SELECT admin_save_integrations_global(${JSON.stringify(b.value)}::jsonb, ${b.reason}, ${parseIfMatch(ifMatch)}::int) AS j`);
  }

  // ------------------------------------------------------------------ links

  /** GET /settings/integration/links and GET /integration/links */
  /** GET /settings/integration/connectors: the one connector registry every connector registers in. */
  async connectors() {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_connectors_json() AS j`);
  }

  /** POST /settings/integration/connectors: register/update a connector (reason, If-Match, audited). */
  async registerConnector(ifMatch: string | undefined, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(connectorBody, body);
    return this.door<J>(Prisma.sql`SELECT admin_register_integration_connector(${b.kind}, ${b.label_en}, ${b.label_ar}, ${b.category}, ${JSON.stringify(b.capabilities)}::jsonb, ${b.settings_key ?? null}, ${b.owner_engine ?? null}, ${b.enabled ?? false}::boolean, ${b.reason}, ${ifMatch ? parseIfMatch(ifMatch) : null}::int) AS j`);
  }

  async links() {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_links_json() AS j`);
  }

  /** POST /settings/integration/links, PUT /settings/integration/links/:id */
  async saveLink(id: string | undefined, ifMatch: string | undefined, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationLinkSaveSchema, body);
    const { reason, circuit, ...payload } = b;
    const saved = await this.door<J>(Prisma.sql`SELECT admin_save_integration_link(${id ?? null}::uuid, ${JSON.stringify(payload)}::jsonb, ${reason}, ${id ? parseIfMatch(ifMatch) : null}::int) AS j`);
    if (circuit && typeof saved.id === "string") {
      // Circuit settings live on the link policies door (99994).
      const pol = await this.door<J>(Prisma.sql`SELECT integration_link_policies_json(${saved.id}::uuid) AS j`);
      await this.door<J>(Prisma.sql`SELECT admin_save_integration_link_policies(${saved.id}::uuid, ${JSON.stringify({ circuit })}::jsonb, ${reason}, ${Number(pol.version)}::int) AS j`);
    }
    return saved;
  }

  /** GET /integration/circuits: the breaker board (99994). */
  async circuits() {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_circuits_json() AS j`);
  }

  /** POST /integration/circuits/:key/reset: close one breaker (reason, audited). */
  async circuitReset(key: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationReasonOnlySchema, body);
    return this.door<J>(Prisma.sql`SELECT admin_integration_circuit_reset(${key}::text, ${b.reason}::text) AS j`);
  }

  /** POST /settings/integration/links/:id/archive */
  async archiveLink(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationArchiveSchema, body);
    return this.door<J>(Prisma.sql`SELECT admin_archive_integration_link(${id}::uuid, ${b.archived}::boolean, ${b.reason}) AS j`);
  }

  // ------------------------------------------------------------------ identities

  /** POST /settings/integration/identities: the token is shown once, in this answer only. */
  async addIdentity(body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationIdentitySchema, body);
    const token = `iit_${randomBytes(24).toString("hex")}`;
    const hash = createHash("sha256").update(token).digest("hex");
    const r = await this.door<J>(Prisma.sql`SELECT admin_save_integration_identity(NULL::uuid, ${b.link_id}::uuid, ${b.label}, ${b.prefixes ?? []}::text[], ${b.expires_at}::timestamptz, ${b.ip_allowlist ?? []}::text[], ${hash}, ${b.reason}) AS j`);
    return { ...r, token };
  }

  /** POST /settings/integration/identities/:id/revoke */
  async revokeIdentity(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationRevokeSchema, body);
    return this.door<J>(Prisma.sql`SELECT admin_revoke_integration_identity(${id}::uuid, ${b.reason}) AS j`);
  }

  /** GET /settings/integration/identities?link= (the list; tokens are never returned, only their metadata). */
  async identitiesList(linkId: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_identities_json(${linkId ?? null}::uuid) AS j`);
  }

  // ------------------------------------------------------------------ value maps

  /** GET /settings/integration/links/:id/value-maps (the whole set plus the link row_version the save takes as If-Match) */
  async valueMapsGet(linkId: string) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_value_maps_json(${linkId}::uuid) AS j`);
  }

  /** PUT /settings/integration/links/:id/value-maps (whole-set, If-Match on the link's row_version) */
  async saveValueMaps(linkId: string, ifMatch: string | undefined, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationValueMapsPutSchema, body);
    return this.door<J>(Prisma.sql`SELECT admin_save_integration_value_maps(${linkId}::uuid, ${JSON.stringify(b.rows)}::jsonb, ${b.reason}, ${parseIfMatch(ifMatch)}::int) AS j`);
  }

  // ------------------------------------------------------------------ subscriptions

  /** GET /settings/integration/subscriptions?link= */
  async subscriptions(linkId: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_subscriptions_json(${linkId ?? null}::uuid) AS j`);
  }

  /** POST /settings/integration/subscriptions, PUT /settings/integration/subscriptions/:id */
  async saveSubscription(id: string | undefined, ifMatch: string | undefined, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationSubscriptionSchema, body);
    const secretEnc = b.secret ? encryptSecret(this.key(), id ?? b.link_id, Buffer.from(b.secret, "utf8")) : null;
    return this.door<J>(Prisma.sql`SELECT admin_save_integration_subscription(${id ?? null}::uuid, ${b.link_id}::uuid, ${b.label}, ${b.target}, ${secretEnc}, ${b.events}::text[], ${b.active ?? null}::boolean, ${b.reason}, ${id ? parseIfMatch(ifMatch) : null}::int, ${b.masked_fields ?? null}::text[]) AS j`);
  }

  /** POST /settings/integration/subscriptions/:id/archive */
  async archiveSubscription(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationArchiveSchema, body);
    return this.door<J>(Prisma.sql`SELECT admin_archive_integration_subscription(${id}::uuid, ${b.archived}::boolean, ${b.reason}) AS j`);
  }

  // ------------------------------------------------------------------ EDI templates

  /** GET /settings/integration/templates */
  async ediTemplates() {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_edi_templates_json() AS j`);
  }

  /** POST /settings/integration/templates, PUT /settings/integration/templates/:id */
  async saveEdiTemplate(id: string | undefined, ifMatch: string | undefined, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationEdiTemplateSchema, body);
    return this.door<J>(Prisma.sql`SELECT admin_save_integration_edi_template(${id ?? null}::uuid, ${b.code}, ${b.label}, ${b.direction ?? null}, ${b.format ?? null}, ${JSON.stringify(b.spec ?? {})}::jsonb, ${b.enabled ?? null}::boolean, ${b.reason}, ${id ? parseIfMatch(ifMatch) : null}::int) AS j`);
  }

  /** POST /settings/integration/templates/:id/archive */
  async archiveEdiTemplate(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationArchiveSchema, body);
    return this.door<J>(Prisma.sql`SELECT admin_archive_integration_edi_template(${id}::uuid, ${b.archived}::boolean, ${b.reason}) AS j`);
  }

  // ------------------------------------------------------------------ inbound source link

  /** PUT /settings/integration/inbound-sources/:id/link */
  async saveInboundLink(sourceId: string, ifMatch: string | undefined, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationInboundLinkSchema, body);
    return this.door<J>(Prisma.sql`SELECT admin_save_inbound_source_link(${sourceId}::uuid, ${b.link_id}::uuid, ${b.match_mode}, ${b.match_key ?? null}, ${b.ops_enabled ?? null}::boolean, ${b.reason}, ${parseIfMatch(ifMatch)}::int) AS j`);
  }

  // ------------------------------------------------------------------ operations

  /** GET /integration/runs?link= */
  async runsList(linkId: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_runs_json(${linkId ?? null}::uuid, 100::int) AS j`);
  }

  /** POST /integration/links/:id/run-now */
  async runNow(linkId: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationRunNowSchema, body);
    return this.door<J>(Prisma.sql`SELECT admin_integration_run_now(${linkId}::uuid, ${b.kind}, ${b.reason}) AS j`);
  }

  /** GET /integration/journal?link= */
  async journal(linkId: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_journal_json(${linkId ?? null}::uuid, 200::int) AS j`);
  }

  /** GET /integration/dead-letter?link= */
  async deadLetter(linkId: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_deadletter_json(${linkId ?? null}::uuid, 200::int) AS j`);
  }

  /** POST /integration/deliveries/:id/requeue */
  async requeue(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationReasonOnlySchema, body);
    return this.door<J>(Prisma.sql`SELECT admin_integration_requeue(${id}::uuid, ${b.reason}) AS j`);
  }

  /** POST /integration/deliveries/:id/discard: the dead-letter row is closed without another attempt. */
  async discard(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationReasonOnlySchema, body);
    return this.door<J>(Prisma.sql`SELECT admin_integration_discard(${id}::uuid, ${b.reason}) AS j`);
  }

  /** POST /integration/outbox/:id/requeue: a dead outbox row is retried, its decision kept (9902). */
  async requeueOutbox(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationReasonOnlySchema, body);
    if (!/^[0-9]+$/.test(id)) throw new Error("integration outbox: not an id");
    return this.door<J>(Prisma.sql`SELECT admin_integration_outbox_requeue(${id}::bigint, ${b.reason}) AS j`);
  }

  /** POST /integration/links/:id/pause: scheduled runs of the link stop until it is saved enabled again. */
  async pauseLink(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationReasonOnlySchema, body);
    return this.door<J>(Prisma.sql`SELECT admin_pause_integration_link(${id}::uuid, ${b.reason}) AS j`);
  }

  /** POST /integration/links/:id/silence: health alerts for the link stay quiet until the timestamp. */
  async silenceLink(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationSilenceSchema, body);
    return this.door<J>(Prisma.sql`SELECT admin_silence_integration_link(${id}::uuid, ${b.until}::timestamptz, ${b.reason}) AS j`);
  }

  /** GET /integration/links/:id/policies and PUT (whole-set, If-Match on the link's row_version). */
  async linkPoliciesGet(id: string) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_link_policies_json(${id}::uuid) AS j`);
  }

  async linkPoliciesPut(id: string, ifMatch: string | undefined, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationLinkPoliciesPutSchema, body);
    const { reason, ...payload } = b;
    return this.door<J>(Prisma.sql`SELECT admin_save_integration_link_policies(${id}::uuid, ${JSON.stringify(payload)}::jsonb, ${reason}, ${parseIfMatch(ifMatch)}::int) AS j`);
  }

  /** GET /integration/reconciliation?link=&cursor= */
  async reconciliation(linkId: string | undefined, cursor: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_reconciliation_json(${linkId ?? null}::uuid, ${cursor ?? null}, 200::int) AS j`);
  }

  /** GET /integration/graph (G8): the register-link catalogue's ERP columns as nodes and edges. */
  async graph() {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_graph_json() AS j`);
  }

  /** GET /integration/ownership?register= and PUT (field.owner + owner_warn_on_edit). */
  async ownershipList(register: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_ownership_json(${register ?? null}) AS j`);
  }

  async ownershipPut(body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationOwnershipPutSchema, body);
    return this.door<J>(Prisma.sql`SELECT admin_save_integration_ownership(${b.register}, ${b.field}, ${b.owner}, ${b.owner_warn_on_edit}::boolean, ${b.reason}) AS j`);
  }

  /** GET /integration/conflicts?link=&state= */
  async conflicts(linkId: string | undefined, state: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_conflicts_json(${linkId ?? null}::uuid, ${state ?? null}, 200::int) AS j`);
  }

  /** POST /integration/conflicts/:id/resolve */
  async resolve(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationResolveSchema, body);
    return this.door<J>(Prisma.sql`SELECT admin_resolve_integration_conflict(${id}::uuid, ${b.resolution}, ${b.reason}) AS j`);
  }

  /** GET /integration/health and /integration/links/:id/health (with the credential-expiry radar). */
  async health(linkId?: string) {
    await this.access.requireAdmin("admin.integrations", "view");
    if (linkId) return this.door<J>(Prisma.sql`SELECT integration_link_health_json(${linkId}::uuid) AS j`);
    const [h, expiring] = await Promise.all([
      this.door<J>(Prisma.sql`SELECT integration_health_json() AS j`),
      this.door<J>(Prisma.sql`SELECT integration_credentials_expiring() AS j`),
    ]);
    return { ...h, expiring };
  }

  /** GET /integration/runs/:id/rollback-preview, POST /integration/runs/:id/rollback */
  async rollbackPreview(runId: string) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_rollback_preview(${runId}::uuid) AS j`);
  }

  async rollback(runId: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationReasonOnlySchema, body);
    return this.door<J>(Prisma.sql`SELECT admin_integration_rollback(${runId}::uuid, ${b.reason}) AS j`);
  }

  /** GET /integration/record-refs?link=&register= */
  async recordRefs(linkId: string | undefined, register: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_record_refs_json(${linkId ?? null}::uuid, ${register ?? null}, 200::int) AS j`);
  }

  /** GET /integration/records/:id/provenance */
  async provenance(recordId: string) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_provenance_json(${recordId}::uuid) AS j`);
  }

  /** GET /integration/attachments?link=&record= */
  async attachments(linkId: string | undefined, recordId: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>(Prisma.sql`SELECT integration_attachments_json(${linkId ?? null}::uuid, ${recordId ?? null}::uuid, 200::int) AS j`);
  }

  /** POST /integration/links/:id/reconcile: the caller hands the ERP snapshot; the DB compares and queues conflicts. */
  async reconcile(linkId: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationReconcileSchema, body);
    const run = await this.door<J>(Prisma.sql`SELECT admin_integration_run_now(${linkId}::uuid, 'reconciliation', ${b.reason}) AS j`);
    const result = await this.door<J>(Prisma.sql`SELECT integration_reconcile(${linkId}::uuid, ${b.register_key}, ${JSON.stringify(b.rows)}::jsonb, NULL::uuid) AS j`);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT integration_run_finish(${run.id}::uuid, 'ok', ${JSON.stringify(result)}::jsonb, NULL)`);
    return result;
  }

  // ------------------------------------------------------------------ feeds (token-facing)

  /** GET /integration/feeds/delta|tombstones - the caller's token scope is checked by the auth layer (integrations:read). */
  async feed(kind: "delta" | "tombstones", register: string | undefined, cursor: string | undefined, limit: string | undefined) {
    const cur = cursor && /^\d{1,15}$/.test(cursor) ? cursor : "0";
    const lim = limit && /^\d{1,4}$/.test(limit) ? limit : "500";
    const fn = kind === "delta" ? "integration_delta_feed" : "integration_tombstone_feed";
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(
      Prisma.sql`SELECT ${Prisma.raw(fn)}(${register ?? null}::text, ${cur}::bigint, ${lim}::int) AS j`);
    return r[0]!.j;
  }

  // ------------------------------------------------------------------ scheduler and sender

  /** The one-minute tick: due schedules, run execution, DLQ requeues, retries and purges are one database call; then the drain. */
  protected tick(): void {
    this.busy ??= this.tickInner().catch((e) => this.log.warn(`tick failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`))
      .finally(() => { this.busy = null; });
  }

  private async tickInner(): Promise<void> {
    const t = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext("integration_tick"));
      const r = await tx.$queryRaw<{ j: J }[]>`SELECT integration_tick() AS j`;
      return r[0]!.j;
    });
    const claimed = Array.isArray(t.claimed) ? (t.claimed as { id: string; link_id: string; kind: string }[]) : [];
    for (const run of claimed) await this.executeRun(run);
    await this.drain();
  }

  /** What a run does. push = the outbound drain; health = refresh the link's health snapshot; pull re-reads the ERP
   * item master through the one ERP sync engine (native SAP/Oracle or generic REST, sealed secret, pinned https,
   * field mapping and conflict policy from Settings) and applies it to the mirror; reconciliation is the same
   * certified read with the mirror conflict count as its result (register-snapshot reconciliation stays the admin
   * door POST /integration/links/:id/reconcile). A run finishes failed with the engine's named error, never skipped. */
  private async executeRun(run: { id: string; link_id: string; kind: string }): Promise<void> {
    try {
      if (run.kind === "push") {
        const out = await this.drain();
        await this.finish(run.id, "ok", { sent: out.sent, failed: out.failed, deferred: out.deferred }, null);
      } else if (run.kind === "health") {
        const h = await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext("integration_health"));
          const r = await tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT integration_link_health_json(${run.link_id}::uuid) AS j`);
          return r[0]!.j;
        });
        await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext("integration_health"));
          await tx.$queryRaw(Prisma.sql`SELECT integration_link_health_store(${run.link_id}::uuid, ${JSON.stringify(h)}::jsonb) AS stored`);
        });
        await this.finish(run.id, "ok", { health: true }, null);
      } else if (run.kind === "pull" || run.kind === "reconciliation") {
        const r = await this.erpSync.sync(true, true);
        if (r.error) {
          await this.finish(run.id, "failed",
            { fetched: r.fetched, stored: r.stored, skipped: r.skipped, conflicts: r.conflicts }, r.error);
        } else {
          await this.finish(run.id, "ok",
            { fetched: r.fetched, stored: r.stored, skipped: r.skipped, conflicts: r.conflicts,
              provider: r.provider, protocol: r.protocol }, null);
        }
      } else {
        await this.finish(run.id, "failed", {}, `unknown_run_kind:${run.kind}`);
      }
    } catch (e) {
      await this.finish(run.id, "failed", {}, e instanceof Error ? e.message.split("\n")[0] ?? "error" : "error");
    }
  }

  private async finish(id: string, status: string, counts: J, error: string | null): Promise<void> {
    await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext("integration_run"));
      await tx.$queryRaw(Prisma.sql`SELECT integration_run_finish(${id}::uuid, ${status}, ${JSON.stringify(counts)}::jsonb, ${error})`);
    });
  }

  /** The outbound drain: claim, fan out the outbox, deliver pinned-https with the HMAC signature, mark per the retry policy. */
  private async drain(): Promise<{ claimed: number; sent: number; failed: number; deferred: number }> {
    const out = { claimed: 0, sent: 0, failed: 0, deferred: 0 };
    // Fan out unprocessed outbox rows first (idempotent per link+subscription+outbox).
    const due = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext("integration_fanout"));
      return tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id::text AS id FROM integration_outbox_claim(50::int)`);
    });
    const done: string[] = [];
    for (const row of due) {
      try {
        await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext("integration_fanout"));
          await tx.$queryRaw(Prisma.sql`SELECT integration_outbound_fanout(${row.id}::bigint)`);
        });
        done.push(row.id);
      } catch (e) {
        // The failure is recorded on the row itself (attempts, last_error, backoff, dead-letter at the cap),
        // never only in this log: a poison row parks visibly instead of being reclaimed forever (9902).
        const msg = e instanceof Error ? e.message.split("\n")[0] : "unknown";
        this.log.warn(`fanout of outbox ${row.id} failed: ${msg}`);
        try {
          await this.db.client.$transaction(async (tx) => {
            await applyContext(tx, jobContext("integration_fanout"));
            await tx.$queryRaw(Prisma.sql`SELECT integration_outbox_fail(${row.id}::bigint, ${msg}::text)`);
          });
        } catch (e2) {
          this.log.warn(`outbox fail record for ${row.id} failed: ${e2 instanceof Error ? e2.message.split("\n")[0] : "unknown"}`);
        }
      }
    }
    if (done.length > 0) {
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("integration_fanout"));
        await tx.$queryRaw(Prisma.sql`SELECT integration_outbox_done(${done.map(Number)}::bigint[])`);
      });
    }
    let claimed: { id: string; link_id: string; target: string | null; secret_enc: string | null; payload: unknown; attempts: number; retry: { max_attempts?: number } | null }[];
    try {
      claimed = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("integration_send"));
        return tx.$queryRaw<typeof claimed>(Prisma.sql`SELECT id::text AS id, link_id::text AS link_id, target, secret_enc, payload, attempts, retry FROM integration_outbound_claim(10::int)`);
      });
    } catch (e) {
      this.log.warn(`integration claim failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
      return out;
    }
    if (claimed.length === 0) return out;
    out.claimed = claimed.length;
    const run = await this.runs.start("integration_send");
    const cfgByLink = new Map<string, J>();
    for (const d of claimed) {
      // Circuit breaker per link (99994): open = defer, no attempt burned.
      let cfg = cfgByLink.get(d.link_id);
      if (!cfg) {
        cfg = await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext("integration_send"));
          const rows = await tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT integration_link_circuit_cfg(${d.link_id}::uuid) AS j`);
          return rows[0]!.j;
        }).catch(() => ({} as J));
        cfgByLink.set(d.link_id, cfg);
      }
      const gate = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("integration_send"));
        const rows = await tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT integration_circuit_allow(${"erp:" + d.link_id}::text, ${JSON.stringify(cfg)}::jsonb) AS j`);
        return rows[0]!.j;
      }).catch(() => ({ allowed: true } as J));
      if (gate.allowed !== true) {
        await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext("integration_send"));
          await tx.$queryRaw(Prisma.sql`SELECT integration_circuit_defer('erp'::text, ${d.id}::uuid, ${Number(gate.retry_after_seconds ?? 60)}::int) AS j`);
        }).catch((e) => this.log.warn(`circuit defer failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`));
        out.deferred++;
        continue;
      }
      const r = await this.post(d);
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("integration_send"));
        await tx.$queryRaw(Prisma.sql`SELECT integration_circuit_record(${"erp:" + d.link_id}::text, ${JSON.stringify(cfg)}::jsonb, ${r.ok}::boolean, ${r.error}::text) AS j`);
      }).catch((e) => this.log.warn(`circuit record failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`));
      try {
        await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext("integration_send"));
          await tx.$queryRaw(Prisma.sql`SELECT integration_outbound_mark(${d.id}::uuid, ${r.ok}::boolean, ${r.http}::int, ${r.error}::text)`);
        });
      } catch (e) {
        this.log.warn(`integration mark failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
      }
      if (r.ok) out.sent++;
      else out.failed++;
    }
    await this.runs.finish(run, out.failed > 0 && out.sent === 0 ? "failed" : "ok", out.claimed, out.failed > 0 ? `${out.failed} delivery(s) not delivered` : null, { sent: out.sent, failed: out.failed, deferred: out.deferred, circuit_open: out.deferred });
    return out;
  }

  /** One attempt. Never throws. The delivery id is in the payload envelope (the receiver's idempotency key). */
  private async post(d: { id: string; target: string | null; secret_enc: string | null; payload: unknown }): Promise<{ ok: boolean; http: number | null; error: string | null }> {
    try {
      if (!d.target) return { ok: false, http: null, error: "no_target" };
      // INT-04: an admin-approved private destination row (Settings > Security)
      // opens exactly that on-premise ERP host/CIDR; otherwise public-only.
      const pd = await this.db.client.$queryRaw<{ value: unknown }[]>(
        Prisma.sql`SELECT value FROM settings WHERE key = 'security.private_destinations'`)
        .catch(() => [] as { value: unknown }[]);
      const transport = privateDestinationTransport(pd[0]?.value, d.target, "erp", new Date(),
        (enc) => { try { return makeVault(this.config.fileEnc).decrypt("security.private_destination_mtls", enc); } catch { return null; } });
      const resolved = await resolveWebhookUrl(d.target, transport);
      if ("error" in resolved) return { ok: false, http: null, error: resolved.error };
      const body = JSON.stringify(d.payload);
      const headers: Record<string, string> = { "content-type": "application/json", "x-delivery-id": d.id };
      if (d.secret_enc) {
        const secret = decryptSecret(this.key(), d.id, d.secret_enc).toString("utf8");
        const ts = String(Math.floor(Date.now() / 1000));
        headers["x-integration-timestamp"] = ts;
        headers["x-integration-signature"] = `sha256=${signPayload(secret, ts, body)}`;
      }
      const status = await requestPinnedHttps(resolved.target, { method: "POST", headers, body, ca: transport?.ca, mtls: transport?.mtls });
      return status >= 200 && status < 300 ? { ok: true, http: status, error: null } : { ok: false, http: status, error: `HTTP ${status}` };
    } catch (e) {
      return { ok: false, http: null, error: e instanceof Error ? e.message.split("\n")[0] ?? "error" : "error" };
    }
  }
}
