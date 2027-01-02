import { createDecipheriv, createHash, createHmac, timingSafeEqual } from "node:crypto";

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
  site_id: string | null;
  asset_id: string | null;
  asset_ref: string | null;
  custom: Record<string, unknown>;
  conflict_policy: ConflictPolicy;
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
    site_id: p.site_id ?? null,
    asset_id: p.asset_id ?? null,
    asset_ref: p.asset_ref ?? null,
    custom: p.custom ?? {},
    conflict_policy: p.conflict_policy ?? "source_wins",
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
    asset_ref: text(raw.asset_ref, 120) ?? text(obj.asset_ref, 120),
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
export function parseJsonAlarms(rows: unknown, regionId: number, mapping?: FieldMapping | null): BatchResult {
  const list = Array.isArray(rows) ? rows : [rows];
  const alarms: OmAlarmEnvelope[] = []; const rejected: BatchResult["rejected"] = [];
  list.forEach((r, i) => {
    const o = applyFieldMapping((r ?? {}) as Record<string, unknown>, mapping);
    if (o.__mapping_conflict) {
      rejected.push({ row: i + 1, error: `field mapping conflict on ${String(o.__mapping_conflict)} (conflict_policy=reject)` });
      return;
    }
    if (o["@type"] === "Alarm" || o.alarmedObject) {
      const tmf = parseTmf642Alarm(o, regionId);
      alarms.push({ ...tmf, custom: customOf(o), conflict_policy: conflictPolicyOf(mapping),
        asset_id: uuidOrNull(o.asset_id), site_id: uuidOrNull(o.site_id),
        asset_ref: tmf.asset_ref ?? text(o.asset_ref, 120) });
      return;
    }
    const ref = text(o.source_ref, 200); const started = iso(o.started_at);
    if (!ref || !started || (o.severity !== undefined && !SEVERITIES.includes(String(o.severity)))) {
      rejected.push({ row: i + 1, error: "source_ref, ISO started_at and a known severity are required" }); return;
    }
    alarms.push(envelope(regionId, {
      source_ref: ref, site_code: text(o.site_code, 60),
      site_id: uuidOrNull(o.site_id), asset_id: uuidOrNull(o.asset_id),
      asset_ref: text(o.asset_ref, 120), custom: customOf(o),
      conflict_policy: conflictPolicyOf(mapping),
      severity: o.severity as OmSeverity | undefined, alarm_code: text(o.alarm_code, 60),
      source_system: "oss", started_at: started, restored_at: iso(o.restored_at),
      planned: o.planned === true,
    }));
  });
  return { alarms, rejected };
}

/** CSV endpoint/parser: header row, quoted cells, same envelope and refusals. */
export function parseCsvAlarms(csv: string, regionId: number, mapping?: FieldMapping | null): BatchResult {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { alarms: [], rejected: [{ row: 1, error: "header plus at least one row required" }] };
  const head = splitCsv(lines[0] ?? "");
  const rows = lines.slice(1).map((line) => {
    const cells = splitCsv(line);
    return Object.fromEntries(head.map((h, i) => [h.trim(), cells[i]?.trim()]));
  });
  const shaped = rows.map((r) => ({ ...r, planned: r.planned === "true" }));
  return parseJsonAlarms(shaped, regionId, mapping);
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
export function unmappedResolution(mappedSiteId: string | null): "mapped" | "unmapped" {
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
  const stable = (v: unknown): unknown => Array.isArray(v) ? v.map(stable)
    : v && typeof v === "object"
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>)
          .sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, stable(x)]))
      : v;
  return createHash("sha256").update(JSON.stringify(stable(config))).digest("hex");
}

/* ---- Repair (packages 29/44/56): field mapping, telemetry, SNMP wire,
 * MQTT consumer framing. Pure layer, unit-tested. ---- */

/** Field Mapping (Settings `field_mapping`): source path -> envelope field,
 * plus optional severity value translation. Applied before validation, so a
 * vendor payload shape never needs code: the admin maps it on the screen. */
