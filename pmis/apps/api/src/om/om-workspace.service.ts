import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { parseIfMatch } from "../common/etag";
import { ProblemException } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import { DbCallService } from "../db/db-call.service";
import { OM_READINESS_ACTIONS, OM_SHARE_KINDS, OM_STAGES, checkinValid } from "./om-workspace.rules";
import { omLifecycleTransitionSchema, omSiteIdSchema } from "./om-workspace.schema";

const transitionBody = z.object({
  site_id: uuidSchema,
  to_stage: z.enum(OM_STAGES),
  reason: z.string().trim().min(3).max(1000),
  payload: z.object({
    discipline: z.enum(["grid_power", "optical_fiber"]).optional(),
    spare_status: z.enum(["available", "reserved", "missing"]).nullish(),
    spare_ref: z.string().trim().min(1).max(200).nullish(),
    fault_ref: z.string().trim().min(1).max(200).nullish(),
    customer_site_ref: z.string().trim().min(1).max(200).nullish(),
    sub_wo_ref: z.string().trim().min(1).max(200).nullish(),
    evidence_ref: z.string().trim().min(1).max(500).nullish(),
    retention_percent: z.number().gt(0).max(100).nullish(),
  }).strict().default({}),
}).strict();

const escalateBody = z.object({
  site_id: uuidSchema,
  direction: z.enum(["out", "in"]),
  committee_id: uuidSchema.nullish(),
  reason: z.string().trim().min(3).max(1000),
  payload: z.record(z.string(), z.unknown()).default({}),
}).strict();

const checkinBody = z.object({
  site_id: uuidSchema,
  qr_token_ref: z.string().min(8).max(200).nullish(),
  latitude: z.number().min(-90).max(90).nullish(),
  longitude: z.number().min(-180).max(180).nullish(),
  source: z.enum(["web", "mobile", "offline"]).default("mobile"),
  work_ref: z.string().trim().min(1).max(200).nullish(),
}).strict();

const putSettings = z.object({
  reason: z.string().trim().min(3).max(1000),
  enabled: z.boolean(),
  hypercare_days: z.number().int().min(1).max(365),
  share_max_days: z.number().int().min(1).max(365),
  mobile_delta_max: z.number().int().min(1).max(5000),
  ai: z.object({ can_execute: z.literal(false) }).strict(),
}).strict();
const switchBody = z.object({ project_id: uuidSchema }).strict();
const siteHubQuery = z.object({ project_id: uuidSchema, site_id: uuidSchema }).strict();
const deltaQuery = z.object({
  project_id: uuidSchema,
  device_ref: z.string().trim().min(1).max(200),
  since: z.string().datetime().optional(),
}).strict();
const ackBody = z.object({
  project_id: uuidSchema,
  device_ref: z.string().trim().min(1).max(200),
  acked_until: z.string().datetime(),
}).strict();
const shareCreate = z.object({
  project_id: uuidSchema,
  resource_kind: z.enum(OM_SHARE_KINDS),
  resource_id: uuidSchema,
  shared_with: uuidSchema,
  days: z.number().int().min(1).max(365).default(30),
}).strict();
const projectOnly = z.object({ project_id: uuidSchema }).strict();
const readinessCreate = z.object({
  project_id: uuidSchema,
  site_id: uuidSchema.nullish(),
  contractor_record_id: uuidSchema.nullish(),
  custody_holder_id: uuidSchema.nullish(),
  gate_kind: z.enum(["operational_readiness", "go_no_go", "hypercare"]).default("operational_readiness"),
  checklist: z.array(z.object({
    key: z.string().trim().min(1).max(100),
    label: z.string().trim().min(1).max(300),
    passed: z.boolean(),
  }).strict()).max(200).default([]),
}).strict();
const readinessDecide = z.object({
  action: z.enum(OM_READINESS_ACTIONS),
  reason: z.string().trim().min(3).max(1000).nullish(),
}).strict();

type Json = Record<string, unknown>;

