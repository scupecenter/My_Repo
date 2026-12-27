import { createHash } from "node:crypto";
import { connect } from "node:net";

/**
 * Packages 30/58 (carrier #4510): OCR + ClamAV activation from Settings and
 * advanced VirusTotal/ICAP scanning beside ClamAV. Pure verdict layer:
 * an unscanned file is NEVER clean (pending_rescan quarantine from #4510
 * stays until every enabled scanner passes), secrets are sealed in the
 * framework vault, zero env/daemon in the activation path.
 */
export type ScanStatus = "clean" | "pending_rescan" | "infected";

export type ConflictPolicy = "infected_wins" | "pending_wins";
export function mergeScanVerdicts(statuses: ScanStatus[], policy: ConflictPolicy = "infected_wins"): ScanStatus {
  if (policy === "pending_wins" && (statuses.length === 0 || statuses.includes("pending_rescan"))) return "pending_rescan";
  if (statuses.includes("infected")) return "infected";
  if (statuses.length === 0 || statuses.includes("pending_rescan")) return "pending_rescan";
  return "clean";
}

export interface VtStats { malicious?: number; suspicious?: number; harmless?: number; undetected?: number }
/** Field mapping: provider stat names (Settings field_mapping) -> local verdict fields. */
export function virusTotalVerdict(
  raw: Record<string, unknown>,
  fieldMapping: Record<string, string> = {},
): { status: ScanStatus; signature: string | null } {
  const pick = (field: keyof VtStats): number => {
    const src = fieldMapping[field] ?? field;
    const v = Number(raw[src] ?? 0);
    return Number.isFinite(v) && v > 0 ? v : 0;
  };
  const malicious = pick("malicious");
  if (malicious > 0) return { status: "infected", signature: `virustotal:${malicious} engines` };
  if (pick("suspicious") > 0) return { status: "pending_rescan", signature: null };
  if (pick("harmless") + pick("undetected") > 0) return { status: "clean", signature: null };
  return { status: "pending_rescan", signature: null };
}

/** SSRF pin: the sealed VirusTotal key is only ever sent to VirusTotal itself. */
export function validateVirusTotalBase(base: string): { ok: boolean; error: string | null } {
  try {
    const u = new URL(base);
    if (u.protocol !== "https:" || u.hostname !== "www.virustotal.com" || u.username || u.password
      || (u.port && u.port !== "443") || (u.pathname !== "/" && u.pathname !== "")) {
      return { ok: false, error: "virustotal_base_url must be https://www.virustotal.com" };
    }
    return { ok: true, error: null };
  } catch { return { ok: false, error: "virustotal_base_url is not a valid URL" }; }
}

/** SSRF guard for the admin-entered ICAP endpoint (self-hosted allowed, metadata/link-local refused). */
export function validateIcapUrl(raw: string): { ok: boolean; error: string | null; host?: string; port?: number } {
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    const port = Number(u.port || 1344);
    if (u.protocol !== "icap:" || u.username || u.password || !host
      || host === "metadata.google.internal" || host.startsWith("169.254.")
      || host === "0.0.0.0" || host === "::" || !(port >= 1 && port <= 65535)) {
      return { ok: false, error: "icap_url must be icap://host[:port]/service without credentials or a metadata/link-local host" };
    }
    return { ok: true, error: null, host, port };
  } catch { return { ok: false, error: "icap_url is not a valid URL" }; }
}

/** One ICAP REQMOD scan of the real file bytes; any failure is pending_rescan, never clean. */
export async function icapScanBytes(icapUrl: string, fileName: string, content: Buffer, timeoutMs = 30000): Promise<{ status: ScanStatus; signature: string | null }> {
  const v = validateIcapUrl(icapUrl);
  if (!v.ok || content.length === 0) return { status: "pending_rescan", signature: null };
  const httpHead = `POST /scan HTTP/1.1\r\nHost: icap\r\nContent-Length: ${content.length}\r\n\r\n`;
  const head = icapRequest(icapUrl, fileName, Buffer.byteLength(httpHead));
  const reply = await new Promise<string>((resolve) => {
    const sock = connect(v.port ?? 1344, v.host ?? "");
    const parts: Buffer[] = [];
    let settled = false;
    const done = () => { if (!settled) { settled = true; sock.destroy(); resolve(Buffer.concat(parts).toString("utf8")); } };
    sock.setTimeout(timeoutMs, done);
    sock.once("connect", () => { sock.write(head); sock.write(httpHead); sock.write(icapChunkedBody(content)); });
    sock.on("data", (d: Buffer) => { parts.push(d); if (Buffer.concat(parts).includes("\r\n\r\n")) done(); });
    sock.once("error", done);
    sock.once("close", done);
  });
  return parseIcapResponse(reply);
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

export function ocrConfigVerdict(cfg: { enabled?: boolean; ocr_enabled?: boolean; languages?: string[] }): { ok: boolean; error: string | null } {
  if (cfg.ocr_enabled !== true && cfg.enabled !== true) return { ok: true, error: null };
  if (cfg.ocr_enabled === false) return { ok: true, error: null };
  const langs = (cfg.languages ?? []).filter((l) => /^[a-z]{3}$/.test(l));
  return langs.length > 0
    ? { ok: true, error: null }
    : { ok: false, error: "OCR needs at least one language (ara/eng) before activation" };
}

const VOLATILE_KEYS = new Set(["test_fingerprint", "test_ok", "tested_at", "quota_day", "quota_used", "api_key"]);
/**
 * Fingerprint of the exact tested configuration. Volatile test/quota fields
 * and any plaintext secret are excluded; the sealed envelope contributes only
 * its hash, so rotating the secret re-arms the Test gate without exposing it.
 */
export function scanConfigFingerprint(config: Record<string, unknown>): string {
  const entries = Object.entries(config)
    .filter(([k]) => !VOLATILE_KEYS.has(k))
    .map(([k, v]) => [k, k === "api_key_envelope" && typeof v === "string" && v
      ? `sealed:${createHash("sha256").update(v).digest("hex")}` : v] as const)
    .sort(([a], [b]) => a.localeCompare(b));
  return createHash("sha256").update(JSON.stringify(Object.fromEntries(entries))).digest("hex");
}

/** Runtime/enable gate: enabled AND a passed Test on this exact fingerprint. */
export function scanGateVerdict(config: Record<string, unknown>): { ok: boolean; error: string | null } {
  if (config.enabled !== true) return { ok: false, error: "connector is off in Settings" };
  if (config.test_ok !== true || config.test_fingerprint !== scanConfigFingerprint(config)) {
    return { ok: false, error: "run Test Connection and pass it on this exact configuration before enabling" };
  }
  return { ok: true, error: null };
}

/** Bounded cursor pagination for the scan delivery log (newest first upstream). */
export function paginateScanLog<T extends { id: string }>(
  rows: T[], limit: number, cursor: string | null,
): { items: T[]; next_cursor: string | null } {
  const size = Math.min(100, Math.max(1, Math.floor(limit) || 20));
  const start = cursor ? rows.findIndex((r) => r.id === cursor) + 1 : 0;
  const items = rows.slice(start, start + size);
  return { items, next_cursor: start + size < rows.length ? (items[items.length - 1]?.id ?? null) : null };
}

export function backoffSeconds(attempt: number): number {
  return Math.min(3600, 5 * 2 ** Math.max(0, attempt - 1));
}