export type ConflictPolicy = "source_wins" | "local_wins" | "reject";
export interface FieldMapping {
  fields?: Record<string, string>;
  severity_values?: Record<string, string>;
  /** Custom fields: admin-named target -> vendor source path; values land in
   * the row's `custom` jsonb, never in a parallel table. */
  custom_fields?: Record<string, string>;
  /** When a mapped value differs from a value already on the row (or, at
   * ingest, on the existing om_noc_events/telemetry row): source_wins
   * overwrites, local_wins keeps the existing value, reject refuses the row. */
  conflict_policy?: ConflictPolicy;
}
export function conflictPolicyOf(mapping?: FieldMapping | null): ConflictPolicy {
  return mapping?.conflict_policy === "local_wins" || mapping?.conflict_policy === "reject"
    ? mapping.conflict_policy : "source_wins";
}
export function customOf(o: Record<string, unknown>): Record<string, unknown> {
  const c = o.custom;
  return c && typeof c === "object" && !Array.isArray(c) ? (c as Record<string, unknown>) : {};
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function uuidOrNull(v: unknown): string | null {
  return typeof v === "string" && UUID_RE.test(v) ? v : null;
}
const MAPPABLE = ["source_ref", "site_code", "site_id", "asset_id", "asset_ref",
  "severity", "alarm_code", "started_at", "restored_at", "planned",
  "metric_code", "value", "unit", "recorded_at", "dedupe_key"];
function pathGet(o: Record<string, unknown>, path: string): unknown {
  let cur: unknown = o;
  for (const part of path.split(".")) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}
export function applyFieldMapping(
  row: Record<string, unknown>, mapping?: FieldMapping | null,
): Record<string, unknown> {
  if (!mapping?.fields && !mapping?.severity_values && !mapping?.custom_fields) return row;
  const out: Record<string, unknown> = { ...row };
  const policy = conflictPolicyOf(mapping);
  for (const [target, source] of Object.entries(mapping.fields ?? {})) {
    if (!MAPPABLE.includes(target) || typeof source !== "string" || !source) continue;
    const v = pathGet(row, source);
    if (v === undefined) continue;
    const existing = row[target];
    if (existing !== undefined && existing !== null && existing !== ""
        && JSON.stringify(existing) !== JSON.stringify(v)) {
      if (policy === "reject") { out.__mapping_conflict = target; continue; }
      if (policy === "local_wins") continue;
    }
    out[target] = v;
  }
  const custom: Record<string, unknown> = { ...customOf(row) };
  for (const [target, source] of Object.entries(mapping.custom_fields ?? {})) {
    if (!/^[a-z][a-z0-9_]{0,59}$/.test(target) || typeof source !== "string" || !source) continue;
    const v = pathGet(row, source);
    if (v === undefined) continue;
    if (custom[target] !== undefined && JSON.stringify(custom[target]) !== JSON.stringify(v)) {
      if (policy === "reject") { out.__mapping_conflict = `custom.${target}`; continue; }
      if (policy === "local_wins") continue;
    }
    custom[target] = v;
  }
  if (Object.keys(custom).length) out.custom = custom;
  const sev = typeof out.severity === "string" ? out.severity : null;
  if (sev && mapping.severity_values?.[sev]) out.severity = mapping.severity_values[sev];
  else if (sev && mapping.severity_values?.[sev.toLowerCase()]) {
    out.severity = mapping.severity_values[sev.toLowerCase()];
  }
  return out;
}

export interface TelemetryReading {
  region_id: number; dedupe_key: string; metric_code: string; value: number;
  unit: string; source_type: "telemetry" | "oss" | "nms";
  site_id: string | null; asset_id: string | null; asset_ref: string | null;
  custom: Record<string, unknown>; conflict_policy: ConflictPolicy; recorded_at: string;
}
/** Telemetry ingest (package 29): catalog metrics only, field-mapped,
 * dedupe derived from source+metric+instant when the vendor sends none. */
export function parseTelemetryReadings(
  rows: unknown, regionId: number, mapping?: FieldMapping | null,
): { readings: TelemetryReading[]; rejected: { row: number; error: string }[] } {
  const list = Array.isArray(rows) ? rows : [rows];
  const readings: TelemetryReading[] = []; const rejected: { row: number; error: string }[] = [];
  list.forEach((r, i) => {
    const o = applyFieldMapping((r ?? {}) as Record<string, unknown>, mapping);
    if (o.__mapping_conflict) {
      rejected.push({ row: i + 1, error: `field mapping conflict on ${String(o.__mapping_conflict)} (conflict_policy=reject)` });
      return;
    }
    const metric = OM_METRICS_CATALOG.find((m) => m.code === o.metric_code);
    const value = typeof o.value === "number" ? o.value : Number(o.value);
    const at = iso(o.recorded_at) ?? iso(o.started_at);
    if (!metric || !Number.isFinite(value) || !at) {
      rejected.push({ row: i + 1, error: "catalog metric_code, numeric value and ISO recorded_at are required" });
      return;
    }
    const sourceRef = text(o.source_ref, 120) ?? text(o.site_code, 60) ?? "telemetry";
    readings.push({
      region_id: regionId,
      dedupe_key: (text(o.dedupe_key, 300) ?? `telemetry:${sourceRef}:${metric.code}:${at}`).slice(0, 300),
      metric_code: metric.code, value,
      unit: text(o.unit, 20) ?? metric.unit,
      source_type: o.source_type === "oss" || o.source_type === "nms" ? o.source_type : "telemetry",
      site_id: uuidOrNull(o.site_id), asset_id: uuidOrNull(o.asset_id),
      asset_ref: text(o.asset_ref, 120), custom: customOf(o),
      conflict_policy: conflictPolicyOf(mapping), recorded_at: at,
    });
  });
  return { readings, rejected };
}

/* ---- Collector source allowlist + MQTT transport + OSS paging ---- */

/** Syslog/SNMP listeners are fail-closed: an empty allowlist admits nobody.
 * Entries are exact IPs or IPv4 CIDRs (the screen's `allowed_sources`). */
export function sourceAllowed(address: string, allowed: readonly string[]): boolean {
  const addr = address.replace(/^::ffff:/, "").toLowerCase();
  const v4 = (v: string): number | null => {
    const parts = v.split(".");
    if (parts.length !== 4) return null;
    let n = 0;
    for (const part of parts) {
      if (!/^\d{1,3}$/.test(part) || Number(part) > 255) return null;
      n = n * 256 + Number(part);
    }
    return n;
  };
  for (const raw of allowed) {
    const entry = String(raw).trim().replace(/^::ffff:/, "").toLowerCase();
    if (!entry) continue;
    const [base, bitsRaw] = entry.split("/");
    if (bitsRaw === undefined) { if (entry === addr) return true; continue; }
    const bits = Number(bitsRaw);
    const a = v4(addr); const b = v4(base ?? "");
    if (a === null || b === null || !Number.isInteger(bits) || bits < 0 || bits > 32) continue;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    if (((a & mask) >>> 0) === ((b & mask) >>> 0)) return true;
  }
  return false;
}
export function allowedSourcesValid(allowed: unknown): boolean {
  // Fail-closed syntax: an exact IPv4/IPv6 address or an IPv4 CIDR only.
  // sourceAllowed alone would accept any bare string as an exact match.
  const v4 = (v: string): boolean => {
    const parts = v.split(".");
    return parts.length === 4
      && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
  };
  const v6 = (v: string): boolean => /^[0-9a-f:]+$/i.test(v) && v.includes(":")
    && v.split(":").every((part) => part === "" || /^[0-9a-f]{1,4}$/i.test(part));
  return Array.isArray(allowed) && allowed.length > 0
    && allowed.every((e) => {
      if (typeof e !== "string" || !e.trim()) return false;
      const entry = e.trim().replace(/^::ffff:/i, "");
      const [base, bitsRaw, ...rest] = entry.split("/");
      if (rest.length > 0 || !base) return false;
      if (bitsRaw === undefined) return v4(base) || v6(base);
      const bits = Number(bitsRaw);
      return v4(base) && Number.isInteger(bits) && bits >= 0 && bits <= 32;
    });
}

/** MQTT transport verdict: a sealed password never travels plain TCP. */
export function mqttTransportVerdict(
  cfg: { mqtt_tls?: unknown; mqtt_port?: unknown }, hasPassword: boolean,
): { ok: boolean; tls: boolean; port: number; detail: string } {
  const tls = cfg.mqtt_tls === true;
  const port = Number(cfg.mqtt_port ?? (tls ? 8883 : 1883));
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, tls, port, detail: "mqtt_port is invalid" };
  }
  if (hasPassword && !tls) {
    return { ok: false, tls, port, detail: "mqtt_password is sealed but mqtt_tls is off; enable TLS (mqtts) so the password never travels plain TCP" };
  }
  return { ok: true, tls, port, detail: tls ? "MQTT over TLS" : "MQTT plain TCP (no password)" };
}

