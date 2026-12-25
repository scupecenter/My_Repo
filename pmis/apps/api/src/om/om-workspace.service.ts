import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { ProblemException } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import { DbCallService } from "../db/db-call.service";
import { OM_STAGES, checkinValid } from "./om-workspace.rules";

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

/**
 * O&M workspace (migration 999727, carrier 8/8). Off by default
 * (om.workspace). The database doors decide everything: the setting guard,
 * actor/region/project checks, external block, lifecycle gates, audit and
 * the one Outbox. This service only validates shapes. No parallel surface:
 * the Dashboard engine, Site Hub (scope=om), QR labels, dashboard share
 * links and steering_committees are read where they already live.
 */
@Injectable()
export class OmWorkspaceService {
  constructor(private readonly db: DbCallService) {}

  private door<T>(sql: Prisma.Sql): Promise<T> {
    return this.db.result<T>(sql);
  }

  /** Switcher + role routing + O&M dashboard + om.* visibility + Ask gate. */
  view() {
    return this.door<Record<string, unknown>>(
      Prisma.sql`SELECT om_workspace_json() AS r`);
  }

  /** One lifecycle step: IN_EXECUTION -> ... -> RETENTION, gates in the DB. */
  transition(raw: unknown) {
    const b = parse(transitionBody, raw);
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_workspace_transition(${b.site_id}::uuid, ${b.to_stage}::text,
        ${JSON.stringify(b.payload)}::jsonb, ${b.reason}::text) AS r`);
  }

  /** Steering/authority escalation out, and the authority answer back in. */
  escalate(raw: unknown) {
    const b = parse(escalateBody, raw);
    return this.door<Record<string, unknown>>(Prisma.sql`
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
    return this.door<Record<string, unknown>>(Prisma.sql`
      SELECT om_field_checkin(${b.site_id}::uuid, ${b.qr_token_ref ?? null}::text,
        ${b.latitude ?? null}::numeric, ${b.longitude ?? null}::numeric,
        ${b.source}::text, ${b.work_ref ?? null}::text) AS r`);
  }
}
