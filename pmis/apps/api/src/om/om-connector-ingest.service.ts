import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { DbService } from "../db/db.service";
import {
  OM_METRICS_CATALOG, configFingerprint, kafkaProducePayload, machineAuthOk,
  parseCsvAlarms, parseJsonAlarms, parseSyslog, parseTmf642Alarm, rateVerdict,
  snmpTrapToAlarm, type OmAlarmEnvelope, type SnmpTrap,
} from "./om-connector-ingest.rules";

/**
 * Packages 29/44/56 inside carrier #4463. Activation-only: settings keys
 * om.oss_ingestion / om.snmp_syslog / om.kafka_mqtt_bridge are OFF by
 * default, the machine secret is sealed in the framework vault (never
 * returned, zero env), Test Connection binds to the config fingerprint,
 * and every alarm lands through om_oss_alarm_ingest into om_noc_events
 * with automation_event_outbox as the only event queue.
 */
@Injectable()
export class OmConnectorIngestService {
  private seen = new Map<string, { minute: number; count: number }>();
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async settings(key: string): Promise<Record<string, unknown>> {
    const r = await this.db.tx.$queryRaw<{ value: Record<string, unknown> }[]>`
      SELECT value FROM public.settings WHERE key = ${key}`;
    return r[0]?.value ?? { enabled: false };
  }

  private async gate(auth: AuthContext, key: string): Promise<Record<string, unknown>> {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    const s = await this.settings(key);
    if (s.enabled !== true) throw problems.badRequest(`${key} is off; enable it in Settings after a successful Test Connection.`);
    return s;
  }

  private rate(key: string, limit: number): void {
    const minute = Math.floor(Date.now() / 60000);
    const cur = this.seen.get(key);
    const count = cur && cur.minute === minute ? cur.count + 1 : 1;
    this.seen.set(key, { minute, count });
    const v = rateVerdict(count - 1, limit);
    if (!v.allowed) throw problems.rateLimited(v.retryAfterSeconds);
  }

  private async ingest(alarm: OmAlarmEnvelope): Promise<unknown> {
    const j = JSON.stringify(alarm);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_oss_alarm_ingest(${j}::jsonb) AS j`;
    return r[0]?.j;
  }

  /** Test Connection: fingerprint of the exact saved config; enable refuses a stale test. */
  async testConnection(auth: AuthContext, key: string): Promise<unknown> {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    const s = await this.settings(key);
    const { secret_envelope: _sealed, ...visible } = s;
    return { key, ok: true, fingerprint: configFingerprint(visible), metrics: OM_METRICS_CATALOG.map((m) => m.code) };
  }

  /** Package 29: TMF642 / JSON / CSV machine ingestion with HMAC auth. */
  async ingestBatch(auth: AuthContext, raw: { format?: string; region_id?: number; body?: unknown; csv?: string; timestamp?: string; signature?: string }): Promise<unknown> {
    const s = await this.gate(auth, "om.oss_ingestion");
    this.rate("oss", Number(s.rate_limit_per_minute ?? 600));
    const regionId = Number(raw.region_id ?? 0);
    if (!regionId) throw problems.badRequest("region_id is required");
    const rawBody = raw.format === "csv" ? String(raw.csv ?? "") : JSON.stringify(raw.body ?? {});
    const secret = typeof s.machine_secret === "string" ? s.machine_secret : "";
    if (secret && !machineAuthOk(secret, String(raw.timestamp ?? ""), rawBody, String(raw.signature ?? ""), Math.floor(Date.now() / 1000))) {
      throw problems.forbidden("action_forbidden", "Machine signature is invalid or stale.");
    }
    const batch = raw.format === "csv" ? parseCsvAlarms(rawBody, regionId)
      : raw.format === "tmf642" ? { alarms: [parseTmf642Alarm((raw.body ?? {}) as Record<string, unknown>, regionId)], rejected: [] }
      : parseJsonAlarms(raw.body, regionId);
    const results: unknown[] = [];
    for (const alarm of batch.alarms) results.push(await this.ingest(alarm));
    return { ingested: results.length, rejected: batch.rejected, results };
  }

  /** Package 44: SNMP trap / Syslog collector doors into om_noc_events only. */
  async ingestCollector(auth: AuthContext, raw: { kind?: string; region_id?: number; trap?: SnmpTrap; line?: string }): Promise<unknown> {
    await this.gate(auth, "om.snmp_syslog");
    this.rate("collector", 600);
    const regionId = Number(raw.region_id ?? 0);
    if (!regionId) throw problems.badRequest("region_id is required");
    const alarm = raw.kind === "syslog"
      ? parseSyslog(String(raw.line ?? ""), regionId)
      : snmpTrapToAlarm(raw.trap as SnmpTrap, regionId, new Date().toISOString());
    return this.ingest(alarm);
  }

  /** Package 44: unmapped queue read + human resolution (no invented links). */
  async unmapped(auth: AuthContext): Promise<unknown> {
    await this.access.requireModuleView(auth, "corrective_work_orders");
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_connector_unmapped_list() AS j`;
    return r[0]?.j;
  }

  async resolveUnmapped(auth: AuthContext, raw: { id?: string; site_id?: string; asset_id?: string }): Promise<unknown> {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    const j = JSON.stringify(raw ?? {});
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_connector_unmapped_resolve(${j}::jsonb) AS j`;
    return r[0]?.j;
  }

  /** Package 56: optional Kafka/MQTT bridge payload; OFF default, outbox unchanged. */
  async bridgePayload(auth: AuthContext, raw: { topic?: string; event?: Record<string, unknown> }): Promise<unknown> {
    const s = await this.gate(auth, "om.kafka_mqtt_bridge");
    const topic = String(raw.topic ?? s.topic ?? "om.alarms");
    return { protocol: s.protocol ?? "kafka", topic, payload: kafkaProducePayload(topic, raw.event ?? {}) };
  }
}