/** OSS alarm polling pagination: offset/limit pages with no page cap;
 * paging ends only on a short (final) page. */
export function ossNextOffset(offset: number, pageSize: number, returned: number): number | null {
  if (returned < pageSize) return null;
  return offset + pageSize;
}

/* ---- SNMP wire (BER): v1/v2c trap + GET response, v3 USM auth/priv ---- */
function berLen(n: number): Buffer {
  if (n < 128) return Buffer.from([n]);
  const bytes: number[] = [];
  let v = n;
  while (v > 0) { bytes.unshift(v & 0xff); v >>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function berTlv(tag: number, body: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), berLen(body.length), body]);
}
function berInt(n: number): Buffer {
  const bytes: number[] = [];
  let v = n;
  do { bytes.unshift(v & 0xff); v >>= 8; } while (v > 0);
  if ((bytes[0] ?? 0) & 0x80) bytes.unshift(0);
  return berTlv(0x02, Buffer.from(bytes));
}
function berOid(oid: string): Buffer {
  const parts = oid.split(".").map(Number);
  const out: number[] = [(parts[0] ?? 0) * 40 + (parts[1] ?? 0)];
  for (const part of parts.slice(2)) {
    const enc: number[] = [part & 0x7f];
    let v = part >> 7;
    while (v > 0) { enc.unshift((v & 0x7f) | 0x80); v >>= 7; }
    out.push(...enc);
  }
  return berTlv(0x06, Buffer.from(out));
}
interface BerNode { tag: number; body: Buffer; children: BerNode[]; raw: Buffer }
function berParse(buf: Buffer, offset = 0): { node: BerNode; next: number } {
  const tag = buf[offset] ?? 0;
  const lenByte = buf[offset + 1] ?? 0;
  let pos = offset + 2;
  let len = lenByte;
  if (lenByte & 0x80) {
    const n = lenByte & 0x7f;
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + (buf[pos++] ?? 0);
  }
  const body = buf.subarray(pos, pos + len);
  const children: BerNode[] = [];
  if (tag === 0x30 || tag === 0xa0 || tag === 0xa1 || tag === 0xa2 || tag === 0xa4 || tag === 0xa7) {
    let p = 0;
    while (p < body.length) {
      const r = berParse(body, p);
      children.push(r.node);
      p = r.next;
    }
  }
  return { node: { tag, body, children, raw: buf.subarray(offset, pos + len) }, next: pos + len };
}
function berIntVal(node: BerNode): number {
  let v = 0;
  for (const b of node.body) v = v * 256 + b;
  return v;
}
function berOidVal(node: BerNode): string {
  const first = node.body[0] ?? 0;
  const parts = [Math.floor(first / 40), first % 40];
  let v = 0;
  for (const b of node.body.subarray(1)) {
    v = v * 128 + (b & 0x7f);
    if (!(b & 0x80)) { parts.push(v); v = 0; }
  }
  return parts.join(".");
}
function berValue(node: BerNode): string {
  if (node.tag === 0x02 || node.tag === 0x41 || node.tag === 0x42 || node.tag === 0x43) {
    return String(berIntVal(node));
  }
  if (node.tag === 0x06) return berOidVal(node);
  if (node.tag === 0x40) return [...node.body].join(".");
  return node.body.toString("utf8");
}
function varbindsOf(pdu: BerNode): { oid: string; value: string }[] {
  const list = pdu.children[pdu.children.length - 1];
  if (!list) return [];
  return list.children.map((vb) => ({
    oid: vb.children[0] ? berOidVal(vb.children[0]) : "",
    value: vb.children[1] ? berValue(vb.children[1]) : "",
  })).filter((v) => v.oid);
}

