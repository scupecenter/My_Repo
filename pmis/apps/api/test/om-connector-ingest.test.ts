import { describe, expect, it } from "vitest";
import { createCipheriv, createHash, createHmac } from "node:crypto";
import {
  crc32c, decodeRecordBatches, encodeRecordBatch, kafkaPartitionForKey,
  kafkaTransportVerdict, parseKafkaBrokers,
} from "../src/om/kafka-native";
import {
  OM_METRICS_CATALOG, allowedSourcesValid, applyFieldMapping, clearOnRestore, configFingerprint, decodeSnmpMessage,
  dedupeKeyOf, deliveryVerdict, machineAuthOk, mqttConnectPacket,
  mqttPublishPacket, mqttSubscribePacket, parseCsvAlarms, parseJsonAlarms, parseMqttPacket,
  mqttTransportVerdict, ossNextOffset, parseSyslog, parseTelemetryReadings, parseTmf642Alarm, rateVerdict, snmpGetPacket, sourceAllowed,
  snmpTrapToAlarm, stormVerdict, unmappedResolution,
} from "../src/om/om-connector-ingest.rules";

/** Packages 29/44/56 acceptance (pure layer; DB doors run in CI exact-head). */
describe("om connector ingest 29/44/56", () => {
  it("TMF642 alarm maps to the one om_noc_events envelope, asset truth untouched", () => {
    const a = parseTmf642Alarm({
      id: "alm-1", alarmedObject: { id: "site-7" }, perceivedSeverity: "critical",
      alarmType: "powerAlarm", probableCause: "mainsFail", state: "raised",
      alarmRaisedTime: "2026-12-27T10:00:00Z",
    }, 3);
    expect(a).toMatchObject({ region_id: 3, source_ref: "alm-1", site_code: "site-7", severity: "critical", alarm_code: "mainsFail", source_system: "oss" });
    expect(dedupeKeyOf(a)).toContain("alm-1");
  });

  it("TMF642 cleared state closes the row (clear on restore)", () => {
    const a = parseTmf642Alarm({ id: "alm-1", perceivedSeverity: "cleared", state: "cleared", alarmClearedTime: "2026-12-27T11:00:00Z", alarmRaisedTime: "2026-12-27T10:00:00Z" }, 3);
    expect(clearOnRestore(a)).toBe(true);
    expect(a.restored_at).toBe("2026-12-27T11:00:00Z");
  });

  it("JSON and CSV endpoint parsers accept batches, reject foreign rows", () => {
    const json = parseJsonAlarms([{ source_ref: "a1", severity: "high", started_at: "2026-12-27T10:00:00Z" }], 1);
    expect(json.alarms).toHaveLength(1);
    const csv = parseCsvAlarms("source_ref,severity,started_at,site_code\na2,low,2026-12-27T10:00:00Z,S1\nbad,urgent,2026-12-27T10:00:00Z,S2\n", 1);
    expect(csv.alarms).toHaveLength(1);
    expect(csv.rejected).toHaveLength(1);
  });

  it("machine HMAC auth is constant-time and timestamp-bound", () => {
    const body = "{\"x\":1}";
    const ts = "1798360000";
    const sig = createHmac("sha256", "sealed-secret").update(`${ts}.${body}`).digest("hex");
    expect(machineAuthOk("sealed-secret", ts, body, sig, 1798360000)).toBe(true);
    expect(machineAuthOk("sealed-secret", ts, body, sig, 1798361000)).toBe(false);
    expect(machineAuthOk("wrong", ts, body, sig, 1798360000)).toBe(false);
  });

  it("storm window dedupes and rate limit refuses beyond the cap", () => {
    expect(stormVerdict(5, 15, 10).collapse).toBe(true);
    expect(stormVerdict(20, 15, 10).collapse).toBe(false);
    expect(rateVerdict(600, 600).allowed).toBe(false);
    expect(rateVerdict(599, 600).allowed).toBe(true);
  });

  it("SNMP trap and Syslog land in the same envelope, unmapped stays unmapped", () => {
    const trap = snmpTrapToAlarm({ enterprise: "1.3.6.1.4.1.9", genericTrap: 2, specificTrap: 0, agentAddress: "10.0.0.9", varbinds: [{ oid: "1.3.6.1.2.1.1.5.0", value: "rtr-9" }] }, 2, "2026-12-27T10:00:00Z");
    expect(trap.source_system).toBe("nms");
    expect(unmappedResolution(trap, null)).toBe("unmapped");
    expect(unmappedResolution(trap, "site-uuid")).toBe("mapped");
    const sys = parseSyslog("<134>1 2026-12-27T10:00:00Z host1 app 123 ID1 - link down", 2);
    expect(sys.severity).toBe("low");
    expect(sys.source_ref).toContain("host1");
  });

  it("native Kafka record batch round-trips with CRC32C and murmur2 partition", () => {
    const batch = encodeRecordBatch("k1", JSON.stringify({ severity: "high" }), 1798360000000);
    expect(batch.readInt8(16)).toBe(2);
    expect(batch.readUInt32BE(17)).toBe(crc32c(batch.subarray(21)));
    const records = decodeRecordBatches(batch, "om.alarms", 0);
    expect(records).toHaveLength(1);
    expect(records[0]?.key).toBe("k1");
    expect(JSON.parse(records[0]?.value ?? "{}")).toEqual({ severity: "high" });
    expect(kafkaPartitionForKey("k1", 6)).toBeGreaterThanOrEqual(0);
    expect(kafkaPartitionForKey("k1", 6)).toBeLessThan(6);
    expect(parseKafkaBrokers("broker1:9092, broker2")).toEqual([
      { host: "broker1", port: 9092 }, { host: "broker2", port: 9092 },
    ]);
    const pkt = mqttPublishPacket("om/alarms", "{\"k\":1}", 1, 7);
    expect(pkt[0]).toBe(0x32);
  });

  it("native Kafka refuses a sealed SASL password over plain TCP", () => {
    expect(kafkaTransportVerdict({
      brokers: ["b:9092"], tls: false, saslMechanism: "SCRAM-SHA-256",
      username: "om", password: "sealed",
    }).ok).toBe(false);
    expect(kafkaTransportVerdict({
      brokers: ["b:9093"], tls: true, saslMechanism: "SCRAM-SHA-256",
      username: "om", password: "sealed",
    }).ok).toBe(true);
    expect(kafkaTransportVerdict({ brokers: [], tls: false }).ok).toBe(false);
  });

  it("custom field mapping + conflict policy apply before validation", () => {
    const mapping = {
      fields: { source_ref: "alarm.id", severity: "alarm.level" },
      custom_fields: { vendor_ticket: "alarm.ticket" },
      conflict_policy: "reject" as const,
    };
    const ok = parseJsonAlarms(
      [{ alarm: { id: "a9", level: "high", ticket: "VT-1" }, started_at: "2026-12-27T10:00:00Z", asset_ref: "GEN-7" }],
      1, mapping);
    expect(ok.alarms[0]?.custom).toEqual({ vendor_ticket: "VT-1" });
    expect(ok.alarms[0]?.asset_ref).toBe("GEN-7");
    expect(ok.alarms[0]?.conflict_policy).toBe("reject");
    const clash = parseJsonAlarms(
      [{ source_ref: "other", alarm: { id: "a9", level: "high" }, started_at: "2026-12-27T10:00:00Z" }],
      1, mapping);
    expect(clash.alarms).toHaveLength(0);
    expect(clash.rejected[0]?.error).toContain("conflict");
    const local = applyFieldMapping(
      { severity: "low", alarm: { level: "high" } },
      { fields: { severity: "alarm.level" }, conflict_policy: "local_wins" });
    expect(local.severity).toBe("low");
  });

  it("MQTT CONNECT packet frames protocol name and flags; unmapped needs a real link", () => {
    const pkt = mqttConnectPacket("om-bridge", "user", "pass");
    expect(pkt[0]).toBe(0x10);
    expect(pkt.includes(Buffer.from("MQTT"))).toBe(true);
    const a = parseSyslog("<134>1 2026-12-27T10:00:00Z host1 app 1 ID1 - down", 1);
    expect(unmappedResolution({ ...a, site_code: "S1" }, null)).toBe("unmapped");
  });
  it("metrics catalog and config fingerprint are stable and secret-free", () => {
    expect(OM_METRICS_CATALOG.length).toBeGreaterThanOrEqual(8);
    const fp = configFingerprint({ enabled: true, host: "oss.example" });
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
    expect(configFingerprint({ host: "oss.example", enabled: true })).toBe(fp);
  });

  it("field mapping translates vendor rows before validation (package 29)", () => {
    const mapping = {
      fields: { source_ref: "alarm.id", severity: "alarm.sev", started_at: "alarm.when", site_code: "site" },
      severity_values: { MAJ: "high" },
    };
    const out = parseJsonAlarms(
      [{ alarm: { id: "v1", sev: "MAJ", when: "2026-12-27T10:00:00Z" }, site: "S9" }], 1, mapping);
    expect(out.alarms[0]).toMatchObject({ source_ref: "v1", severity: "high", site_code: "S9" });
    expect(applyFieldMapping({ a: 1 }, { fields: { evil: "a" } })).toEqual({ a: 1 });
  });

  it("telemetry ingest accepts catalog metrics only, dedupe derived (package 29)", () => {
    const out = parseTelemetryReadings([
      { metric_code: "battery_pct", value: 55, recorded_at: "2026-12-27T10:00:00Z", site_code: "S1" },
      { metric_code: "made_up", value: 1, recorded_at: "2026-12-27T10:00:00Z" },
    ], 2);
    expect(out.readings).toHaveLength(1);
    expect(out.readings[0]).toMatchObject({ metric_code: "battery_pct", unit: "%" });
    expect(out.readings[0]?.dedupe_key).toContain("battery_pct");
    expect(out.rejected).toHaveLength(1);
  });

  it("delivery verdict retries with backoff then dead-letters (package 56)", () => {
    expect(deliveryVerdict(1, 5)).toEqual({ state: "retry", backoffSeconds: 5 });
    expect(deliveryVerdict(5, 5).state).toBe("dead");
  });

  it("SNMP polling packet decodes; a wrong community is refused (package 44)", () => {
    const pkt = snmpGetPacket("sealed-community", "1.3.6.1.2.1.1.5.0", 7);
    const decoded = decodeSnmpMessage(pkt, { community: "sealed-community" });
    expect(decoded.version).toBe(1);
    expect(decoded.varbinds[0]?.oid).toBe("1.3.6.1.2.1.1.5.0");
    expect(() => decodeSnmpMessage(pkt, { community: "wrong" })).toThrow(/community/);
  });

  it("SNMPv3 trap: USM auth verified and AES priv decrypted; wrong key refused", () => {
    const len = (n: number) => (n < 128 ? Buffer.from([n]) : Buffer.from([0x81, n]));
    const tlv = (t: number, b: Buffer) => Buffer.concat([Buffer.from([t]), len(b.length), b]);
    const int = (n: number) => tlv(2, Buffer.from([n]));
    const oct = (v: string | Buffer) => tlv(4, Buffer.isBuffer(v) ? v : Buffer.from(v));
    const oid = (o: string) => {
      const p = o.split(".").map(Number); const out = [(p[0] ?? 0) * 40 + (p[1] ?? 0)];
      for (const x of p.slice(2)) { const e = [x & 0x7f]; let v = x >> 7; while (v) { e.unshift((v & 0x7f) | 0x80); v >>= 7; } out.push(...e); }
      return tlv(6, Buffer.from(out));
    };
    const kul = (pw: string, eid: Buffer) => {
      const buf = Buffer.alloc(1048576); const p = Buffer.from(pw);
      for (let i = 0; i < buf.length; i++) buf[i] = p[i % p.length] ?? 0;
      const ku = createHash("sha1").update(buf).digest();
      return createHash("sha1").update(Buffer.concat([ku, eid, ku])).digest();
    };
    const engineId = Buffer.from("8000000001020304", "hex");
    const vb = tlv(0x30, Buffer.concat([oid("1.3.6.1.6.3.1.1.4.1.0"), oid("1.3.6.1.4.1.9.0.1")]));
    const pdu = tlv(0xa7, Buffer.concat([int(5), int(0), int(0), tlv(0x30, vb)]));
    const scoped = tlv(0x30, Buffer.concat([oct(engineId), oct(""), pdu]));
    const salt = Buffer.from("0102030405060708", "hex");
    const iv = Buffer.alloc(16); iv.writeUInt32BE(1, 0); iv.writeUInt32BE(100, 4); salt.copy(iv, 8);
    const cipher = createCipheriv("aes-128-cfb", kul("privpass123", engineId).subarray(0, 16), iv);
    const enc = Buffer.concat([cipher.update(scoped), cipher.final()]);
    const header = tlv(0x30, Buffer.concat([int(1), int(127), oct(Buffer.from([0x03])), int(3)]));
    const build = (auth: Buffer) => tlv(0x30, Buffer.concat([
      int(3), header,
      oct(tlv(0x30, Buffer.concat([oct(engineId), int(1), int(100), oct("nocuser"), oct(auth), oct(salt)]))),
      oct(enc),
    ]));
    const mac = createHmac("sha1", kul("authpass123", engineId).subarray(0, 20))
      .update(build(Buffer.alloc(12))).digest().subarray(0, 12);
    const msg = build(mac);
    const creds = { user: "nocuser", authProtocol: "sha1" as const, authKey: "authpass123", privProtocol: "aes128" as const, privKey: "privpass123" };
    expect(decodeSnmpMessage(msg, { v3: creds }).enterprise).toBe("1.3.6.1.4.1.9.0.1");
    expect(() => decodeSnmpMessage(msg, { v3: { ...creds, authKey: "wrong" } })).toThrow(/authentication/);
  });

  it("pagination is unlimited: every inbound row is processed (packages 29/56)", () => {
    const rows = Array.from({ length: 2501 }, (_, i) => ({
      source_ref: `a${i}`, severity: "low", started_at: "2026-12-27T10:00:00Z",
    }));
    const out = parseJsonAlarms(rows, 1);
    expect(out.alarms).toHaveLength(2501);
    expect(out.rejected).toHaveLength(0);
    const tel = parseTelemetryReadings(
      Array.from({ length: 2501 }, (_, i) => ({ metric_code: "battery_pct", value: 1, recorded_at: "2026-12-27T10:00:00Z", source_ref: `s${i}` })), 1);
    expect(tel.readings).toHaveLength(2501);
    expect(tel.rejected).toHaveLength(0);
    const csv = parseCsvAlarms(
      "source_ref,severity,started_at\n" + rows.map((r) => `${r.source_ref},low,2026-12-27T10:00:00Z`).join("\n"), 1);
    expect(csv.alarms).toHaveLength(2501);
  });

  it("fingerprint is nested-stable; MQTT CONNACK refusal is visible (packages 29/56)", () => {
    expect(configFingerprint({ a: { y: 1, x: 2 } })).toBe(configFingerprint({ a: { x: 2, y: 1 } }));
    const refused = parseMqttPacket(Buffer.from([0x20, 0x02, 0x00, 0x05]));
    expect(refused?.connackRc).toBe(5);
    expect(parseMqttPacket(Buffer.from([0x20, 0x02, 0x00, 0x00]))?.connackRc).toBe(0);
    expect(() => parseMqttPacket(Buffer.from([0x30, 0xff, 0xff, 0xff, 0x7f]))).toThrow(/1 MiB/);
  });

  it("Syslog/SNMP allowlist is fail-closed, exact IP and CIDR (package 44)", () => {
    expect(sourceAllowed("10.0.0.9", [])).toBe(false);
    expect(sourceAllowed("10.0.0.9", ["10.0.0.9"])).toBe(true);
    expect(sourceAllowed("10.0.0.9", ["10.0.0.0/24"])).toBe(true);
    expect(sourceAllowed("10.0.1.9", ["10.0.0.0/24"])).toBe(false);
    expect(sourceAllowed("::ffff:10.0.0.9", ["10.0.0.9"])).toBe(true);
    expect(allowedSourcesValid([])).toBe(false);
    expect(allowedSourcesValid(["10.0.0.0/24"])).toBe(true);
    expect(allowedSourcesValid(["not-an-ip"])).toBe(false);
  });

  it("MQTT password never travels plain TCP; TLS defaults to 8883 (package 56)", () => {
    expect(mqttTransportVerdict({ mqtt_tls: false }, true).ok).toBe(false);
    expect(mqttTransportVerdict({ mqtt_tls: false }, false)).toMatchObject({ ok: true, port: 1883 });
    expect(mqttTransportVerdict({ mqtt_tls: true }, true)).toMatchObject({ ok: true, tls: true, port: 8883 });
    expect(mqttTransportVerdict({ mqtt_tls: true, mqtt_port: 8884 }, true).port).toBe(8884);
  });

  it("OSS polling pagination is unlimited until a short page (package 29)", () => {
    expect(ossNextOffset(0, 1000, 1000)).toBe(1000);
    expect(ossNextOffset(0, 1000, 999)).toBeNull();
    expect(ossNextOffset(900000, 1000, 1000)).toBe(901000);
  });

  it("MQTT consumer framing: subscribe packet + publish parse (package 56)", () => {
    expect(mqttSubscribePacket("om/alarms", 7)[0]).toBe(0x82);
    const pkt = parseMqttPacket(mqttPublishPacket("om/alarms", "{\"a\":1}", 1, 9));
    expect(pkt).toMatchObject({ type: 3, topic: "om/alarms", payload: "{\"a\":1}", packetId: 9 });
    expect(parseMqttPacket(Buffer.from([0x32, 0x05, 0x00]))).toBeNull();
  });
});
