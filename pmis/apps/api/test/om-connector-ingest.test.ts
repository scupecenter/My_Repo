import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import {
  OM_METRICS_CATALOG, clearOnRestore, configFingerprint, dedupeKeyOf, kafkaProducePayload,
  machineAuthOk, mqttConnectPacket, mqttPublishPacket, parseCsvAlarms, parseJsonAlarms, parseSyslog,
  parseTmf642Alarm, rateVerdict, snmpTrapToAlarm, stormVerdict, unmappedResolution,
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

  it("Kafka/MQTT bridge is OFF-shaped payload only, never a parallel outbox", () => {
    const p = kafkaProducePayload("om.alarms", { dedupe_key: "k1", severity: "high" });
    expect(p.records[0]?.key).toBe("k1");
    const pkt = mqttPublishPacket("om/alarms", "{\"k\":1}", 1, 7);
    expect(pkt[0]).toBe(0x32);
    expect(pkt.includes(Buffer.from("om/alarms"))).toBe(true);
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
});
