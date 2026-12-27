import { describe, expect, it } from "vitest";
import {
  icapChunkedBody, icapRequest, mergeScanVerdicts, ocrConfigVerdict, parseIcapResponse,
  quotaVerdict, scanConfigFingerprint, virusTotalVerdict,
} from "../src/documents/scan-connectors.rules";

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
  it("config fingerprint is stable and secret-free", () => {
    const fp = scanConfigFingerprint({ enabled: true, host: "clamd.local" });
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
    expect(scanConfigFingerprint({ host: "clamd.local", enabled: true })).toBe(fp);
  });
});
