import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbDoorService } from "../platform/db-door";
import {
  OM_OSS_ENERGY_CAN_EXECUTE, omDecommissionRefreshSchema,
  omDecommissionRefreshVerdict, omDegradationVerdict, omEnergyAnomaly,
  omEnergySummarySchema, omOssAlarmSchema, omSpecificConsumption,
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
    private readonly dbDoor: DbDoorService,
    private readonly access: AccessService,
  ) {}

  private async door(fn: string, body: unknown) {
    const j = JSON.stringify(body);
    const q = {
      om_oss_alarm_ingest: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_oss_alarm_ingest(${j}::jsonb) AS j`,
      om_telemetry_reading_ingest: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_telemetry_reading_ingest(${j}::jsonb) AS j`,
      om_energy_summary: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_energy_summary(${j}::jsonb) AS j`,
      om_telemetry_degradation_sweep: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_telemetry_degradation_sweep(${j}::jsonb) AS j`,
      om_decommission_refresh_propose: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_decommission_refresh_propose(${j}::jsonb) AS j`,
      om_telemetry_delete: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_telemetry_delete(${j}::jsonb) AS j`,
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
    const b = parse(omTelemetryReadingSchema, raw);
    const settings = await this.dbDoor.queryRows<{ j: Record<string, unknown> }[]>`SELECT om_energy_settings() AS j`;
    const anomaly = omEnergyAnomaly(b.metric_code, b.value, {
      fuel_anomaly_pct: Number(settings[0]?.j?.fuel_anomaly_pct ?? 20),
      battery_low_pct: Number(settings[0]?.j?.battery_low_pct ?? 30),
    });
    const result = (await this.door("om_telemetry_reading_ingest", b)) as Record<string, unknown>;
    return { ...result, anomaly, can_execute: OM_OSS_ENERGY_CAN_EXECUTE };
  }

  /** POST /om/operations/telemetry-degradation/sweep: item 18 proposals only. */
  async degradationSweep(auth: AuthContext, raw: unknown) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    const b = parse(omTelemetryDegradationSchema, raw ?? {});
    const result = (await this.door("om_telemetry_degradation_sweep", b)) as {
      proposals?: Record<string, unknown>[];
    };
    const proposals = (result.proposals ?? []).map((proposal) => ({
      ...proposal,
      verdict: omDegradationVerdict(
        typeof proposal.baseline_avg === "number" ? proposal.baseline_avg : null,
        typeof proposal.recent_avg === "number" ? proposal.recent_avg : null,
        Number(proposal.threshold_pct ?? b.degradation_pct ?? 20),
        proposal.direction === "rise" ? "rise" : "drop",
      ),
    }));
    return { ...result, proposals, can_execute: OM_OSS_ENERGY_CAN_EXECUTE };
  }

  /** POST /om/operations/decommission-refresh: items 15/16 proposal to Portfolio/Steering, HITL only. */
  async decommissionRefresh(auth: AuthContext, raw: unknown) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    const result = (await this.door(
      "om_decommission_refresh_propose", parse(omDecommissionRefreshSchema, raw),
    )) as Record<string, unknown>;
    return {
      ...result,
      verdict: omDecommissionRefreshVerdict(Number(result.open_tickets ?? 0)),
      can_execute: OM_OSS_ENERGY_CAN_EXECUTE,
    };
  }

  /** GET /om/operations/energy-summary: fuel/energy/specific consumption for #4462. */
  async energySummary(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "corrective_work_orders");
    const result = (await this.door(
      "om_energy_summary", parse(omEnergySummarySchema, raw ?? {}),
    )) as { rows?: Record<string, unknown>[] };
    const rows = (result.rows ?? []).map((row) => ({
      ...row,
      specific_consumption_l_per_kwh: omSpecificConsumption(
        typeof row.fuel_litres === "number" ? row.fuel_litres : null,
        typeof row.energy_kwh === "number" ? row.energy_kwh : null,
      ),
    }));
    return { ...result, rows, can_execute: OM_OSS_ENERGY_CAN_EXECUTE };
  }

  /** DELETE /om/operations/telemetry-readings/:id */
  async deleteReading(auth: AuthContext, id: string) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "delete"))) throw problems.forbidden();
    return this.door("om_telemetry_delete", { id });
  }
}
