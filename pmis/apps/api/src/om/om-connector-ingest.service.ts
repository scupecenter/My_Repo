import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { createSocket, type Socket as UdpSocket } from "node:dgram";
import { connect, createServer, type Server, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { createHash } from "node:crypto";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { applyContext, jobContext } from "../common/context";
import { problems } from "../common/problem";
import { decryptSecret, encryptSecret, parseEncKey } from "../common/totp";
import { APP_CONFIG, type AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/pinned-https";
import {
  OM_METRICS_CATALOG, configFingerprint, decodeSnmpMessage, deliveryVerdict,
  kafkaProducePayload, machineAuthOk, mqttConnectPacket, mqttPubackPacket,
  allowedSourcesValid, mqttPublishPacket, mqttSubscribePacket, mqttTransportVerdict,
  ossNextOffset, parseCsvAlarms, parseJsonAlarms,
  parseMqttPacket, parseSyslog, parseTelemetryReadings, parseTmf642Alarm,
  rateVerdict, snmpGetPacket, snmpTrapToAlarm, sourceAllowed,
  type FieldMapping, type OmAlarmEnvelope, type SnmpTrap,
} from "./om-connector-ingest.rules";

/**
 * Packages 29/44/56 inside carrier #4463 (repair).
 * 1 Settings screen data only (save/config/test/wipe doors below, OFF default).
 * 2 Secrets sealed AES-256-GCM (`<field>_enc`, AAD = settings key + field),
 *   write-only, never returned/logged; a plaintext secret in settings is
 *   refused at runtime and stripped by migration 999760.
 * 3 Test Connection probes the real endpoint/collector/broker and stores
 *   `tested_fingerprint`; every runtime gate recomputes the fingerprint of
 *   the visible config + sealed-secret presence and refuses on mismatch, so
 *   enabling without a passing test on the exact config cannot run.
 * 4 Actual server linking: UDP Syslog + SNMP trap listeners, TCP Syslog,
 *   SNMP polling, Kafka REST consumer and MQTT subscriber run in-process
 *   while enabled (reconciled every 30 s, jobs process only).
 * 5 Field Mapping from Settings applied to JSON/CSV/telemetry/consumer rows.
 * 6 Delivery ledger om_connector_deliveries: publish/consume retry with
 *   backoff, dead-letter after max attempts, list + human requeue.
 * 7 Telemetry ingest into the one om_telemetry_readings door.
 * 8 Alarms land only through om_oss_alarm_ingest into om_noc_events;
 *   automation_event_outbox stays the only system event queue.
 */
const KEYS = ["om.oss_ingestion", "om.snmp_syslog", "om.kafka_mqtt_bridge"] as const;
type ConnectorKey = (typeof KEYS)[number];
const SECRET_FIELDS: Record<ConnectorKey, string[]> = {
  "om.oss_ingestion": ["machine_secret", "api_key"],
  "om.snmp_syslog": ["community", "auth_key", "priv_key"],
  "om.kafka_mqtt_bridge": ["mqtt_password", "api_key"],
};
type Cfg = Record<string, unknown>;

@Injectable()
export class OmConnectorIngestService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("OmConnectorIngest");
  private seen = new Map<string, { minute: number; count: number }>();
  private timer: NodeJS.Timeout | undefined;
  private udpSyslog: UdpSocket | undefined;
  private udpTrap: UdpSocket | undefined;
  private tcpSyslog: Server | undefined;
  private listenerSig = "";
  private lastPollAt = 0;
  private lastOssPollAt = 0;
  private mqttSock: Socket | undefined;
  private mqttSig = "";
  private kafkaConsumer: string | null = null;
  private busy = false;

  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /* ---------- sealed secrets + fingerprint ---------- */
  private encKey(): Buffer {
    const key = parseEncKey(this.config.totpEncKey);
    if (!key) throw problems.badRequest("The secret encryption key is not configured on the server.");
    return key;
  }
  private seal(key: ConnectorKey, field: string, value: string): string {
    return encryptSecret(this.encKey(), `${key}:${field}`, Buffer.from(value, "utf8"));
  }
  private unseal(key: ConnectorKey, field: string, cfg: Cfg): string {
    const plain = cfg[field];
    if (typeof plain === "string" && plain) {
      throw problems.badRequest(`${key}.${field} is stored in plain text; re-enter it on the connector screen so it is sealed. Nothing ran.`);
    }
    const enc = cfg[`${field}_enc`];
    if (typeof enc !== "string" || !enc) return "";
    try {
      return decryptSecret(this.encKey(), `${key}:${field}`, enc).toString("utf8");
    } catch {
      throw problems.badRequest(`${key}.${field} does not unseal; re-enter it on the connector screen.`);
    }
  }
  private visible(key: ConnectorKey, cfg: Cfg): Cfg {
    const out: Cfg = {};
    for (const [k, v] of Object.entries(cfg)) {
      if (k === "tested_fingerprint" || k === "tested_at" || k === "enabled") continue;
      if (SECRET_FIELDS[key].includes(k)) continue;
      if (k.endsWith("_enc")) { out[`${k.slice(0, -4)}_configured`] = Boolean(v); continue; }
      out[k] = v;
    }
    return out;
  }
  private fingerprint(key: ConnectorKey, cfg: Cfg): string {
    // Bind the sealed secret itself (hash of the ciphertext, never shown):
    // rotating a secret invalidates the Test even if presence is unchanged.
    const sealed: Cfg = {};
    for (const field of SECRET_FIELDS[key]) {
      const enc = cfg[`${field}_enc`];
      sealed[`${field}_sealed`] = typeof enc === "string" && enc
        ? createHash("sha256").update(enc).digest("hex") : null;
    }
    return configFingerprint({ key, ...this.visible(key, cfg), ...sealed });
  }
  private async settings(key: ConnectorKey): Promise<Cfg> {
    const r = await this.db.tx.$queryRaw<{ value: Cfg }[]>`
      SELECT value FROM public.settings WHERE key = ${key}`;
    if (r[0]?.value) return r[0].value;
    const d = await this.db.tx.$queryRaw<{ value: Cfg }[]>`
      SELECT default_value AS value FROM public.settings_registry WHERE key = ${key}`;
    return d[0]?.value ?? { enabled: false };
  }
  private async saveSetting(key: ConnectorKey, value: Cfg, reason: string): Promise<void> {
    await this.db.tx.$queryRaw`SELECT admin_save_setting(${key}::text, 'global'::text, NULL::text, NULL::uuid, NULL::text,
      ${JSON.stringify(value)}::jsonb, ${reason}::text, NULL::text)`;
  }
  private async admin(auth: AuthContext): Promise<void> {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
  }
  /** Settings screen doors match the one settings write door's own gate. */
  private async settingsAdmin(action: "view" | "edit"): Promise<void> {
    await this.access.requireAdmin("admin.settings", action);
  }
  /** Runtime gate: enabled AND fingerprint-bound to a passing Test. */
  private async gate(auth: AuthContext | null, key: ConnectorKey): Promise<Cfg> {
    if (auth) await this.admin(auth);
    const s = await this.settings(key);
    if (s.enabled !== true) throw problems.badRequest(`${key} is off; enable it in Settings after a successful Test Connection.`);
    if (s.tested_fingerprint !== this.fingerprint(key, s)) {
      throw problems.badRequest(`${key} configuration changed since its last successful Test Connection; run Test again before it can run.`);
    }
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
  private mapping(cfg: Cfg): FieldMapping | null {
    const m = cfg.field_mapping;
    return m && typeof m === "object" ? (m as FieldMapping) : null;
  }

  /* ---------- screen: config / save / test / wipe (points 1-3, 5) ---------- */
  async config(auth: AuthContext): Promise<unknown> {
    void auth; await this.settingsAdmin("view");
    const out: Record<string, unknown> = {};
    for (const key of KEYS) {
      const s = await this.settings(key);
      out[key] = {
        enabled: s.enabled === true,
        ...this.visible(key, s),
        fingerprint: this.fingerprint(key, s),
        tested: s.tested_fingerprint === this.fingerprint(key, s),
        tested_at: s.tested_at ?? null,
        secret_fields: SECRET_FIELDS[key],
      };
    }
    return out;
  }

  /** Save from the screen: secrets write-only + sealed, plaintext refused.
   * Enabling probes the exact config first; only a passing probe stores the
   * tested fingerprint that the runtime gate enforces. */
  async saveConfig(auth: AuthContext, raw: { key?: string; config?: Cfg; secrets?: Cfg; reason?: string }): Promise<unknown> {
    await this.settingsAdmin("edit");
    const key = raw.key as ConnectorKey;
    if (!KEYS.includes(key)) throw problems.badRequest(`unknown connector key ${String(raw.key)}`);
    const reason = String(raw.reason ?? "").trim();
    if (reason.length < 3) throw problems.badRequest("a reason of at least 3 characters is required");
    const current = await this.settings(key);
    const given: Cfg = { ...(raw.config ?? {}) };
    for (const k of Object.keys(given)) {
      if (k.endsWith("_enc") || k === "tested_fingerprint" || k === "tested_at") delete given[k];
    }
    const next: Cfg = { ...current, ...given };
    for (const field of SECRET_FIELDS[key]) {
      delete next[field];
      const given = raw.secrets?.[field];
      if (typeof given === "string" && given) next[`${field}_enc`] = this.seal(key, field, given);
      else if (given === null) delete next[`${field}_enc`];
    }
    delete next.tested_fingerprint; delete next.tested_at;
    if (next.enabled === true) {
      const probe = await this.probe(key, next);
      if (!probe.ok) throw problems.badRequest(`${key} was not enabled: Test Connection failed (${probe.detail}).`);
      next.tested_fingerprint = this.fingerprint(key, next);
      next.tested_at = new Date().toISOString();
    }
    await this.saveSetting(key, next, reason);
    return this.config(auth);
  }

  async wipe(auth: AuthContext, keyRaw: string): Promise<unknown> {
    void auth; await this.settingsAdmin("edit");
    const key = keyRaw as ConnectorKey;
    if (!KEYS.includes(key)) throw problems.badRequest(`unknown connector key ${keyRaw}`);
    // Full delete through the one delete door: config + sealed secrets go,
    // the registry default (OFF) is what remains.
    await this.db.tx.$queryRaw`SELECT admin_delete_setting(${key}::text, 'global'::text,
      NULL::text, NULL::uuid, NULL::text, 'om connector full delete'::text)`;
    if (key === "om.snmp_syslog") {
      this.udpSyslog?.close(); this.udpTrap?.close(); this.tcpSyslog?.close();
      this.udpSyslog = this.udpTrap = undefined; this.tcpSyslog = undefined; this.listenerSig = "";
    }
    if (key === "om.kafka_mqtt_bridge") {
      this.mqttSock?.destroy(); this.mqttSock = undefined; this.mqttSig = ""; this.kafkaConsumer = null;
    }
    return { key, wiped: true, enabled: false };
  }

  /** Real probe per connector; on success the fingerprint is stored. */
  private async probe(key: ConnectorKey, s: Cfg): Promise<{ ok: boolean; detail: string }> {
    try {
      if (key === "om.oss_ingestion") {
        if (!this.unseal(key, "machine_secret", s)) return { ok: false, detail: "machine_secret is not sealed in Settings" };
        if (!Number(s.region_id)) return { ok: false, detail: "region_id is required" };
        const base = String(s.base_url ?? "");
        if (base) {
          const resolved = await resolveWebhookUrl(base);
          if ("error" in resolved) return { ok: false, detail: resolved.error };
          const apiKey = this.unseal(key, "api_key", s);
          const out = await requestPinnedHttpsBody(resolved.target, {
            method: "GET",
            headers: { accept: "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
            timeoutMs: 15000, maxResponseBytes: 262144,
          });
          if (out.status >= 500 || (apiKey && out.status >= 400)) {
            return { ok: false, detail: `OSS endpoint answered ${out.status}${apiKey ? " with the sealed api_key" : ""}` };
          }
          return { ok: true, detail: `OSS endpoint reachable (${out.status}); machine secret sealed` };
        }
        return { ok: true, detail: "machine secret sealed; webhook ingestion ready (no base_url to probe)" };
      }
      if (key === "om.snmp_syslog") {
        if (!Number(s.region_id)) return { ok: false, detail: "region_id is required" };
        if (!allowedSourcesValid(s.allowed_sources)) {
          return { ok: false, detail: "allowed_sources is required (exact IPs or IPv4 CIDRs); Syslog/SNMP listeners are fail-closed and admit nobody without it" };
        }
        const version = String(s.snmp_version ?? "v3");
        if (version === "v3" && !s.snmp_user) return { ok: false, detail: "snmp_user is required for v3" };
        if (version !== "v3" && !this.unseal(key, "community", s)) {
          return { ok: false, detail: "community is not sealed in Settings" };
        }
        const agents = Array.isArray(s.poll_agents) ? s.poll_agents : [];
        if (agents.length && version === "v3") {
          return { ok: false, detail: "SNMPv3 polling is not run by this collector; use v3 traps or v1/v2c polling agents" };
        }
        if (agents.length) {
          const agent = agents[0] as Cfg;
          const vbs = await this.snmpPoll(String(agent.host ?? ""), Number(agent.port ?? 161), s);
          return { ok: true, detail: `SNMP agent answered ${vbs.length} varbind(s); listeners bind on enable` };
        }
        return { ok: true, detail: "collector config complete; trap/syslog listeners bind on enable" };
      }
      const topic = String(s.topic ?? "");
      if (!topic) return { ok: false, detail: "topic is required" };
      if ((s.protocol ?? "kafka") === "mqtt") {
        const host = String(s.mqtt_host ?? "");
        if (!host) return { ok: false, detail: "mqtt_host is not configured" };
        const verdict = mqttTransportVerdict(s, Boolean(this.unseal(key, "mqtt_password", s)));
        if (!verdict.ok) return { ok: false, detail: verdict.detail };
        await this.mqttRoundTrip(s, topic, null);
        return { ok: true, detail: "MQTT broker accepted CONNECT" };
      }
      const bridgeUrl = String(s.bridge_url ?? "");
      if (!bridgeUrl) return { ok: false, detail: "bridge_url is not configured" };
      const resolved = await resolveWebhookUrl(`${bridgeUrl.replace(/\/$/, "")}/topics/${encodeURIComponent(topic)}`);
      if ("error" in resolved) return { ok: false, detail: resolved.error };
      const apiKey = this.unseal(key, "api_key", s);
      const out = await requestPinnedHttpsBody(resolved.target, {
        method: "GET",
        headers: { accept: "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
        timeoutMs: 15000, maxResponseBytes: 262144,
      });
      return out.status < 500
        ? { ok: true, detail: `Kafka bridge reachable (${out.status})` }
        : { ok: false, detail: `Kafka bridge answered ${out.status}` };
    } catch (e) {
      return { ok: false, detail: e instanceof Error ? e.message : "probe failed" };
    }
  }

  async testConnection(auth: AuthContext, keyRaw: string): Promise<unknown> {
    void auth; await this.settingsAdmin("edit");
    const key = keyRaw as ConnectorKey;
    if (!KEYS.includes(key)) throw problems.badRequest(`unknown connector key ${keyRaw}`);
    const s = await this.settings(key);
    const probe = await this.probe(key, s);
    const fingerprint = this.fingerprint(key, s);
    if (probe.ok) {
      await this.saveSetting(key, { ...s, tested_fingerprint: fingerprint, tested_at: new Date().toISOString() },
        "om connector test connection");
    }
    return {
      key, ok: probe.ok, detail: probe.detail, enabled: s.enabled === true,
      fingerprint, metrics: OM_METRICS_CATALOG.map((m) => m.code),
    };
  }

  /* ---------- package 29: machine ingestion + telemetry ---------- */
  private machineGate(s: Cfg, rawBody: string, timestamp: string, signature: string): void {
    const secret = this.unseal("om.oss_ingestion", "machine_secret", s);
    if (!secret) throw problems.badRequest("om.oss_ingestion has no sealed machine secret; ingestion is refused.");
    if (!machineAuthOk(secret, timestamp, rawBody, signature, Math.floor(Date.now() / 1000))) {
      throw problems.forbidden("action_forbidden", "Machine signature is invalid or stale.");
    }
  }
  async ingestBatch(auth: AuthContext, raw: { format?: string; region_id?: number; body?: unknown; csv?: string; timestamp?: string; signature?: string }): Promise<unknown> {
    const s = await this.gate(auth, "om.oss_ingestion");
    this.rate("oss", Number(s.rate_limit_per_minute ?? 600));
    const regionId = Number(raw.region_id ?? s.region_id ?? 0);
    if (!regionId) throw problems.badRequest("region_id is required");
    const rawBody = raw.format === "csv" ? String(raw.csv ?? "") : JSON.stringify(raw.body ?? {});
    this.machineGate(s, rawBody, String(raw.timestamp ?? ""), String(raw.signature ?? ""));
    const batch = raw.format === "csv" ? parseCsvAlarms(rawBody, regionId, this.mapping(s))
      : raw.format === "tmf642" ? { alarms: [parseTmf642Alarm((raw.body ?? {}) as Cfg, regionId)], rejected: [] }
      : parseJsonAlarms(raw.body, regionId, this.mapping(s));
    const results: unknown[] = [];
    for (const alarm of batch.alarms) results.push(await this.ingest(alarm));
    return { ingested: results.length, rejected: batch.rejected, results };
  }

  /** Telemetry readings (catalog metrics, field-mapped) into the one door. */
  async ingestTelemetry(auth: AuthContext, raw: { region_id?: number; body?: unknown; timestamp?: string; signature?: string }): Promise<unknown> {
    const s = await this.gate(auth, "om.oss_ingestion");
    this.rate("telemetry", Number(s.rate_limit_per_minute ?? 600));
    const regionId = Number(raw.region_id ?? s.region_id ?? 0);
    if (!regionId) throw problems.badRequest("region_id is required");
    this.machineGate(s, JSON.stringify(raw.body ?? {}), String(raw.timestamp ?? ""), String(raw.signature ?? ""));
    const { readings, rejected } = parseTelemetryReadings(raw.body, regionId, this.mapping(s));
    const results: unknown[] = [];
    for (const reading of readings) {
      const j = JSON.stringify(reading);
      const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_telemetry_reading_ingest(${j}::jsonb) AS j`;
      results.push(r[0]?.j);
    }
    return { ingested: results.length, rejected, results };
  }

  /* ---------- package 44: collector doors + unmapped ---------- */
  async ingestCollector(auth: AuthContext, raw: { kind?: string; region_id?: number; trap?: SnmpTrap; line?: string }): Promise<unknown> {
    const s = await this.gate(auth, "om.snmp_syslog");
    this.rate("collector", Number(s.rate_limit_per_minute ?? 600));
    const regionId = Number(raw.region_id ?? s.region_id ?? 0);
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
  async unmapped(auth: AuthContext): Promise<unknown> {
    await this.access.requireModuleView(auth, "corrective_work_orders");
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_connector_unmapped_list() AS j`;
    return r[0]?.j;
  }
  async resolveUnmapped(auth: AuthContext, raw: { id?: string; site_id?: string; asset_id?: string }): Promise<unknown> {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "edit"))) throw problems.forbidden();
    if (!raw?.id || (!raw.site_id && !raw.asset_id)) {
      throw problems.badRequest("id and a real site_id or asset_id link are required; an unmapped alarm is never marked mapped without a link");
    }
    const j = JSON.stringify(raw ?? {});
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_connector_unmapped_resolve(${j}::jsonb) AS j`;
    return r[0]?.j;
  }

  /* ---------- package 56: delivery ledger + publish ---------- */
  async deliveries(auth: AuthContext): Promise<unknown> {
    void auth; await this.settingsAdmin("view");
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_connector_delivery_list() AS j`;
    return r[0]?.j;
  }
  async requeueDelivery(auth: AuthContext, id: string): Promise<unknown> {
    void auth; await this.settingsAdmin("edit");
    const j = JSON.stringify({ id });
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_connector_delivery_requeue(${j}::jsonb) AS j`;
    return r[0]?.j;
  }
  private async enqueueDelivery(s: Cfg, topic: string, event: Cfg, direction: "publish" | "consume"): Promise<Cfg> {
    const protocol = (s.protocol ?? "kafka") === "mqtt" ? "mqtt" : "kafka";
    const dedupe = `${direction}:${protocol}:${topic}:${String(event.dedupe_key ?? JSON.stringify(event)).slice(0, 180)}`;
    const j = JSON.stringify({
      dedupe_key: dedupe, direction, protocol, topic, payload: event,
      max_attempts: Number(s.delivery_max_attempts ?? 5),
    });
    const r = await this.db.tx.$queryRaw<{ j: Cfg }[]>`SELECT om_connector_delivery_enqueue(${j}::jsonb) AS j`;
    return r[0]?.j ?? {};
  }
  /** Publish = enqueue in the delivery ledger, then attempt now; failures
   * retry with backoff from the worker and dead-letter after max attempts. */
  async bridgePayload(auth: AuthContext, raw: { topic?: string; event?: Cfg }): Promise<unknown> {
    const s = await this.gate(auth, "om.kafka_mqtt_bridge");
    const topic = String(raw.topic ?? s.topic ?? "om.alarms");
    const delivery = await this.enqueueDelivery(s, topic, raw.event ?? {}, "publish");
    const attempted = await this.attemptDelivery(s, delivery);
    return { protocol: s.protocol ?? "kafka", topic, delivery: attempted };
  }
  private async finishDelivery(id: string, ok: boolean, error?: string): Promise<Cfg> {
    const j = JSON.stringify({ id, ok, error: error ?? null });
    const r = await this.db.tx.$queryRaw<{ j: Cfg }[]>`SELECT om_connector_delivery_finish(${j}::jsonb) AS j`;
    return r[0]?.j ?? {};
  }
  private async attemptDelivery(s: Cfg, delivery: Cfg): Promise<Cfg> {
    const id = String(delivery.id ?? "");
    if (!id || delivery.status === "delivered" || delivery.status === "dead") return delivery;
    try {
      await this.publishNow(s, String(delivery.topic), (delivery.payload ?? {}) as Cfg);
      return this.finishDelivery(id, true);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "publish failed";
      const done = await this.finishDelivery(id, false, msg);
      const verdict = deliveryVerdict(Number(done.attempts ?? 1), Number(done.max_attempts ?? 5));
      this.log.warn(`bridge delivery ${id} ${verdict.state}: ${msg}`);
      return done;
    }
  }
  private async publishNow(s: Cfg, topic: string, event: Cfg): Promise<void> {
    if ((s.protocol ?? "kafka") === "mqtt") {
      await this.mqttRoundTrip(s, topic, JSON.stringify(event));
      return;
    }
    const bridgeUrl = String(s.bridge_url ?? "");
    if (!bridgeUrl) throw new Error("bridge_url is not configured in Settings");
    const resolved = await resolveWebhookUrl(`${bridgeUrl.replace(/\/$/, "")}/topics/${encodeURIComponent(topic)}`);
    if ("error" in resolved) throw new Error(resolved.error);
    const apiKey = this.unseal("om.kafka_mqtt_bridge", "api_key", s);
    const out = await requestPinnedHttpsBody(resolved.target, {
      method: "POST",
      headers: {
        "content-type": "application/vnd.kafka.json.v2+json", accept: "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: Buffer.from(JSON.stringify(kafkaProducePayload(topic, event)), "utf8"),
      timeoutMs: 30000, maxResponseBytes: 1048576,
    });
    if (out.status < 200 || out.status >= 300) throw new Error(`Kafka bridge answered ${out.status}`);
  }
  /** One MQTT socket door: TLS (verified, optional screen CA) or plain TCP
   * only when no password is sealed; the verdict is enforced here too. */
  private mqttSocket(s: Cfg): Socket {
    const host = String(s.mqtt_host ?? "");
    if (!host) throw new Error("mqtt_host is not configured in Settings");
    const verdict = mqttTransportVerdict(s, Boolean(this.unseal("om.kafka_mqtt_bridge", "mqtt_password", s)));
    if (!verdict.ok) throw new Error(verdict.detail);
    if (!verdict.tls) return connect(verdict.port, host);
    const ca = typeof s.mqtt_ca_pem === "string" && s.mqtt_ca_pem.trim() ? s.mqtt_ca_pem : undefined;
    return tlsConnect({
      host, port: verdict.port, servername: host, ca,
      rejectUnauthorized: true, minVersion: "TLSv1.2",
    });
  }
  /** MQTT CONNECT (+PUBLISH QoS1 with PUBACK wait when payload given). */
  private mqttRoundTrip(s: Cfg, topic: string, payload: string | null): Promise<void> {
    const host = String(s.mqtt_host ?? "");
    if (!host) return Promise.reject(new Error("mqtt_host is not configured in Settings"));
    const qos = (Number(s.qos ?? 1) === 0 ? 0 : 1) as 0 | 1;
    const password = this.unseal("om.kafka_mqtt_bridge", "mqtt_password", s);
    return new Promise<void>((resolve, reject) => {
      const sock = this.mqttSocket(s);
      let buf = Buffer.alloc(0);
      let stage = 0;
      const fail = (m: string) => { sock.destroy(); reject(new Error(m)); };
      sock.setTimeout(15000, () => fail("MQTT broker timed out"));
      sock.once("error", (e) => reject(new Error(`MQTT broker unreachable: ${e.message}`)));
      sock.once("connect", () => {
        sock.write(mqttConnectPacket("om-bridge", String(s.mqtt_username ?? ""), password));
      });
      sock.on("data", (d: Buffer) => {
        buf = Buffer.concat([buf, d]);
        for (;;) {
          const pkt = parseMqttPacket(buf);
          if (!pkt) break;
          buf = buf.subarray(pkt.consumed);
          if (pkt.type === 2) { // CONNACK
            if (pkt.connackRc !== 0) { fail(`MQTT broker refused CONNECT (rc ${pkt.connackRc})`); return; }
            if (payload === null) { sock.write(Buffer.from([0xe0, 0x00])); sock.end(() => resolve()); return; }
            stage = 1;
            sock.write(mqttPublishPacket(topic, payload, qos, 1));
            if (qos === 0) { sock.write(Buffer.from([0xe0, 0x00])); sock.end(() => resolve()); return; }
          } else if (pkt.type === 4 && stage === 1) { // PUBACK = delivered
            sock.write(Buffer.from([0xe0, 0x00])); sock.end(() => resolve()); return;
          }
        }
      });
    });
  }

  /* ---------- actual linking: listeners / polling / consumer worker ---------- */
  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => void this.reconcile(), 30000);
    this.timer.unref();
    void this.reconcile();
  }
  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.udpSyslog?.close(); this.udpTrap?.close(); this.tcpSyslog?.close();
    this.mqttSock?.destroy();
  }
  private jobTx<T>(fn: () => Promise<T>): Promise<T> {
    return this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext("om_connector"));
      return this.db.runIn(tx, fn, jobContext("om_connector"));
    });
  }
  private async reconcile(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.jobTx(async () => {
        const collector = await this.settings("om.snmp_syslog");
        const bridge = await this.settings("om.kafka_mqtt_bridge");
        const oss = await this.settings("om.oss_ingestion");
        this.reconcileListeners(collector);
        await this.pollOss(oss);
        await this.pollAgents(collector);
        await this.consumeBridge(bridge, oss);
        await this.drainDeliveries(bridge);
      });
    } catch (e) {
      this.log.warn(`om connector reconcile: ${e instanceof Error ? e.message : "failed"}`);
    } finally {
      this.busy = false;
    }
  }
  private runtimeOk(key: ConnectorKey, s: Cfg): boolean {
    return s.enabled === true && s.tested_fingerprint === this.fingerprint(key, s);
  }
  private reconcileListeners(s: Cfg): void {
    const on = this.runtimeOk("om.snmp_syslog", s) && Number(s.region_id) > 0 && allowedSourcesValid(s.allowed_sources);
    const sig = on ? JSON.stringify([s.syslog_port, s.trap_port, s.syslog_tcp_port, s.region_id, s.allowed_sources]) : "";
    if (sig === this.listenerSig) return;
    this.udpSyslog?.close(); this.udpTrap?.close(); this.tcpSyslog?.close();
    this.udpSyslog = this.udpTrap = undefined; this.tcpSyslog = undefined;
    this.listenerSig = sig;
    if (!on) return;
    const regionId = Number(s.region_id);
    const allowed = Array.isArray(s.allowed_sources) ? s.allowed_sources.map(String) : [];
    const sourceOk = (addr: string) => sourceAllowed(addr, allowed); // fail-closed: empty admits nobody
    const onSyslog = (line: string) => void this.jobTx(async () => {
      const cfg = await this.gate(null, "om.snmp_syslog");
      this.rate("collector", Number(cfg.rate_limit_per_minute ?? 600));
      let alarm = parseSyslog(line, regionId);
      if (alarm.started_at.startsWith("1970-")) alarm = { ...alarm, started_at: new Date().toISOString() };
      await this.ingest(alarm);
    }).catch((e: unknown) => this.log.warn(`syslog ingest: ${e instanceof Error ? e.message : "failed"}`));
    this.udpSyslog = createSocket("udp4");
    this.udpSyslog.on("message", (m, rinfo) => { if (sourceOk(rinfo.address)) onSyslog(m.toString("utf8")); });
    this.udpSyslog.on("error", (e) => this.log.warn(`syslog listener: ${e.message}`));
    this.udpSyslog.bind(Number(s.syslog_port ?? 514));
    if (s.syslog_tcp_port) {
      this.tcpSyslog = createServer((sock) => {
        if (!sourceOk(sock.remoteAddress ?? "")) { sock.destroy(); return; }
        sock.setTimeout(60000, () => sock.destroy());
        let buf = "";
        sock.on("data", (d) => {
          buf += d.toString("utf8");
          if (buf.length > 65536) { sock.destroy(); return; }
          const lines = buf.split(/\r?\n/);
          buf = lines.pop() ?? "";
          for (const line of lines) if (line.trim()) onSyslog(line);
        });
      });
      this.tcpSyslog.listen(Number(s.syslog_tcp_port));
    }
    this.udpTrap = createSocket("udp4");
    this.udpTrap.on("message", (m, rinfo) => { if (!sourceOk(rinfo.address)) return; void this.jobTx(async () => {
      const cfg = await this.gate(null, "om.snmp_syslog");
      this.rate("collector", Number(cfg.rate_limit_per_minute ?? 600));
      const version = String(cfg.snmp_version ?? "v3");
      const decoded = decodeSnmpMessage(m, version === "v3"
        ? { v3: {
            user: String(cfg.snmp_user ?? ""),
            authProtocol: (cfg.auth_protocol as "md5" | "sha1" | "sha256") ?? "sha1",
            authKey: this.unseal("om.snmp_syslog", "auth_key", cfg) || undefined,
            privProtocol: (cfg.priv_protocol as "aes128" | "des") ?? "aes128",
            privKey: this.unseal("om.snmp_syslog", "priv_key", cfg) || undefined,
          } }
        : { community: this.unseal("om.snmp_syslog", "community", cfg) });
      const alarm = snmpTrapToAlarm({
        enterprise: decoded.enterprise || "1.3.6.1.4.1", genericTrap: decoded.genericTrap,
        specificTrap: decoded.specificTrap, agentAddress: decoded.agentAddress || rinfo.address,
        varbinds: decoded.varbinds,
      }, regionId, new Date().toISOString());
      await this.ingest(alarm);
    }).catch((e: unknown) => this.log.warn(`snmp trap refused: ${e instanceof Error ? e.message : "failed"}`)); });
    this.udpTrap.on("error", (e) => this.log.warn(`trap listener: ${e.message}`));
    this.udpTrap.bind(Number(s.trap_port ?? 162));
    this.log.log(`om collector listening: syslog udp/${String(s.syslog_port ?? 514)} trap udp/${String(s.trap_port ?? 162)}`);
  }
  private snmpPoll(host: string, port: number, s: Cfg): Promise<{ oid: string; value: string }[]> {
    const oids = Array.isArray(s.poll_oids) && s.poll_oids.length
      ? s.poll_oids.map(String) : ["1.3.6.1.2.1.1.3.0"];
    const community = this.unseal("om.snmp_syslog", "community", s);
    return new Promise((resolve, reject) => {
      const sock = createSocket("udp4");
      const out: { oid: string; value: string }[] = [];
      let idx = 0;
      const timer = setTimeout(() => { sock.close(); reject(new Error(`SNMP agent ${host} timed out`)); }, 10000);
      const send = () => sock.send(snmpGetPacket(community, oids[idx] as string, 1000 + idx), port, host);
      sock.on("error", (e) => { clearTimeout(timer); sock.close(); reject(e); });
      sock.on("message", (m) => {
        try {
          const decoded = decodeSnmpMessage(m, { community });
          out.push(...decoded.varbinds);
          idx += 1;
          if (idx >= oids.length) { clearTimeout(timer); sock.close(); resolve(out); }
          else send();
        } catch (e) { clearTimeout(timer); sock.close(); reject(e as Error); }
      });
      send();
    });
  }
  /** Package 29 native polling: pinned-https GET of the screen base_url
   * alarms endpoint, offset/limit pages (1000 per page, no page cap), field-mapped into
   * om_noc_events; dedupe/conflict stay in om_oss_alarm_ingest. */
  private async pollOss(s: Cfg): Promise<void> {
    if (!this.runtimeOk("om.oss_ingestion", s) || s.poll_enabled !== true) return;
    const base = String(s.base_url ?? "");
    if (!base || !Number(s.region_id)) return;
    const everyMs = Math.max(30, Number(s.poll_interval_seconds ?? 300)) * 1000;
    if (Date.now() - this.lastOssPollAt < everyMs) return;
    this.lastOssPollAt = Date.now();
    const apiKey = this.unseal("om.oss_ingestion", "api_key", s);
    let offset: number | null = 0;
    while (offset !== null) {
      const sep = base.includes("?") ? "&" : "?";
      const resolved = await resolveWebhookUrl(`${base}${sep}offset=${offset}&limit=1000`);
      if ("error" in resolved) throw new Error(resolved.error);
      const out = await requestPinnedHttpsBody(resolved.target, {
        method: "GET",
        headers: { accept: "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
        timeoutMs: 30000, maxResponseBytes: 4194304,
      });
      if (out.status < 200 || out.status >= 300) throw new Error(`OSS polling answered ${out.status}`);
      const parsed = JSON.parse(out.body.toString("utf8")) as Cfg;
      const rows = Array.isArray(parsed) ? parsed
        : Array.isArray(parsed.alarms) ? parsed.alarms
        : Array.isArray(parsed.items) ? parsed.items
        : Array.isArray(parsed.data) ? parsed.data : [];
      const { alarms } = parseJsonAlarms(rows, Number(s.region_id), this.mapping(s));
      for (const alarm of alarms) await this.ingest(alarm);
      offset = ossNextOffset(offset, 1000, rows.length);
    }
  }
  private pollState = new Map<string, boolean>();
  private async pollAgents(s: Cfg): Promise<void> {
    if (!this.runtimeOk("om.snmp_syslog", s)) return;
    if (String(s.snmp_version ?? "v3") === "v3") return; // v3 = traps; polling is v1/v2c
    const agents = Array.isArray(s.poll_agents) ? (s.poll_agents as Cfg[]) : [];
    if (!agents.length || !Number(s.region_id)) return;
    const everyMs = Math.max(30, Number(s.poll_interval_seconds ?? 300)) * 1000;
    if (Date.now() - this.lastPollAt < everyMs) return;
    this.lastPollAt = Date.now();
    for (const agent of agents) {
      const host = String(agent.host ?? "");
      try {
        const vbs = await this.snmpPoll(host, Number(agent.port ?? 161), s);
        if (this.pollState.get(host) === false) {
          // Recovery clears the poll-failure alarm; healthy polls raise none.
          const cleared = snmpTrapToAlarm({
            enterprise: "1.3.6.1.2.1.1", genericTrap: 2, specificTrap: 0,
            agentAddress: host, varbinds: vbs,
          }, Number(s.region_id), new Date().toISOString());
          await this.ingest({ ...cleared, restored_at: new Date().toISOString() });
        }
        this.pollState.set(host, true);
      } catch (e) {
        this.pollState.set(host, false);
        this.log.warn(`snmp poll ${host}: ${e instanceof Error ? e.message : "failed"}`);
        await this.ingest(snmpTrapToAlarm({
          enterprise: "1.3.6.1.2.1.1", genericTrap: 2, specificTrap: 0,
          agentAddress: host, varbinds: [],
        }, Number(s.region_id), new Date().toISOString())).catch(() => undefined);
      }
    }
  }
  /** Consumer: Kafka REST poll or MQTT subscribe; rows field-mapped into
   * alarms/telemetry; a poison row dead-letters instead of blocking. */
  private async consumeBridge(bridge: Cfg, oss: Cfg): Promise<void> {
    if (!this.runtimeOk("om.kafka_mqtt_bridge", bridge) || bridge.consume_enabled !== true) {
      this.mqttSock?.destroy(); this.mqttSock = undefined; this.mqttSig = ""; this.kafkaConsumer = null;
      return;
    }
    const topic = String(bridge.consume_topic ?? bridge.topic ?? "om.alarms");
    const regionId = Number(bridge.region_id ?? oss.region_id ?? 0);
    if (!regionId) return;
    const handle = async (payload: string) => {
      try {
        const parsed = JSON.parse(payload) as Cfg;
        const rows = Array.isArray(parsed) ? parsed : [parsed];
        const isTelemetry = rows.some((r) => r && typeof r === "object" && "metric_code" in (r as Cfg));
        if (isTelemetry) {
          const { readings } = parseTelemetryReadings(rows, regionId, this.mapping(oss));
          for (const reading of readings) {
            const j = JSON.stringify(reading);
            await this.db.tx.$queryRaw`SELECT om_telemetry_reading_ingest(${j}::jsonb) AS j`;
          }
        } else {
          const { alarms } = parseJsonAlarms(rows, regionId, this.mapping(oss));
          for (const alarm of alarms) await this.ingest(alarm);
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : "consume failed";
        const delivery = await this.enqueueDelivery(bridge, topic,
          { dedupe_key: `poison:${payload.slice(0, 120)}`, payload: payload.slice(0, 2000) }, "consume");
        if (delivery.id) {
          // Poison rows go straight through the ledger attempts to dead-letter.
          for (let i = 0; i < Number(delivery.max_attempts ?? 5); i++) {
            const done = await this.finishDelivery(String(delivery.id), false, msg);
            if (done.status === "dead") break;
          }
        }
        this.log.warn(`bridge consume dead-lettered: ${msg}`);
      }
    };
    if ((bridge.protocol ?? "kafka") === "mqtt") {
      const sig = `${this.fingerprint("om.kafka_mqtt_bridge", bridge)}:${topic}`;
      if (sig === this.mqttSig && this.mqttSock) return;
      this.mqttSock?.destroy();
      this.mqttSig = sig;
      const password = this.unseal("om.kafka_mqtt_bridge", "mqtt_password", bridge);
      const sock = this.mqttSocket(bridge);
      this.mqttSock = sock;
      let buf = Buffer.alloc(0);
      sock.on("error", (e) => { this.log.warn(`mqtt consumer: ${e.message}`); this.mqttSig = ""; });
      sock.on("close", () => { if (this.mqttSock === sock) { this.mqttSock = undefined; this.mqttSig = ""; } });
      sock.once("connect", () => sock.write(mqttConnectPacket("om-consumer", String(bridge.mqtt_username ?? ""), password)));
      sock.on("data", (d: Buffer) => {
        buf = Buffer.concat([buf, d]);
        for (;;) {
          const pkt = parseMqttPacket(buf);
          if (!pkt) break;
          buf = buf.subarray(pkt.consumed);
          if (pkt.type === 2) {
            if (pkt.connackRc !== 0) {
              this.log.warn(`mqtt consumer refused CONNECT (rc ${pkt.connackRc})`);
              sock.destroy(); this.mqttSig = "";
            } else sock.write(mqttSubscribePacket(topic, 7, 1));
          } else if (pkt.type === 3) {
            const ack = pkt.qos === 1 && pkt.packetId ? pkt.packetId : 0;
            void this.jobTx(() => handle(pkt.payload))
              .then(() => { if (ack) sock.write(mqttPubackPacket(ack)); })
              .catch((e: unknown) => this.log.warn(`mqtt consume: ${e instanceof Error ? e.message : "failed"}`));
          }
        }
      });
      return;
    }
    // Kafka REST consumer (Confluent-style): create once, subscribe, poll.
    const bridgeUrl = String(bridge.bridge_url ?? "").replace(/\/$/, "");
    if (!bridgeUrl) return;
    const apiKey = this.unseal("om.kafka_mqtt_bridge", "api_key", bridge);
    const call = async (method: string, path: string, body?: unknown, accept = "application/vnd.kafka.json.v2+json") => {
      const resolved = await resolveWebhookUrl(`${bridgeUrl}${path}`);
      if ("error" in resolved) throw new Error(resolved.error);
      const out = await requestPinnedHttpsBody(resolved.target, {
        method, headers: {
          accept, "content-type": "application/vnd.kafka.json.v2+json",
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        },
        body: body === undefined ? undefined : Buffer.from(JSON.stringify(body), "utf8"),
        timeoutMs: 30000, maxResponseBytes: 4194304,
      });
      if (out.status < 200 || out.status >= 300) throw new Error(`Kafka consumer answered ${out.status}`);
      return out.body.length ? JSON.parse(out.body.toString("utf8")) as Cfg : {};
    };
    try {
      if (!this.kafkaConsumer) {
        const group = String(bridge.consumer_group ?? "om-bridge");
        const created = await call("POST", `/consumers/${encodeURIComponent(group)}`,
          { name: "om-bridge-1", format: "json", "auto.offset.reset": "latest" });
        this.kafkaConsumer = String(created.base_uri ?? `/consumers/${group}/instances/om-bridge-1`);
        const path = this.kafkaConsumer.startsWith("http")
          ? new URL(this.kafkaConsumer).pathname : this.kafkaConsumer;
        this.kafkaConsumer = path;
        await call("POST", `${path}/subscription`, { topics: [topic] });
      }
      const records = await call("GET", `${this.kafkaConsumer}/records?timeout=5000&max_bytes=1048576`) as unknown;
      for (const rec of Array.isArray(records) ? records : []) {
        const value = (rec as Cfg).value;
        await handle(typeof value === "string" ? value : JSON.stringify(value ?? {}));
      }
    } catch (e) {
      this.kafkaConsumer = null;
      this.log.warn(`kafka consumer: ${e instanceof Error ? e.message : "failed"}`);
    }
  }
  private async drainDeliveries(bridge: Cfg): Promise<void> {
    if (!this.runtimeOk("om.kafka_mqtt_bridge", bridge)) return;
    const r = await this.db.tx.$queryRaw<{ j: Cfg[] }[]>`SELECT om_connector_delivery_claim(20) AS j`;
    for (const delivery of r[0]?.j ?? []) {
      if (delivery.direction !== "publish") continue;
      await this.attemptDelivery(bridge, delivery);
    }
  }
}