/** The settings view alone (999744): config fields, never the dashboard. */
function settingsView(r: Json): Json {
  const keys = [
    "version", "enabled", "hypercare_days", "share_max_days", "mobile_delta_max",
    "dlp_months", "retention_percent", "qr_checkin_required",
    "share_via_existing_share_links", "require_spare_at_pac",
    "require_customer_site_for_fault", "customer_links_enabled",
    "ask_can_execute", "ask_external_blocked", "ai", "updated_at", "updated_by",
  ];
  return Object.fromEntries(keys.filter((k) => k in r).map((k) => [k, r[k]]));
}

/**
 * O&M workspace (migrations 999744-999746; #4478/#4479 folded into #4476).
 * Off by default (om.workspace + dashboard.om_workspace, one normalised
 * config in the database). The database doors decide everything: the
 * setting guard, actor/region/project checks, external block, lifecycle
 * gates, audit and the one Outbox. This service only validates shapes and
 * merges the two dashboard reads into one response. No parallel surface:
 * the Dashboard engine, Site Hub (scope=om), registers, QR labels,
 * dashboard share links, the customer portal and steering_committees are
 * read where they already live.
 */
@Injectable()
export class OmWorkspaceService {
  constructor(
    private readonly db: DbCallService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private door<T>(sql: Prisma.Sql): Promise<T> {
    return this.db.result<T>(sql);
  }

  /**
   * GET /dashboard/om-workspace: one union read. om_workspace_json() carries
   * the switcher/role routing, stage counts, Site Hub/mobile/QR routes and
   * om.* settings visibility; om_workspace_json(regions) carries the
   * permission-shaped workspaces, register counts, site rows, customer
   * links and settings visibility. A caller with no dashboard regions gets
   * the empty fence for the second read, never other regions' data.
   */
  async view(_auth: AuthContext): Promise<Json> {
    let regions: number[] | null;
    try {
      regions = await this.access.requireRegions("dashboard", "view");
    } catch (e) {
      if (e instanceof ProblemException && e.getStatus() === 403) regions = [];
      else throw e;
    }
    const base = await this.door<Json>(Prisma.sql`SELECT om_workspace_json() AS r`);
    const dash = await this.db.json<Json>(
      Prisma.sql`SELECT om_workspace_json(${regions}::integer[]) AS j`);
    const baseDash = (base.dashboard ?? {}) as Json;
    const dashDash = (dash.dashboard ?? {}) as Json;
    return {
      ...base,
      enabled: base.enabled,
      settings: dash.settings,
      settings_list: base.settings,
      cfg: base.cfg,
      external: dash.external,
      workspaces: dash.workspaces,
      default_workspace: dash.default_workspace,
      role_default_workspace: base.default_workspace,
      dashboard: { ...baseDash, ...dashDash, stage_counts: baseDash.stage_counts },
      customer_links: dash.customer_links,
      ask: dash.ask,
      settings_visibility: dash.settings_visibility,
    };
  }

  /** One lifecycle step (999749 door). */
  transition(raw: unknown) {
    const b = parse(transitionBody, raw);
    return this.door<Json>(Prisma.sql`
      SELECT om_workspace_transition(${b.site_id}::uuid, ${b.to_stage}::text,
        ${JSON.stringify(b.payload)}::jsonb, ${b.reason}::text) AS r`);
  }

  /** One lifecycle step (999746 door, owning-register-module gated). */
  async lifecycle(auth: AuthContext, siteId: string, raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    const id = parse(omSiteIdSchema, siteId);
    const b = parse(omLifecycleTransitionSchema, raw);
    const { to_stage, reason, ...payload } = b;
    return this.db.call(
      auth,
      Prisma.sql`SELECT om_lifecycle_transition(${id}::uuid, ${to_stage}::text,
        ${JSON.stringify(payload)}::jsonb, ${reason}::text) AS r`,
    );
  }

  /** Steering/authority escalation out, and the authority answer back in. */
  escalate(raw: unknown) {
    const b = parse(escalateBody, raw);
    return this.door<Json>(Prisma.sql`
      SELECT om_workspace_escalate(${b.site_id}::uuid, ${b.direction}::text,
        ${b.committee_id ?? null}::uuid, ${JSON.stringify(b.payload)}::jsonb,
        ${b.reason}::text) AS r`);
  }

  /** QR/mobile field check-in; the token reference is never returned. */
  checkin(raw: unknown) {
    const b = parse(checkinBody, raw);
    if (!checkinValid({
      qr_token_ref: b.qr_token_ref ?? null,
      latitude: b.latitude ?? null,
      longitude: b.longitude ?? null,
    }, false)) {
      // Shape refusal only; whether QR is required is the setting's call,
      // re-checked by the database door.
      throw new ProblemException(422, "validation_failed", { detail: "Invalid check-in coordinates." });
    }
    return this.door<Json>(Prisma.sql`
      SELECT om_field_checkin(${b.site_id}::uuid, ${b.qr_token_ref ?? null}::text,
        ${b.latitude ?? null}::numeric, ${b.longitude ?? null}::numeric,
        ${b.source}::text, ${b.work_ref ?? null}::text) AS r`);
  }

  async settings(): Promise<Json> {
    return settingsView(await this.door<Json>(Prisma.sql`SELECT om_workspace_json() AS r`));
  }

  async putSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, "action_forbidden", {
        detail: "Only a System Admin sets O&M workspace.",
      });
    }
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSettings, raw);
    const { reason, ...cfg } = b;
    return settingsView(await this.door<Json>(Prisma.sql`
      SELECT admin_save_om_workspace(${JSON.stringify(cfg)}::jsonb, ${reason}::text, ${version}::int) AS r`));
  }

  async workspaceList() {
    return this.door<Json>(Prisma.sql`SELECT om_workspace_list() AS r`);
  }

  async workspaceSwitch(raw: unknown) {
    const b = parse(switchBody, raw);
    return this.door<Json>(Prisma.sql`
      SELECT om_workspace_switch(${b.project_id}::uuid) AS r`);
  }

  async siteHub(query: unknown) {
    const q = parse(siteHubQuery, query);
    return this.door<Json>(Prisma.sql`
      SELECT om_site_hub(${q.project_id}::uuid, ${q.site_id}::uuid) AS r`);
  }

  async mobileDelta(query: unknown) {
    const q = parse(deltaQuery, query);
    return this.door<Json>(Prisma.sql`
      SELECT om_mobile_delta(${q.project_id}::uuid, ${q.device_ref}::text, ${q.since ?? null}::timestamptz) AS r`);
  }

  async mobileAck(raw: unknown) {
    const b = parse(ackBody, raw);
    return this.door<Json>(Prisma.sql`
      SELECT om_mobile_ack(${b.project_id}::uuid, ${b.device_ref}::text, ${b.acked_until}::timestamptz) AS r`);
  }

  async shareCreate(raw: unknown) {
    const b = parse(shareCreate, raw);
    return this.door<Json>(Prisma.sql`
      SELECT om_share_create(${JSON.stringify(b)}::jsonb) AS r`);
  }

  async sharesList(query: unknown) {
    const q = parse(projectOnly, query);
    return this.door<Json>(Prisma.sql`
      SELECT om_shares_list(${q.project_id}::uuid) AS r`);
  }

  async readinessCreate(raw: unknown) {
    const b = parse(readinessCreate, raw);
    return this.door<Json>(Prisma.sql`
      SELECT om_readiness_create(${JSON.stringify(b)}::jsonb) AS r`);
  }

  async readinessDecide(id: string, raw: unknown) {
    const b = parse(readinessDecide, raw);
    return this.door<Json>(Prisma.sql`
      SELECT om_readiness_decide(${id}::uuid, ${b.action}::text, ${b.reason ?? null}::text) AS r`);
  }
}
