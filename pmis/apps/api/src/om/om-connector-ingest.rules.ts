import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Packages 29/44/56 (carrier #4463): OSS/NMS + Telemetry, SNMP/Syslog
 * collector and the optional Kafka/MQTT bridge. Pure protocol layer only:
 * every parser returns the ONE om_noc_events envelope already ingested by
 * om_oss_alarm_ingest (999751); asset_lifecycle stays asset truth, events go
 * through automation_event_outbox alone, and no parallel table, register,
 * engine or queue is created. Secrets are sealed in the framework vault and
 * never appear in a payload, log line or fingerprint input shown to a user.
 */
export type OmSeverity = "critical" | "high" | "medium" | "low";
export interface OmAlarmEnvelope {
  region_id: number;
  source_ref: string;
  site_code: string | null;
  severity: OmSeverity;
  alarm_code: string | null;
  source_system: "oss" | "nms" | "ems" | "manual" | "telemetry";
  dedupe_key: string;
  planned: boolean;
  started_at: string;
  restored_at: string | null;
}

const SEVERITIES: readonly string[] = ["critical", "high", "medium", "low"];
const iso = (v: unknown): string | null =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) ? v : null;
const text = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;

export function dedupeKeyOf(a: Pick<OmAlarmEnvelope, "source_system" | "source_ref" | "alarm_code">): string {
  return `${a.source_system}:${a.source_ref}:${a.alarm_code ?? "alarm"}`.slice(0, 300);
}

function envelope(regionId: number, p: Partial<OmAlarmEnvelope> & { source_ref: string; started_at: string }): OmAlarmEnvelope {
  const a: OmAlarmEnvelope = {
    region_id: regionId,
    source_ref: p.source_ref.slice(0, 200),
    site_code: p.site_code ?? null,
    severity: SEVERITIES.includes(p.severity ?? "") ? (p.severity as OmSeverity) : "medium",
    alarm_code: p.alarm_code ?? null,
    source_system: p.source_system ?? "oss",
    dedupe_key: "",
    planned: p.planned ?? false,
    started_at: p.started_at,
    restored_at: p.restored_at ?? null,
  };
  a.dedupe_key = p.dedupe_key ?? dedupeKeyOf(a);
  return a;
}

/** TMF642 alarm (REST/Webhook): raised, changed and cleared states. */
export function parseTmf642Alarm(raw: Record<string, unknown>, regionId: number): OmAlarmEnvelope {
  const obj = (raw.alarmedObject ?? {}) as Record<string, unknown>;
  const cleared = raw.state === "cleared" || raw.perceivedSeverity === "cleared";
  const sev = String(raw.perceivedSeverity ?? "minor").toLowerCase();
  const severity: OmSeverity = sev === "critical" ? "critical" : sev === "major" ? "high" : sev === "warning" ? "low" : "medium";
  return envelope(regionId, {
    source_ref: text(raw.id, 200) ?? "tmf642-unknown",
    site_code: text(obj.id, 60),
    severity,
    alarm_code: text(raw.probableCause, 60) ?? text(raw.alarmType, 60),
    source_system: "oss",
    started_at: iso(raw.alarmRaisedTime) ?? iso(raw.alarmChangedTime) ?? new Date(0).toISOString(),
    restored_at: cleared ? iso(raw.alarmClearedTime) ?? iso(raw.alarmChangedTime) : null,
  });
}

export function clearOnRestore(a: OmAlarmEnvelope): boolean {
  return a.restored_at !== null;
}

export interface BatchResult { alarms: OmAlarmEnvelope[]; rejected: { row: number; error: string }[] }

/** JSON endpoint/parser: a batch of native alarm objects, foreign rows refused. */
export function parseJsonAlarms(rows: unknown, regionId: number): BatchResult {
  const list = Array.isArray(rows) ? rows : [rows];
  const alarms: OmAlarmEnvelope[] = []; const rejected: BatchResult["rejected"] = [];
  list.slice(0, 1000).forEach((r, i) => {
    const o = (r ?? {}) as Record<string, unknown>;
    if (o["@type"] === "Alarm" || o.alarmedObject) { alarms.push(parseTmf642Alarm(o, regionId)); return; }
    const ref = text(o.source_ref, 200); const started = iso(o.started_at);
    if (!ref || !started || (o.severity !== undefined && !SEVERITIES.includes(String(o.severity)))) {
      rejected.push({ row: i + 1, error: "source_ref, ISO started_at and a known severity are required" }); return;
    }
    alarms.push(envelope(regionId, {
      source_ref: ref, site_code: text(o.site_code, 60),
      severity: o.severity as OmSeverity | undefined, alarm_code: text(o.alarm_code, 60),
      source_system: "oss", started_at: started, restored_at: iso(o.restored_at),
      planned: o.planned === true,
    }));
  });
  return { alarms, rejected };
}

