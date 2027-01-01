import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { createHash, randomBytes } from "node:crypto";
import { AccessService } from "../access/access.service";
import { decryptSecret, encryptSecret, parseEncKey } from "../auth/totp";
import { parseIfMatch } from "../common/etag";
import { parse } from "../common/zod";
import { APP_CONFIG, AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { applyContext, jobContext } from "../logs/context";
import { JobRunsService } from "../logs/job-runs.service";
import { requestPinnedHttps, resolveWebhookUrl, signPayload } from "./outbound.service";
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
  integrationValueMapsPutSchema,
} from "./erp.schema";

const TICK_MS = 60_000;
type J = Record<string, unknown>;

/**
 * The Integration backend (migrations 9569-9579, docs/spec/erp-linkage.md). Every rule lives in the database doors; this service is the
 * transport: admin gates (admin.integrations), zod at the edge, If-Match on the versioned saves, the outbound sender (pinned https,
 * HMAC signature, delivery id), and the one-minute scheduler tick. Identity and subscription secrets are encrypted with the existing
 * key and shown once. Certified per-ERP connector packs ship later as data; a pull/reconciliation run without a certified connector is
 * finished failed with connector_not_certified, never silently skipped.
 */
@Injectable()
export class ErpIntegrationService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("erp-integrations");
  private timer: NodeJS.Timeout | undefined;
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
    if (this.busy) await this.busy.catch((err: unknown) => { console.warn('[p1] erp.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
  }

  private key(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw new Error("The encryption key is not configured.");
    return k;
  }

  // ADR 0003 bans $queryRawUnsafe: rebuild the parameterised call as a tagged $queryRaw.
  // Every door passes its $1..$n placeholders in order, so splitting the SQL on them
  // gives the literal fragments Prisma.sql interleaves with the args.
  private async door<T>(sql: string, ...args: unknown[]): Promise<T> {
    const parts = sql.split(/\$\d+/);
    if (parts.length !== args.length + 1) throw new Error(`door: ${args.length} args for ${parts.length - 1} placeholders`);
    const strings = Object.assign(parts, { raw: parts }) as unknown as TemplateStringsArray;
    const r = (await this.db.tx.$queryRaw(Prisma.sql(strings, ...args))) as { j: T }[];
    return r[0]!.j;
  }

  // ------------------------------------------------------------------ global settings

  /** GET /settings/integration/global */
  async globalGet() {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>("SELECT integrations_global_json() AS j");
  }

  /** PUT /settings/integration/global */
  async globalPut(ifMatch: string | undefined, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationGlobalPutSchema, body);
    return this.door<J>("SELECT admin_save_integrations_global($1::jsonb, $2, $3::int) AS j", JSON.stringify(b.value), b.reason, parseIfMatch(ifMatch));
  }

  // ------------------------------------------------------------------ links

  /** GET /settings/integration/links and GET /integration/links */
  async links() {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>("SELECT integration_links_json() AS j");
  }

  /** POST /settings/integration/links, PUT /settings/integration/links/:id */
  async saveLink(id: string | undefined, ifMatch: string | undefined, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationLinkSaveSchema, body);
    const { reason, ...payload } = b;
    return this.door<J>("SELECT admin_save_integration_link($1::uuid, $2::jsonb, $3, $4::int) AS j",
      id ?? null, JSON.stringify(payload), reason, id ? parseIfMatch(ifMatch) : null);
  }

  /** POST /settings/integration/links/:id/archive */
  async archiveLink(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationArchiveSchema, body);
    return this.door<J>("SELECT admin_archive_integration_link($1::uuid, $2::boolean, $3) AS j", id, b.archived, b.reason);
  }

  // ------------------------------------------------------------------ identities

  /** POST /settings/integration/identities: the token is shown once, in this answer only. */
  async addIdentity(body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationIdentitySchema, body);
    const token = `iit_${randomBytes(24).toString("hex")}`;
    const hash = createHash("sha256").update(token).digest("hex");
    const r = await this.door<J>(
      "SELECT admin_save_integration_identity(NULL::uuid, $1::uuid, $2, $3::text[], $4::timestamptz, $5::text[], $6, $7) AS j",
      b.link_id, b.label, b.prefixes ?? [], b.expires_at, b.ip_allowlist ?? [], hash, b.reason);
    return { ...r, token };
  }

  /** POST /settings/integration/identities/:id/revoke */
  async revokeIdentity(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationRevokeSchema, body);
    return this.door<J>("SELECT admin_revoke_integration_identity($1::uuid, $2) AS j", id, b.reason);
  }

  /** GET /settings/integration/identities?link= (the list; tokens are never returned, only their metadata). */
  async identitiesList(linkId: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>("SELECT integration_identities_json($1::uuid) AS j", linkId ?? null);
  }

  // ------------------------------------------------------------------ value maps

  /** PUT /settings/integration/links/:id/value-maps (whole-set, If-Match on the link's row_version) */
  async saveValueMaps(linkId: string, ifMatch: string | undefined, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationValueMapsPutSchema, body);
    return this.door<J>("SELECT admin_save_integration_value_maps($1::uuid, $2::jsonb, $3, $4::int) AS j",
      linkId, JSON.stringify(b.rows), b.reason, parseIfMatch(ifMatch));
  }

  // ------------------------------------------------------------------ subscriptions

  /** GET /settings/integration/subscriptions?link= */
  async subscriptions(linkId: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>("SELECT integration_subscriptions_json($1::uuid) AS j", linkId ?? null);
  }

  /** POST /settings/integration/subscriptions, PUT /settings/integration/subscriptions/:id */
  async saveSubscription(id: string | undefined, ifMatch: string | undefined, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationSubscriptionSchema, body);
    const secretEnc = b.secret ? encryptSecret(this.key(), id ?? b.link_id, Buffer.from(b.secret, "utf8")) : null;
    return this.door<J>(
      "SELECT admin_save_integration_subscription($1::uuid, $2::uuid, $3, $4, $5, $6::text[], $7::boolean, $8, $9::int, $10::text[]) AS j",
      id ?? null, b.link_id, b.label, b.target, secretEnc, b.events, b.active ?? null, b.reason, id ? parseIfMatch(ifMatch) : null, b.masked_fields ?? null);
  }

  /** POST /settings/integration/subscriptions/:id/archive */
  async archiveSubscription(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationArchiveSchema, body);
    return this.door<J>("SELECT admin_archive_integration_subscription($1::uuid, $2::boolean, $3) AS j", id, b.archived, b.reason);
  }

  // ------------------------------------------------------------------ EDI templates

  /** GET /settings/integration/templates */
  async ediTemplates() {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>("SELECT integration_edi_templates_json() AS j");
  }

  /** POST /settings/integration/templates, PUT /settings/integration/templates/:id */
  async saveEdiTemplate(id: string | undefined, ifMatch: string | undefined, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationEdiTemplateSchema, body);
    return this.door<J>(
      "SELECT admin_save_integration_edi_template($1::uuid, $2, $3, $4, $5, $6::jsonb, $7::boolean, $8, $9::int) AS j",
      id ?? null, b.code, b.label, b.direction ?? null, b.format ?? null, JSON.stringify(b.spec ?? {}), b.enabled ?? null, b.reason, id ? parseIfMatch(ifMatch) : null);
  }

  /** POST /settings/integration/templates/:id/archive */
  async archiveEdiTemplate(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationArchiveSchema, body);
    return this.door<J>("SELECT admin_archive_integration_edi_template($1::uuid, $2::boolean, $3) AS j", id, b.archived, b.reason);
  }

  // ------------------------------------------------------------------ inbound source link

  /** PUT /settings/integration/inbound-sources/:id/link */
  async saveInboundLink(sourceId: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationInboundLinkSchema, body);
    return this.door<J>("SELECT admin_save_inbound_source_link($1::uuid, $2::uuid, $3, $4, $5::boolean, $6) AS j",
      sourceId, b.link_id, b.match_mode, b.match_key ?? null, b.ops_enabled ?? null, b.reason);
  }

  // ------------------------------------------------------------------ operations

  /** GET /integration/runs?link= */
  async runsList(linkId: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>("SELECT integration_runs_json($1::uuid, 100::int) AS j", linkId ?? null);
  }

  /** POST /integration/links/:id/run-now */
  async runNow(linkId: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationRunNowSchema, body);
    return this.door<J>("SELECT admin_integration_run_now($1::uuid, $2, $3) AS j", linkId, b.kind, b.reason);
  }

  /** GET /integration/journal?link= */
  async journal(linkId: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>("SELECT integration_journal_json($1::uuid, 200::int) AS j", linkId ?? null);
  }

  /** GET /integration/dead-letter?link= */
  async deadLetter(linkId: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>("SELECT integration_deadletter_json($1::uuid, 200::int) AS j", linkId ?? null);
  }

  /** POST /integration/deliveries/:id/requeue */
  async requeue(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationReasonOnlySchema, body);
    return this.door<J>("SELECT admin_integration_requeue($1::uuid, $2) AS j", id, b.reason);
  }

  /** POST /integration/deliveries/:id/discard: the dead-letter row is closed without another attempt. */
  async discard(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationReasonOnlySchema, body);
    return this.door<J>("SELECT admin_integration_discard($1::uuid, $2) AS j", id, b.reason);
  }

  /** POST /integration/links/:id/pause: scheduled runs of the link stop until it is saved enabled again. */
  async pauseLink(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationReasonOnlySchema, body);
    return this.door<J>("SELECT admin_pause_integration_link($1::uuid, $2) AS j", id, b.reason);
  }

  /** POST /integration/links/:id/silence: health alerts for the link stay quiet until the timestamp. */
  async silenceLink(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationSilenceSchema, body);
    return this.door<J>("SELECT admin_silence_integration_link($1::uuid, $2::timestamptz, $3) AS j", id, b.until, b.reason);
  }

  /** GET /integration/links/:id/policies and PUT (whole-set, If-Match on the link's row_version). */
  async linkPoliciesGet(id: string) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>("SELECT integration_link_policies_json($1::uuid) AS j", id);
  }

  async linkPoliciesPut(id: string, ifMatch: string | undefined, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationLinkPoliciesPutSchema, body);
    const { reason, ...payload } = b;
    return this.door<J>("SELECT admin_save_integration_link_policies($1::uuid, $2::jsonb, $3, $4::int) AS j",
      id, JSON.stringify(payload), reason, parseIfMatch(ifMatch));
  }

  /** GET /integration/reconciliation?link=&cursor= */
  async reconciliation(linkId: string | undefined, cursor: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>("SELECT integration_reconciliation_json($1::uuid, $2, 200::int) AS j", linkId ?? null, cursor ?? null);
  }

  /** GET /integration/graph (G8): the register-link catalogue's ERP columns as nodes and edges. */
  async graph() {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>("SELECT integration_graph_json() AS j");
  }

  /** GET /integration/ownership?register= and PUT (field.owner + owner_warn_on_edit). */
  async ownershipList(register: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>("SELECT integration_ownership_json($1) AS j", register ?? null);
  }

  async ownershipPut(body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationOwnershipPutSchema, body);
    return this.door<J>("SELECT admin_save_integration_ownership($1, $2, $3, $4::boolean, $5) AS j",
      b.register, b.field, b.owner, b.owner_warn_on_edit, b.reason);
  }

  /** GET /integration/conflicts?link=&state= */
  async conflicts(linkId: string | undefined, state: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>("SELECT integration_conflicts_json($1::uuid, $2, 200::int) AS j", linkId ?? null, state ?? null);
  }

  /** POST /integration/conflicts/:id/resolve */
  async resolve(id: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationResolveSchema, body);
    return this.door<J>("SELECT admin_resolve_integration_conflict($1::uuid, $2, $3) AS j", id, b.resolution, b.reason);
  }

  /** GET /integration/health and /integration/links/:id/health (with the credential-expiry radar). */
  async health(linkId?: string) {
    await this.access.requireAdmin("admin.integrations", "view");
    if (linkId) return this.door<J>("SELECT integration_link_health_json($1::uuid) AS j", linkId);
    const [h, expiring] = await Promise.all([
      this.door<J>("SELECT integration_health_json() AS j"),
      this.door<J>("SELECT integration_credentials_expiring() AS j"),
    ]);
    return { ...h, expiring };
  }

  /** GET /integration/runs/:id/rollback-preview, POST /integration/runs/:id/rollback */
  async rollbackPreview(runId: string) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>("SELECT integration_rollback_preview($1::uuid) AS j", runId);
  }

  async rollback(runId: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationReasonOnlySchema, body);
    return this.door<J>("SELECT admin_integration_rollback($1::uuid, $2) AS j", runId, b.reason);
  }

  /** GET /integration/record-refs?link=&register= */
  async recordRefs(linkId: string | undefined, register: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>("SELECT integration_record_refs_json($1::uuid, $2, 200::int) AS j", linkId ?? null, register ?? null);
  }

  /** GET /integration/records/:id/provenance */
  async provenance(recordId: string) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>("SELECT integration_provenance_json($1::uuid) AS j", recordId);
  }

  /** GET /integration/attachments?link=&record= */
  async attachments(linkId: string | undefined, recordId: string | undefined) {
    await this.access.requireAdmin("admin.integrations", "view");
    return this.door<J>("SELECT integration_attachments_json($1::uuid, $2::uuid, 200::int) AS j", linkId ?? null, recordId ?? null);
  }

  /** POST /integration/links/:id/reconcile: the caller hands the ERP snapshot; the DB compares and queues conflicts. */
  async reconcile(linkId: string, body: unknown) {
    await this.access.requireAdmin("admin.integrations", "edit");
    const b = parse(integrationReconcileSchema, body);
    const run = await this.door<{ id: string }>("SELECT admin_integration_run_now($1::uuid, 'reconciliation', $2) AS j", linkId, b.reason);
    const result = await this.door<J>("SELECT integration_reconcile($1::uuid, $2, $3::jsonb, NULL::uuid) AS j", linkId, b.register_key, JSON.stringify(b.rows));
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
  private tick(): void {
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

  /** What a run does. push = the outbound drain; health = refresh the link's health snapshot; pull and reconciliation wait for a
   * certified connector pack (they ship as data later) and are finished failed with connector_not_certified, loudly, never skipped. */
  private async executeRun(run: { id: string; link_id: string; kind: string }): Promise<void> {
    try {
      if (run.kind === "push") {
        const out = await this.drain();
        await this.finish(run.id, "ok", { sent: out.sent, failed: out.failed }, null);
      } else if (run.kind === "health") {
        const h = await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext("integration_health"));
          const r = await tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT integration_link_health_json(${run.link_id}::uuid) AS j`);
          return r[0]!.j;
        });
        await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext("integration_health"));
          await tx.$queryRaw(Prisma.sql`UPDATE integration_links SET health = ${JSON.stringify(h)}::jsonb, updated_at = now() WHERE id = ${run.link_id}::uuid`);
        });
        await this.finish(run.id, "ok", { health: true }, null);
      } else {
        await this.finish(run.id, "failed", {}, "connector_not_certified");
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
  private async drain(): Promise<{ claimed: number; sent: number; failed: number }> {
    const out = { claimed: 0, sent: 0, failed: 0 };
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
        this.log.warn(`fanout of outbox ${row.id} failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
      }
    }
    if (done.length > 0) {
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("integration_fanout"));
        await tx.$queryRaw(Prisma.sql`SELECT integration_outbox_done(${done.map(Number)}::bigint[])`);
      });
    }
    let claimed: { id: string; link_id: string; target: string | null; secret_enc: string | null; payload: unknown; attempts: number }[];
    try {
      claimed = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("integration_send"));
        return tx.$queryRaw<typeof claimed>(Prisma.sql`SELECT id::text AS id, link_id::text AS link_id, target, secret_enc, payload, attempts FROM integration_outbound_claim(10::int)`);
      });
    } catch (e) {
      this.log.warn(`integration claim failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
      return out;
    }
    if (claimed.length === 0) return out;
    out.claimed = claimed.length;
    const run = await this.runs.start("integration_send");
    for (const d of claimed) {
      const r = await this.post(d);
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
    await this.runs.finish(run, out.failed > 0 && out.sent === 0 ? "failed" : "ok", out.claimed, out.failed > 0 ? `${out.failed} delivery(s) not delivered` : null, { sent: out.sent, failed: out.failed });
    return out;
  }

  /** One attempt. Never throws. The delivery id is in the payload envelope (the receiver's idempotency key). */
  private async post(d: { id: string; target: string | null; secret_enc: string | null; payload: unknown }): Promise<{ ok: boolean; http: number | null; error: string | null }> {
    try {
      if (!d.target) return { ok: false, http: null, error: "no_target" };
      const resolved = await resolveWebhookUrl(d.target);
      if ("error" in resolved) return { ok: false, http: null, error: resolved.error };
      const body = JSON.stringify(d.payload);
      const headers: Record<string, string> = { "content-type": "application/json", "x-delivery-id": d.id };
      if (d.secret_enc) {
        const secret = decryptSecret(this.key(), d.id, d.secret_enc).toString("utf8");
        const ts = String(Math.floor(Date.now() / 1000));
        headers["x-integration-timestamp"] = ts;
        headers["x-integration-signature"] = `sha256=${signPayload(secret, ts, body)}`;
      }
      const status = await requestPinnedHttps(resolved.target, { method: "POST", headers, body });
      return status >= 200 && status < 300 ? { ok: true, http: status, error: null } : { ok: false, http: status, error: `HTTP ${status}` };
    } catch (e) {
      return { ok: false, http: null, error: e instanceof Error ? e.message.split("\n")[0] ?? "error" : "error" };
    }
  }
}

