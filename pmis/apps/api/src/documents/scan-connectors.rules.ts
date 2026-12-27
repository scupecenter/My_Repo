import { createHash } from "node:crypto";

/**
 * Packages 30/58 (carrier #4510): OCR + ClamAV activation from Settings and
 * advanced VirusTotal/ICAP scanning beside ClamAV. Pure verdict layer:
 * an unscanned file is NEVER clean (pending_rescan quarantine from #4510
 * stays until every enabled scanner passes), secrets are sealed in the
 * framework vault, zero env/daemon in the activation path.
 */
export type ScanStatus = "clean" | "pending_rescan" | "infected";

export function mergeScanVerdicts(statuses: ScanStatus[]): ScanStatus {
  if (statuses.includes("infected")) return "infected";
  if (statuses.length === 0 || statuses.includes("pending_rescan")) return "pending_rescan";
  return "clean";
}

export interface VtStats { malicious?: number; suspicious?: number; harmless?: number; undetected?: number }
export function virusTotalVerdict(stats: VtStats): { status: ScanStatus; signature: string | null } {
  if ((stats.malicious ?? 0) > 0) return { status: "infected", signature: `virustotal:${stats.malicious} engines` };
  if ((stats.suspicious ?? 0) > 0) return { status: "pending_rescan", signature: null };
  if ((stats.harmless ?? 0) + (stats.undetected ?? 0) > 0) return { status: "clean", signature: null };
  return { status: "pending_rescan", signature: null };
}

/** ICAP (RFC 3507) REQMOD request head for one file scan. */
export function icapRequest(serviceUrl: string, fileName: string, sizeBytes: number): string {
  const safeName = fileName.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
  return [
    `REQMOD ${serviceUrl} ICAP/1.0`,
    "Host: icap",
    "Allow: 204",
    `X-File-Name: ${safeName}`,
    `Encapsulated: req-hdr=0, req-body=${sizeBytes}`,
    "", "",
  ].join("\r\n");
}

/** ICAP chunked body framing for the encapsulated file bytes. */
export function icapChunkedBody(content: Buffer): Buffer {
  const parts: Buffer[] = [];
  for (let off = 0; off < content.length; off += 65536) {
    const chunk = content.subarray(off, off + 65536);
    parts.push(Buffer.from(`${chunk.length.toString(16)}\r\n`, "ascii"), chunk, Buffer.from("\r\n", "ascii"));
  }
  parts.push(Buffer.from("0\r\n\r\n", "ascii"));
  return Buffer.concat(parts);
}

export function parseIcapResponse(head: string): { status: ScanStatus; signature: string | null } {
  const statusLine = head.split(/\r?\n/)[0] ?? "";
  const virus = /X-Virus-ID:\s*(.+)/i.exec(head)?.[1]?.trim().slice(0, 200) ?? null;
  if (/^ICAP\/1\.0 204\b/.test(statusLine)) return { status: "clean", signature: null };
  if (/^ICAP\/1\.0 200\b/.test(statusLine) && virus) return { status: "infected", signature: virus };
  return { status: "pending_rescan", signature: null };
}

export function quotaVerdict(usedToday: number, dailyLimit: number): { allowed: boolean; remaining: number } {
  return { allowed: usedToday < dailyLimit, remaining: Math.max(0, dailyLimit - usedToday) };
}

export function ocrConfigVerdict(cfg: { enabled?: boolean; languages?: string[] }): { ok: boolean; error: string | null } {
  if (cfg.enabled !== true) return { ok: true, error: null };
  const langs = (cfg.languages ?? []).filter((l) => /^[a-z]{3}$/.test(l));
  return langs.length > 0
    ? { ok: true, error: null }
    : { ok: false, error: "OCR needs at least one language (ara/eng) before activation" };
}

export function scanConfigFingerprint(config: Record<string, unknown>): string {
  const stable = JSON.stringify(Object.fromEntries(Object.entries(config).sort(([a], [b]) => a.localeCompare(b))));
  return createHash("sha256").update(stable).digest("hex");
}

export function backoffSeconds(attempt: number): number {
  return Math.min(3600, 5 * 2 ** Math.max(0, attempt - 1));
}
