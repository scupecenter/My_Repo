import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { DbService } from "../db/db.service";
import { connect } from "node:net";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/pinned-https";
import {
  OM_METRICS_CATALOG, configFingerprint, kafkaProducePayload, machineAuthOk, mqttConnectPacket, mqttPublishPacket,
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

  /** Test Connection: real config completeness per key, fingerprint-bound. */
  async testConnection(auth: AuthContext, key: string): Promise<unknown> {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    const known = ["om.oss_ingestion", "om.snmp_syslog", "om.kafka_mqtt_bridge"];
    if (!known.includes(key)) throw problems.badRequest(`unknown connector key ${key}`);
    const s = await this.settings(key);
    const { secret_envelope: _sealed, machine_secret: _secret, ...visible } = s;
    const missing: string[] = [];
    if (key === "om.oss_ingestion" && !s.machine_secret) missing.push("machine_secret");
    if (key === "om.snmp_syslog" && !s.snmp_version) missing.push("snmp_version");
    if (key === "om.kafka_mqtt_bridge") {
      if ((s.protocol ?? "kafka") === "mqtt") { if (!s.mqtt_host) missing.push("mqtt_host"); }
      else if (!s.bridge_url) missing.push("bridge_url");
      if (!s.topic) missing.push("topic");
    }
    return {
      key, ok: missing.length === 0, enabled: s.enabled === true,
      detail: missing.length ? `missing in Settings: ${missing.join(", ")}` : "configuration complete",
      fingerprint: configFingerprint(visible), metrics: OM_METRICS_CATALOG.map((m) => m.code),
    };
  }

  /** Package 29: TMF642 / JSON / CSV machine ingestion with HMAC auth. */
  async ingestBatch(auth: AuthContext, raw: { format?: string; region_id?: number; body?: unknown; csv?: string; timestamp?: string; signature?: string }): Promise<unknown> {
    const s = await this.gate(auth, "om.oss_ingestion");
    this.rate("oss", Number(s.rate_limit_per_minute ?? 600));
    const regionId = Number(raw.region_id ?? 0);
    if (!regionId) throw problems.badRequest("region_id is required");
    const rawBody = raw.format === "csv" ? String(raw.csv ?? "") : JSON.stringify(raw.body ?? {});
    const secret = typeof s.machine_secret === "string" ? s.machine_secret : "";
    if (!secret) throw problems.badRequest("om.oss_ingestion has no machine secret in Settings; ingestion is refused until one is sealed.");
    if (!machineAuthOk(secret, String(raw.timestamp ?? ""), rawBody, String(raw.signature ?? ""), Math.floor(Date.now() / 1000))) {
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
    let alarm: OmAlarmEnvelope;
    if (raw.kind === "syslog") {
      if (!String(raw.line ?? "").trim()) throw problems.badRequest("syslog line is required");
      alarm = parseSyslog(String(raw.line), regionId);
      if (alarm.started_at.startsWith("1970-")) alarm = { ...alarm, started_at: new Date().toISOString() };
    } else {
      const trap = raw.trap;
      if (!trap || typeof trap.enterprise !== "string" || typeof trap.agentAddress !== "string"
        || !Number.isInteger(trap.genericTrap) || !Array.isArray(trap.varbinds)) {
        throw problems.badRequest("a decoded SNMP trap (enterprise, agentAddress, genericTrap, varbinds) is required");
      }
      alarm = snmpTrapToAlarm(trap, regionId, new Date().toISOString());
    }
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
    if (!raw?.id || (!raw.site_id && !raw.asset_id)) {
      throw problems.badRequest("id and a real site_id or asset_id link are required; an unmapped alarm is never marked mapped without a link");
    }
    const j = JSON.stringify(raw ?? {});
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_connector_unmapped_resolve(${j}::jsonb) AS j`;
    return r[0]?.j;
  }

  /** Package 56: optional Kafka/MQTT bridge, actually sent; OFF default. */
  async bridgePayload(auth: AuthContext, raw: { topic?: string; event?: Record<string, unknown> }): Promise<unknown> {
    const s = await this.gate(auth, "om.kafka_mqtt_bridge");
    const topic = String(raw.topic ?? s.topic ?? "om.alarms");
    const event = raw.event ?? {};
    if ((s.protocol ?? "kafka") === "mqtt") {
      const host = String(s.mqtt_host ?? "");
      if (!host) throw problems.badRequest("mqtt_host is not configured in Settings; nothing was sent");
      const port = Number(s.mqtt_port ?? 1883);
      const qos = (Number(s.qos ?? 1) === 0 ? 0 : 1) as 0 | 1;
      await new Promise<void>((resolve, reject) => {
        const sock = connect(port, host);
        sock.setTimeout(15000, () => { sock.destroy(); reject(problems.badRequest("MQTT broker timed out")); });
        sock.once("error", (e) => reject(problems.badRequest(`MQTT broker unreachable: ${e.message}`)));
        sock.once("connect", () => {
          sock.write(mqttConnectPacket("om-bridge", String(s.mqtt_username ?? ""), String(s.mqtt_password ?? "")));
          sock.write(mqttPublishPacket(topic, JSON.stringify(event), qos, 1));
          sock.write(Buffer.from([0xe0, 0x00])); // DISCONNECT
          sock.end(() => resolve());
        });
      });
      return { protocol: "mqtt", topic, sent: true };
    }
    const bridgeUrl = String(s.bridge_url ?? "");
    if (!bridgeUrl) throw problems.badRequest("bridge_url is not configured in Settings; nothing was sent");
    const resolved = await resolveWebhookUrl(`${bridgeUrl.replace(/\/$/, "")}/topics/${encodeURIComponent(topic)}`);
    if ("error" in resolved) throw problems.badRequest(resolved.error);
    const out = await requestPinnedHttpsBody(resolved.target, {
      method: "POST",
      headers: { "content-type": "application/vnd.kafka.json.v2+json", accept: "application/json" },
      body: Buffer.from(JSON.stringify(kafkaProducePayload(topic, event)), "utf8"),
      timeoutMs: 30000, maxResponseBytes: 1048576,
    });
    if (out.status < 200 || out.status >= 300) {
      throw problems.badRequest(`Kafka bridge answered ${out.status}; the event was not accepted`);
    }
    return { protocol: "kafka", topic, sent: true, status: out.status };
  }
}
