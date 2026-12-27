import { describe, expect, it } from "vitest";
import {
  icapChunkedBody, icapRequest, mergeScanVerdicts, ocrConfigVerdict, ocrRuntimeGate, paginateScanLog,
  parseIcapResponse, quotaVerdict, scanConfigFingerprint, scanGateVerdict,
  validateClamdEndpoint, validateFieldMapping, validateIcapUrl, validateScanConfig,
  validateVirusTotalBase, virusTotalUploadBody, virusTotalVerdict,
} from "../src/documents/scan-connectors.rules";
import { SettingsScanner } from "../src/documents/storage.service";

/** Packages 30/58 acceptance (pure layer; socket/HTTP doors run in CI). */
describe("scan connectors 30/58", () => {
  it("unscanned is never clean: merge keeps quarantine until every scanner passes", () => {
    expect(mergeScanVerdicts(["clean", "pending_rescan"])).toBe("pending_rescan");
    expect(mergeScanVerdicts(["clean", "clean"])).toBe("clean");
    expect(mergeScanVerdicts(["clean", "infected"])).toBe("infected");
    expect(mergeScanVerdicts([])).toBe("pending_rescan");
  });
  it("VirusTotal analysis stats map to a verdict with signature", () => {
    expect(virusTotalVerdict({ malicious: 3, suspicious: 0, harmless: 60 }).status).toBe("infected");
    expect(virusTotalVerdict({ malicious: 0, suspicious: 0, harmless: 60 }).status).toBe("clean");
    expect(virusTotalVerdict({ malicious: 0, suspicious: 2, harmless: 60 }).status).toBe("pending_rescan");
  });
  it("ICAP REQMOD request and 204/200 response parsing", () => {
    const req = icapRequest("icap://scan.local:1344/avscan", "file.bin", 1234);
    expect(req).toContain("REQMOD icap://scan.local:1344/avscan ICAP/1.0");
    expect(req).toContain("Encapsulated:");
    expect(parseIcapResponse("ICAP/1.0 204 No Content\r\n\r\n").status).toBe("clean");
    expect(parseIcapResponse("ICAP/1.0 200 OK\r\nX-Virus-ID: Eicar\r\n\r\n").status).toBe("infected");
    expect(parseIcapResponse("ICAP/1.0 500 Error\r\n\r\n").status).toBe("pending_rescan");
  });
  it("ICAP body framing carries the real bytes chunked", () => {
    const framed = icapChunkedBody(Buffer.from("hello"));
    expect(framed.toString("utf8")).toBe("5\r\nhello\r\n0\r\n\r\n");
  });
  it("quota and OCR config verdicts are explicit", () => {
    expect(quotaVerdict(500, 500).allowed).toBe(false);
    expect(quotaVerdict(499, 500).allowed).toBe(true);
    expect(ocrConfigVerdict({ enabled: true, languages: ["ara", "eng"] }).ok).toBe(true);
    expect(ocrConfigVerdict({ enabled: true, languages: [] }).ok).toBe(false);
    expect(ocrConfigVerdict({ enabled: false, languages: [] }).ok).toBe(true);
  });
  it("field mapping + conflict policy map provider stats locally", () => {
    const mapped = virusTotalVerdict({ bad: 2, ok: 10 } as never, { malicious: "bad", harmless: "ok" });
    expect(mapped.status).toBe("infected");
    expect(mergeScanVerdicts(["clean", "pending_rescan"], "pending_wins")).toBe("pending_rescan");
    expect(mergeScanVerdicts(["infected", "pending_rescan"], "pending_wins")).toBe("pending_rescan");
    expect(mergeScanVerdicts(["infected", "clean"])).toBe("infected");
  });
  it("SSRF guards: VirusTotal base pinned, ICAP url validated", () => {
    expect(validateVirusTotalBase("https://www.virustotal.com").ok).toBe(true);
    expect(validateVirusTotalBase("https://evil.example").ok).toBe(false);
    expect(validateVirusTotalBase("http://www.virustotal.com").ok).toBe(false);
    expect(validateIcapUrl("icap://scan.local:1344/avscan").ok).toBe(true);
    expect(validateIcapUrl("icap://169.254.169.254:1344/").ok).toBe(false);
    expect(validateIcapUrl("https://scan.local/").ok).toBe(false);
    expect(validateIcapUrl("icap://user:pass@scan.local:1344/").ok).toBe(false);
    expect(validateIcapUrl("icap://scan.local:1344/avscan\r\nX-Evil: 1").ok).toBe(false);
    expect(validateIcapUrl("icap://[fe80::1]:1344/avscan").ok).toBe(false);
    expect(validateIcapUrl("icap://127.0.0.1:1344/avscan").url).toBe("icap://127.0.0.1:1344/avscan");
    expect(validateClamdEndpoint("127.0.0.1", 3310, 10000).ok).toBe(true);
    expect(validateClamdEndpoint("169.254.169.254", 3310, 10000).ok).toBe(false);
    expect(validateClamdEndpoint("clamd.local", 70000, 10000).ok).toBe(false);
    expect(validateClamdEndpoint("clamd.local", 3310, 10).ok).toBe(false);
  });
  it("test fingerprint gate: enabled only after a passed test on exact config", () => {
    const cfg = { enabled: true, daily_quota: 500, secret_set: true, secret_version: "a".repeat(64), test_fingerprint: "", test_ok: false, quota_used: 9 };
    const fp = scanConfigFingerprint(cfg);
    expect(scanGateVerdict({ ...cfg, test_fingerprint: fp, test_ok: true }).ok).toBe(true);
    expect(scanGateVerdict({ ...cfg, test_fingerprint: fp, test_ok: false }).ok).toBe(false);
    expect(scanGateVerdict({ ...cfg, daily_quota: 501, test_fingerprint: fp, test_ok: true }).ok).toBe(false);
    expect(scanGateVerdict({ ...cfg, secret_version: "b".repeat(64), test_fingerprint: fp, test_ok: true }).ok).toBe(false);
    // a Test passed while OFF proves the same config once enabled (no activation deadlock)
    const offFp = scanConfigFingerprint({ ...cfg, enabled: false });
    expect(offFp).toBe(fp);
    expect(scanGateVerdict({ ...cfg, enabled: true, test_fingerprint: offFp, test_ok: true }).ok).toBe(true);
    expect(scanGateVerdict({ ...cfg, enabled: false, test_fingerprint: fp, test_ok: true }).ok).toBe(false);
    // volatile quota/test fields never change the fingerprint
    expect(scanConfigFingerprint({ ...cfg, quota_used: 99, test_ok: true })).toBe(fp);
  });
  it("scan log pagination is bounded with a cursor", () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ id: String(i) }));
    const page = paginateScanLog(rows, 2, null);
    expect(page.items.map((r) => r.id)).toEqual(["0", "1"]);
    expect(page.next_cursor).toBe("1");
    expect(paginateScanLog(rows, 2, page.next_cursor).items.map((r) => r.id)).toEqual(["2", "3"]);
    expect(paginateScanLog(rows, 999, null).items).toHaveLength(5);
    const many = Array.from({ length: 250 }, (_, i) => ({ id: String(i + 1) }));
    expect(paginateScanLog(many, 200, null).items).toHaveLength(200);
    expect(paginateScanLog(many, 200, "200").items).toHaveLength(50);
    expect(paginateScanLog(rows, 2, "unknown-cursor")).toEqual({ items: [], next_cursor: null });
  });
  it("whole-config validation bounds every Settings field", () => {
    expect(validateScanConfig("documents.virustotal_icap", { enabled: false, daily_quota: 500 }).ok).toBe(true);
    expect(validateScanConfig("documents.virustotal_icap", { enabled: false, daily_quota: 0 }).ok).toBe(false);
    expect(validateScanConfig("documents.virustotal_icap", { enabled: true, daily_quota: 500 }).ok).toBe(false);
    expect(validateScanConfig("documents.scan_connectors", { enabled: true, clamav_enabled: false, ocr_enabled: false }).ok).toBe(false);
    expect(validateScanConfig("documents.scan_connectors", { enabled: true, ocr_enabled: true, languages: ["fra"] }).ok).toBe(false);
    expect(validateFieldMapping({ malicious: "bad", harmless: "bad" }).ok).toBe(false);
    expect(validateFieldMapping({ icap_virus_header: "X-Virus-ID" }).ok).toBe(true);
    expect(validateFieldMapping({ nope: "x" }).ok).toBe(false);
  });
  it("VirusTotal upload body carries the real bytes in one file part", () => {
    const { body, contentType } = virusTotalUploadBody("a b.bin", Buffer.from("hello"), "BOUNDARY");
    expect(contentType).toBe("multipart/form-data; boundary=BOUNDARY");
    expect(body.toString("utf8")).toContain('filename="a_b.bin"');
    expect(body.toString("utf8")).toContain("hello");
    expect(body.toString("utf8").endsWith("--BOUNDARY--\r\n")).toBe(true);
  });
  it("ICAP infection headers map through the custom field mapping", () => {
    expect(parseIcapResponse("ICAP/1.0 200 OK\r\nX-Custom-Virus: Eicar\r\n\r\n", "X-Custom-Virus").status).toBe("infected");
    expect(parseIcapResponse("ICAP/1.0 200 OK\r\nX-Infection-Found: Type=0; Resolution=2\r\n\r\n").status).toBe("infected");
    expect(parseIcapResponse("ICAP/1.0 200 OK\r\n\r\n").status).toBe("pending_rescan");
  });
  it("config fingerprint is stable and secret-free", () => {
    const fp = scanConfigFingerprint({ enabled: true, host: "clamd.local" });
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
    expect(scanConfigFingerprint({ host: "clamd.local", enabled: true })).toBe(fp);
  });
  it("OCR activates from Settings alone; the legacy switch neither activates nor blocks", () => {
    const cfg: Record<string, unknown> = { enabled: true, ocr_enabled: true, languages: ["ara"], test_ok: false };
    cfg.test_fingerprint = scanConfigFingerprint(cfg);
    cfg.test_ok = true;
    expect(ocrRuntimeGate(cfg)).toBe(true);
    expect(ocrRuntimeGate({ ...cfg, ocr_enabled: false })).toBe(false);
    expect(ocrRuntimeGate({ ...cfg, enabled: false })).toBe(false);
  });
  it("sealed secret expiry is validated and enforced at the gate", () => {
    const vt: Record<string, unknown> = { enabled: true, secret_set: true, secret_version: "a".repeat(64), secret_expires_at: "2000-01-01", test_ok: false };
    vt.test_fingerprint = scanConfigFingerprint(vt);
    vt.test_ok = true;
    expect(scanGateVerdict(vt).ok).toBe(false);
    expect(validateScanConfig("documents.virustotal_icap", { enabled: false, secret_expires_at: "not-a-date" }).ok).toBe(false);
    expect(validateScanConfig("documents.virustotal_icap", { enabled: false, secret_expires_at: "2999-01-01" }).ok).toBe(true);
    expect(validateScanConfig("documents.virustotal_icap", { enabled: false, secret_expires_at: null }).ok).toBe(true);
  });
  it("download quarantine arms only when a scanner is enabled with a passed Test", async () => {
    const scannerWith = (scan: Record<string, unknown>) => new SettingsScanner({
      client: { $queryRaw: async () => [{ value: scan }] },
    } as never);
    expect(await scannerWith({ enabled: false }).anyEnabled()).toBe(false);
    const cfg: Record<string, unknown> = { enabled: true, clamav_enabled: true, clamd_host: "127.0.0.1", clamd_port: 3310, test_ok: true };
    cfg.test_fingerprint = scanConfigFingerprint(cfg);
    expect(await scannerWith(cfg).anyEnabled()).toBe(true);
    expect(await scannerWith({ ...cfg, clamd_port: 3311 }).anyEnabled()).toBe(false);
  });
});