/** SNMP v2c GET request (polling) for one OID. */
export function snmpGetPacket(community: string, oid: string, requestId: number): Buffer {
  const varbind = berTlv(0x30, Buffer.concat([berOid(oid), Buffer.from([0x05, 0x00])]));
  const pdu = berTlv(0xa0, Buffer.concat([
    berInt(requestId), berInt(0), berInt(0), berTlv(0x30, varbind),
  ]));
  return berTlv(0x30, Buffer.concat([berInt(1), berTlv(0x04, Buffer.from(community)), pdu]));
}

export interface SnmpDecoded {
  version: number; community: string | null; user: string | null;
  pduType: number; varbinds: { oid: string; value: string }[];
  enterprise: string; genericTrap: number; specificTrap: number; agentAddress: string;
}
export interface SnmpV3Creds {
  user: string; authProtocol?: "md5" | "sha1" | "sha256";
  authKey?: string; privProtocol?: "aes128" | "des"; privKey?: string;
}
function usmPasswordToKey(password: string, protocol: string): Buffer {
  const hash = protocol === "md5" ? "md5" : protocol === "sha256" ? "sha256" : "sha1";
  const pw = Buffer.from(password, "utf8");
  const buf = Buffer.alloc(1024 * 1024);
  for (let i = 0; i < buf.length; i++) buf[i] = pw[i % pw.length] ?? 0;
  return createHash(hash).update(buf).digest();
}
function usmLocalize(password: string, engineId: Buffer, protocol: string): Buffer {
  const hash = protocol === "md5" ? "md5" : protocol === "sha256" ? "sha256" : "sha1";
  const ku = usmPasswordToKey(password, protocol);
  return createHash(hash).update(Buffer.concat([ku, engineId, ku])).digest();
}
/** Decode one SNMP message: v1/v2c trap/response, v3 USM (auth verified,
 * AES-128/DES priv decrypted with the sealed keys). Throws on a bad
 * community/user/auth so the listener drops forged traps. */
