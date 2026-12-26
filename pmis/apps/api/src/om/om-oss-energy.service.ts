import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import {
  omDecommissionRefreshSchema, omEnergySummarySchema, omOssAlarmSchema,
  omTelemetryDegradationSchema, omTelemetryReadingSchema,
} from "./om-oss-energy.schema";

/**
 * Items 44/48 (migration 999751) inside carrier #4463; summary read feeds
 * #4462 Report Center/TCO. Alarms land in om_noc_events, readings in the one
 * om_telemetry_readings table, fuel stock stays Warehouse. No parallel
 * register/engine; anomaly is an Outbox proposal only, can_execute=false.
 * Merge into OmOperationsService or register beside it in app.module.ts.
 */
@Injectable()
export class OmOssEnergyService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async door(fn: string, body: unknown) {
    const j = JSON.stringify(body);
    const q = {
      om_oss_alarm_ingest: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_oss_alarm_ingest(${j}::jsonb) AS j`,
      om_telemetry_reading_ingest: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_telemetry_reading_ingest(${j}::jsonb) AS j`,
      om_energy_summary: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_energy_summary(${j}::jsonb) AS j`,
      om_telemetry_degradation_sweep: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_telemetry_degradation_sweep(${j}::jsonb) AS j`,
      om_decommission_refresh_propose: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_decommission_refresh_propose(${j}::jsonb) AS j`,
    }[fn];
    if (!q) throw new Error(`unknown om oss/energy door ${fn}`);
    const r = await q();
    return r[0]?.j;
  }

  /** POST /om/operations/oss-alarms: storm-deduped alarm into om_noc_events. */
  async ingestOssAlarm(auth: AuthContext, raw: unknown) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    return this.door("om_oss_alarm_ingest", parse(omOssAlarmSchema, raw));
  }

  /** POST /om/operations/telemetry-readings: one reading (telemetry/manual/invoice/OSS). */
  async ingestReading(auth: AuthContext, raw: unknown) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    return this.door("om_telemetry_reading_ingest", parse(omTelemetryReadingSchema, raw));
  }

  /** POST /om/operations/telemetry-degradation/sweep: item 18 proposals only. */
  async degradationSweep(auth: AuthContext, raw: unknown) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    return this.door("om_telemetry_degradation_sweep", parse(omTelemetryDegradationSchema, raw ?? {}));
  }

  /** POST /om/operations/decommission-refresh: items 15/16 proposal to Portfolio/Steering, HITL only. */
  async decommissionRefresh(auth: AuthContext, raw: unknown) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    return this.door("om_decommission_refresh_propose", parse(omDecommissionRefreshSchema, raw));
  }

  /** GET /om/operations/energy-summary: fuel/energy/specific consumption for #4462. */
  async energySummary(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "corrective_work_orders");
    return this.door("om_energy_summary", parse(omEnergySummarySchema, raw ?? {}));
  }
}