/** CSV endpoint/parser: header row, quoted cells, same envelope and refusals. */
export function parseCsvAlarms(csv: string, regionId: number): BatchResult {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { alarms: [], rejected: [{ row: 1, error: "header plus at least one row required" }] };
  const head = splitCsv(lines[0] ?? "");
  const rows = lines.slice(1, 1001).map((line) => {
    const cells = splitCsv(line);
    return Object.fromEntries(head.map((h, i) => [h.trim(), cells[i]?.trim()]));
  });
  const shaped = rows.map((r) => ({ ...r, planned: r.planned === "true" }));
  return parseJsonAlarms(shaped, regionId);
}

function splitCsv(line: string): string[] {
  const out: string[] = []; let cur = ""; let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted && c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
    else if (c === '"') quoted = !quoted;
    else if (c === "," && !quoted) { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

/** Machine authentication: HMAC-SHA256 over `<unix-seconds>.<raw body>`, 5-minute window. */
export function machineAuthOk(secret: string, timestamp: string, rawBody: string, signatureHex: string, nowSeconds: number): boolean {
  const ts = Number(timestamp);
  if (!secret || !Number.isFinite(ts) || Math.abs(nowSeconds - ts) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest();
  let given: Buffer;
  try { given = Buffer.from(signatureHex, "hex"); } catch { return false; }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Storm window: repeats inside the window collapse into one om_noc_events row. */
export function stormVerdict(ageMinutes: number, windowMinutes: number, occurrenceCount: number): { collapse: boolean; autoTicket: boolean } {
  return { collapse: ageMinutes <= windowMinutes, autoTicket: occurrenceCount >= 3 && ageMinutes <= windowMinutes };
}

export function rateVerdict(seenThisMinute: number, limitPerMinute: number): { allowed: boolean; retryAfterSeconds: number } {
  return seenThisMinute < limitPerMinute
    ? { allowed: true, retryAfterSeconds: 0 }
    : { allowed: false, retryAfterSeconds: 60 };
}

export interface SnmpTrap {
  enterprise: string; genericTrap: number; specificTrap: number;
  agentAddress: string; varbinds: { oid: string; value: string }[];
}

/** SNMP v2c/v3 trap (decoded by the collector door) into the same envelope. */
export function snmpTrapToAlarm(trap: SnmpTrap, regionId: number, atIso: string): OmAlarmEnvelope {
  const sysName = trap.varbinds.find((v) => v.oid === "1.3.6.1.2.1.1.5.0")?.value ?? null;
  const severity: OmSeverity = trap.genericTrap === 2 ? "high" : trap.genericTrap === 3 ? "medium" : "low";
  return envelope(regionId, {
    source_ref: `snmp:${trap.agentAddress}:${trap.enterprise}.${trap.genericTrap}.${trap.specificTrap}`,
    site_code: sysName ? sysName.slice(0, 60) : null,
    severity, alarm_code: `snmp_trap_${trap.genericTrap}_${trap.specificTrap}`,
    source_system: "nms", started_at: atIso,
  });
}

/** Syslog RFC 5424 (and 3164 fallback) into the same envelope. */
export function parseSyslog(line: string, regionId: number): OmAlarmEnvelope {
  const m = /^<(\d{1,3})>(?:1\s+(\S+)\s+(\S+)\s+(\S+)\s+\S+\s+\S+\s+(?:-|\[.*?\])\s+)?(.*)$/.exec(line.trim());
  const pri = m ? Number(m[1]) : 134;
  const sevNum = pri % 8;
  const severity: OmSeverity = sevNum <= 2 ? "critical" : sevNum === 3 ? "high" : sevNum === 4 ? "medium" : "low";
  const host = m?.[3] && m[3] !== "-" ? m[3] : "syslog";
  const msg = (m?.[5] ?? line).slice(0, 200);
  return envelope(regionId, {
    source_ref: `syslog:${host}:${createHash("sha256").update(msg).digest("hex").slice(0, 16)}`,
    site_code: host.slice(0, 60), severity, alarm_code: "syslog",
    source_system: "nms", started_at: iso(m?.[2]) ?? new Date(0).toISOString(),
  });
}

/** Unmapped queue: no invented link; a human maps site/asset, then it resolves. */
export function unmappedResolution(_a: OmAlarmEnvelope, mappedSiteId: string | null): "mapped" | "unmapped" {
  // A site_code string alone is not a link: only a human-chosen site/asset id maps.
  return mappedSiteId ? "mapped" : "unmapped";
}

/** Metrics catalog: the only metric codes telemetry ingestion accepts. */
export const OM_METRICS_CATALOG = [
  { code: "battery_pct", unit: "%" }, { code: "fuel_level_pct", unit: "%" },
  { code: "fuel_dispensed_litres", unit: "L" }, { code: "energy_kwh", unit: "kWh" },
  { code: "generator_run_hours", unit: "h" }, { code: "rectifier_current_a", unit: "A" },
  { code: "temperature_c", unit: "C" }, { code: "link_utilisation_pct", unit: "%" },
  { code: "packet_loss_pct", unit: "%" }, { code: "latency_ms", unit: "ms" },
] as const;

/** Kafka bridge (package 56): REST-produce payload; OFF by default, outbox stays the system queue. */
export function kafkaProducePayload(topic: string, event: Record<string, unknown>): { records: { key: string; value: string }[] } {
  return { records: [{ key: String(event.dedupe_key ?? ""), value: JSON.stringify(event) }] };
}

/** MQTT 3.1.1 PUBLISH packet (QoS 0/1) for the optional external bridge. */
export function mqttPublishPacket(topic: string, payload: string, qos: 0 | 1, packetId: number): Buffer {
  const topicBuf = Buffer.from(topic, "utf8");
  const payloadBuf = Buffer.from(payload, "utf8");
  const varHead = qos === 1
    ? Buffer.concat([Buffer.from([topicBuf.length >> 8, topicBuf.length & 0xff]), topicBuf, Buffer.from([packetId >> 8, packetId & 0xff])])
    : Buffer.concat([Buffer.from([topicBuf.length >> 8, topicBuf.length & 0xff]), topicBuf]);
  const remaining = varHead.length + payloadBuf.length;
  const lenBytes: number[] = [];
  let n = remaining;
  do { let b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 0x80; lenBytes.push(b); } while (n > 0);
  return Buffer.concat([Buffer.from([0x30 | (qos << 1), ...lenBytes]), varHead, payloadBuf]);
}

/** Settings fingerprint: Test Connection success binds to this exact config. */
/** MQTT 3.1.1 CONNECT packet (clean session, optional username/password). */
export function mqttConnectPacket(clientId: string, username: string, password: string, keepAliveSeconds = 60): Buffer {
  const field = (v: string): Buffer => {
    const b = Buffer.from(v, "utf8");
    return Buffer.concat([Buffer.from([b.length >> 8, b.length & 0xff]), b]);
  };
  const flags = 0x02 | (username ? 0x80 : 0) | (password ? 0x40 : 0);
  const varHead = Buffer.concat([
    field("MQTT"), Buffer.from([4, flags, keepAliveSeconds >> 8, keepAliveSeconds & 0xff]),
  ]);
  const payload = Buffer.concat([field(clientId), ...(username ? [field(username)] : []), ...(password ? [field(password)] : [])]);
  const remaining = varHead.length + payload.length;
  const lenBytes: number[] = [];
  let n = remaining;
  do { let b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 0x80; lenBytes.push(b); } while (n > 0);
  return Buffer.concat([Buffer.from([0x10, ...lenBytes]), varHead, payload]);
}

export function configFingerprint(config: Record<string, unknown>): string {
  const stable = JSON.stringify(Object.fromEntries(Object.entries(config).sort(([a], [b]) => a.localeCompare(b))));
  return createHash("sha256").update(stable).digest("hex");
}

/** Retry/backoff schedule shared by the bridge doors (seconds, capped). */
export function backoffSeconds(attempt: number): number {
  return Math.min(3600, 5 * 2 ** Math.max(0, attempt - 1));
}