export function decodeSnmpMessage(
  buf: Buffer, opts: { community?: string; v3?: SnmpV3Creds | null } = {},
): SnmpDecoded {
  const { node: msg } = berParse(buf);
  if (msg.tag !== 0x30 || msg.children.length < 3) throw new Error("not an SNMP message");
  const version = berIntVal(msg.children[0] as BerNode);
  if (version === 0 || version === 1) {
    const community = (msg.children[1] as BerNode).body.toString("utf8");
    if (opts.community && community !== opts.community) throw new Error("SNMP community refused");
    const pdu = msg.children[2] as BerNode;
    if (pdu.tag === 0xa4) { // v1 trap
      return {
        version, community, user: null, pduType: pdu.tag, varbinds: varbindsOf(pdu),
        enterprise: pdu.children[0] ? berOidVal(pdu.children[0]) : "",
        agentAddress: pdu.children[1] ? berValue(pdu.children[1]) : "",
        genericTrap: pdu.children[2] ? berIntVal(pdu.children[2]) : 6,
        specificTrap: pdu.children[3] ? berIntVal(pdu.children[3]) : 0,
      };
    }
    const vbs = varbindsOf(pdu);
    const trapOid = vbs.find((v) => v.oid === "1.3.6.1.6.3.1.1.4.1.0")?.value ?? "";
    return {
      version, community, user: null, pduType: pdu.tag, varbinds: vbs,
      enterprise: trapOid, genericTrap: trapOid ? 6 : 0, specificTrap: 0, agentAddress: "",
    };
  }
  if (version !== 3) throw new Error(`unsupported SNMP version ${version}`);
  // v3: headerData SEQ, securityParameters OCTET STRING (USM SEQ), scopedPDU/encrypted
  const secParams = berParse((msg.children[2] as BerNode).body).node;
  const engineId = (secParams.children[0] as BerNode).body;
  const user = (secParams.children[3] as BerNode).body.toString("utf8");
  const authParams = (secParams.children[4] as BerNode).body;
  const privParams = (secParams.children[5] as BerNode).body;
  const creds = opts.v3;
  if (!creds || creds.user !== user) throw new Error("SNMPv3 user refused");
  const flags = (msg.children[1] as BerNode).children[2]?.body[0] ?? 0;
  const authFlag = (flags & 0x01) !== 0;
  const privFlag = (flags & 0x02) !== 0;
  if (creds.authKey && !authFlag) throw new Error("SNMPv3 authentication required");
  if (creds.privKey && !privFlag) throw new Error("SNMPv3 privacy required");
  if (authFlag) {
    if (!creds.authKey) throw new Error("SNMPv3 auth key not configured");
    const protocol = creds.authProtocol ?? "sha1";
    const kul = usmLocalize(creds.authKey, engineId, protocol);
    const zeroed = Buffer.from(buf);
    const at = zeroed.indexOf(authParams);
    if (at < 0) throw new Error("SNMPv3 auth params not found");
    zeroed.fill(0, at, at + authParams.length);
    const mac = createHmac(protocol === "md5" ? "md5" : protocol === "sha256" ? "sha256" : "sha1",
      kul.subarray(0, protocol === "md5" ? 16 : protocol === "sha256" ? 32 : 20)).update(zeroed).digest();
    const expected = mac.subarray(0, authParams.length);
    if (expected.length !== authParams.length || !timingSafeEqual(expected, authParams)) {
      throw new Error("SNMPv3 authentication failed");
    }
  }
  let scoped = msg.children[3] as BerNode;
  if (privFlag) {
    if (!creds.privKey) throw new Error("SNMPv3 priv key not configured");
    const protocol = creds.authProtocol ?? "sha1";
    const kul = usmLocalize(creds.privKey, engineId, protocol);
    const boots = berIntVal(secParams.children[1] as BerNode);
    const time = berIntVal(secParams.children[2] as BerNode);
    let plain: Buffer;
    if ((creds.privProtocol ?? "aes128") === "des") {
      const iv = Buffer.alloc(8);
      for (let i = 0; i < 8; i++) iv[i] = (kul[8 + i] ?? 0) ^ (privParams[i] ?? 0);
      const d = createDecipheriv("des-cbc", kul.subarray(0, 8), iv);
      d.setAutoPadding(false);
      plain = Buffer.concat([d.update(scoped.body), d.final()]);
    } else {
      const iv = Buffer.alloc(16);
      iv.writeUInt32BE(boots, 0); iv.writeUInt32BE(time, 4);
      privParams.copy(iv, 8, 0, 8);
      const d = createDecipheriv("aes-128-cfb", kul.subarray(0, 16), iv);
      plain = Buffer.concat([d.update(scoped.body), d.final()]);
    }
    scoped = berParse(plain).node;
  }
  const pdu = scoped.children[2] as BerNode;
  const vbs = varbindsOf(pdu);
  const trapOid = vbs.find((v) => v.oid === "1.3.6.1.6.3.1.1.4.1.0")?.value ?? "";
  return {
    version, community: null, user, pduType: pdu.tag, varbinds: vbs,
    enterprise: trapOid, genericTrap: trapOid ? 6 : 0, specificTrap: 0, agentAddress: "",
  };
}

/* ---- MQTT consumer framing (package 56 inbound side) ---- */
function mqttRemainingLength(n: number): Buffer {
  const out: number[] = [];
  let v = n;
  do { let b = v % 128; v = Math.floor(v / 128); if (v > 0) b |= 0x80; out.push(b); } while (v > 0);
  return Buffer.from(out);
}
function mqttField(v: string): Buffer {
  const b = Buffer.from(v, "utf8");
  return Buffer.concat([Buffer.from([b.length >> 8, b.length & 0xff]), b]);
}
export function mqttSubscribePacket(topic: string, packetId: number, qos: 0 | 1 = 1): Buffer {
  const body = Buffer.concat([
    Buffer.from([packetId >> 8, packetId & 0xff]), mqttField(topic), Buffer.from([qos]),
  ]);
  return Buffer.concat([Buffer.from([0x82]), mqttRemainingLength(body.length), body]);
}
export function mqttPubackPacket(packetId: number): Buffer {
  return Buffer.from([0x40, 0x02, packetId >> 8, packetId & 0xff]);
}
export interface MqttPacket {
  type: number; topic: string | null; payload: string; packetId: number; qos: number;
  consumed: number; connackRc: number | null;
}
/** Parse one MQTT packet from a stream buffer; null = need more bytes. */
export function parseMqttPacket(buf: Buffer): MqttPacket | null {
  if (buf.length < 2) return null;
  let len = 0; let mult = 1; let pos = 1;
  for (;;) {
    const b = buf[pos++];
    if (b === undefined) return null;
    len += (b & 0x7f) * mult; mult *= 128;
    if (!(b & 0x80)) break;
    if (pos > 5) throw new Error("bad MQTT remaining length");
  }
  if (len > 1048576) throw new Error("MQTT packet exceeds the 1 MiB cap");
  if (buf.length < pos + len) return null;
  const type = (buf[0] ?? 0) >> 4;
  const qos = ((buf[0] ?? 0) >> 1) & 0x03;
  const body = buf.subarray(pos, pos + len);
  let topic: string | null = null; let packetId = 0; let payload = "";
  if (type === 3) { // PUBLISH
    const tlen = ((body[0] ?? 0) << 8) | (body[1] ?? 0);
    topic = body.subarray(2, 2 + tlen).toString("utf8");
    let off = 2 + tlen;
    if (qos > 0) { packetId = ((body[off] ?? 0) << 8) | (body[off + 1] ?? 0); off += 2; }
    payload = body.subarray(off).toString("utf8");
  }
  const connackRc = type === 2 ? (body[1] ?? 255) : null;
  return { type, topic, payload, packetId, qos, consumed: pos + len, connackRc };
}
