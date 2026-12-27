import { createHash, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { connect, isIP } from "node:net";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/pinned-https";

/**
 * Packages 30/58 (carrier #4510): OCR + ClamAV activation from Settings and
 * advanced VirusTotal/ICAP scanning beside ClamAV. Pure verdict layer plus
 * the two native wire clients (VirusTotal pinned-https, ICAP REQMOD):
 * an unscanned file is NEVER clean (pending_rescan quarantine from #4510
 * stays until every enabled scanner passes), the VirusTotal key is sealed
 * in the framework vault outside Settings, zero env/daemon in the
 * activation path.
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
const VT_FIELDS = ["malicious", "suspicious", "harmless", "undetected"] as const;
/** Custom field mapping is validated: known local fields, safe provider names, no two fields reading one source. */
export function validateFieldMapping(mapping: unknown): { ok: boolean; error: string | null } {
  if (mapping === undefined || mapping === null) return { ok: true, error: null };
  if (typeof mapping !== "object" || Array.isArray(mapping)) return { ok: false, error: "field_mapping must be an object" };
  const seen = new Set<string>();
  for (const [k, v] of Object.entries(mapping as Record<string, unknown>)) {
    if (k === "icap_virus_header") {
      if (typeof v !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(v)) return { ok: false, error: "field_mapping.icap_virus_header must be a header name" };
      continue;
    }
    if (!(VT_FIELDS as readonly string[]).includes(k)) return { ok: false, error: `field_mapping.${k} is not a VirusTotal verdict field` };
    if (typeof v !== "string" || !/^[A-Za-z0-9_.-]{1,64}$/.test(v)) return { ok: false, error: `field_mapping.${k} must name a provider field` };
    if (seen.has(v)) return { ok: false, error: "field_mapping maps two verdict fields to one provider field" };
    seen.add(v);
  }
  return { ok: true, error: null };
}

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
      || (u.port && u.port !== "443") || (u.pathname !== "/" && u.pathname !== "") || u.search || u.hash) {
      return { ok: false, error: "virustotal_base_url must be https://www.virustotal.com" };
    }
    return { ok: true, error: null };
  } catch { return { ok: false, error: "virustotal_base_url is not a valid URL" }; }
}

function isLinkLocalOrMetadata(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "metadata.google.internal" || h === "metadata" || h === "100.100.100.200") return true;
  if (/^169\.254\./.test(h) || h === "0.0.0.0" || h === "::") return true;
  if (/^fe[89ab][0-9a-f]:/.test(h) || h.startsWith("fe80:")) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
  if (mapped) return isLinkLocalOrMetadata(mapped[1]!);
  return false;
}

/** SSRF guard for the admin-entered ICAP endpoint (self-hosted/loopback allowed, metadata/link-local refused). Returns the normalized URL that is safe to put on the wire. */
export function validateIcapUrl(raw: string): { ok: boolean; error: string | null; host?: string; port?: number; url?: string } {
  if (/[\s\r\n]/.test(raw)) return { ok: false, error: "icap_url must not contain spaces or line breaks" };
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    const port = Number(u.port || 1344);
    if (u.protocol !== "icap:" || u.username || u.password || !host || u.hash
      || isLinkLocalOrMetadata(host) || !(port >= 1 && port <= 65535)) {
      return { ok: false, error: "icap_url must be icap://host[:port]/service without credentials or a metadata/link-local host" };
    }
    const path = u.pathname && u.pathname !== "/" ? u.pathname : "/avscan";
    const shownHost = host.includes(":") ? `[${host}]` : host;
    return { ok: true, error: null, host, port, url: `icap://${shownHost}:${port}${path}${u.search}` };
  } catch { return { ok: false, error: "icap_url is not a valid URL" }; }
}

/** ClamAV endpoint from Settings: a host name or IP (loopback/private self-hosted allowed), never metadata/link-local, bounded port/timeout. */
export function validateClamdEndpoint(host: unknown, port: unknown, timeoutMs: unknown): { ok: boolean; error: string | null } {
  const h = String(host ?? "").trim().toLowerCase();
  if (!h || h.length > 253 || /[\s/@:]/.test(h.replace(/^\[|\]$/g, "")) && isIP(h.replace(/^\[|\]$/g, "")) === 0) {
    return { ok: false, error: "clamd_host must be a host name or IP address" };
  }
  if (!/^[a-z0-9._-]+$/.test(h) && isIP(h) === 0) return { ok: false, error: "clamd_host must be a host name or IP address" };
  if (isLinkLocalOrMetadata(h)) return { ok: false, error: "clamd_host must not be a metadata/link-local address" };
  const p = Number(port ?? 3310);
  if (!Number.isInteger(p) || p < 1 || p > 65535) return { ok: false, error: "clamd_port must be between 1 and 65535" };
  const t = Number(timeoutMs ?? 10000);
  if (!Number.isFinite(t) || t < 1000 || t > 120000) return { ok: false, error: "timeout_ms must be between 1000 and 120000" };
  return { ok: true, error: null };
}

/** Resolve once, refuse metadata/link-local answers, connect only to a validated address (no DNS-rebinding window). */
async function pinnedIcapAddress(host: string): Promise<string | null> {
  if (isIP(host)) return isLinkLocalOrMetadata(host) ? null : host;
  try {
    const all = await lookup(host, { all: true, verbatim: true });
    if (all.length === 0 || all.some((a) => isLinkLocalOrMetadata(a.address))) return null;
    return all[0]!.address;
  } catch { return null; }
}

/** One ICAP REQMOD scan of the real file bytes; any failure is pending_rescan, never clean. */
export async function icapScanBytes(
  icapUrl: string, fileName: string, content: Buffer, timeoutMs = 30000, virusHeader = "X-Virus-ID",
): Promise<{ status: ScanStatus; signature: string | null }> {
  const v = validateIcapUrl(icapUrl);
  if (!v.ok || !v.url || content.length === 0) return { status: "pending_rescan", signature: null };
  const address = await pinnedIcapAddress(v.host ?? "");
  if (!address) return { status: "pending_rescan", signature: null };
  const httpHead = `POST /scan HTTP/1.1\r\nHost: icap\r\nContent-Length: ${content.length}\r\n\r\n`;
  const head = icapRequest(v.url, fileName, Buffer.byteLength(httpHead));
  const reply = await new Promise<string>((resolve) => {
    const sock = connect(v.port ?? 1344, address);
    const parts: Buffer[] = [];
    let settled = false;
    const done = () => { if (!settled) { settled = true; sock.destroy(); resolve(Buffer.concat(parts).toString("utf8")); } };
    sock.setTimeout(timeoutMs, done);
    sock.once("connect", () => { sock.write(head); sock.write(httpHead); sock.write(icapChunkedBody(content)); });
    sock.on("data", (d: Buffer) => {
      parts.push(d);
      const all = Buffer.concat(parts);
      if (all.length > 65536 || all.includes("\r\n\r\n")) done();
    });
    sock.once("error", done);
    sock.once("close", done);
  });
  return parseIcapResponse(reply, virusHeader);
}

/** ICAP OPTIONS probe on the pinned address; true only when the service answers ICAP/1.0. */
export async function icapOptions(icapUrl: string, timeoutMs = 10000): Promise<boolean> {
  const v = validateIcapUrl(icapUrl);
  if (!v.ok || !v.url) return false;
  const address = await pinnedIcapAddress(v.host ?? "");
  if (!address) return false;
  return new Promise<boolean>((resolve) => {
    const sock = connect(v.port ?? 1344, address);
    let settled = false;
    const done = (ok: boolean) => { if (!settled) { settled = true; sock.destroy(); resolve(ok); } };
    sock.setTimeout(timeoutMs, () => done(false));
    sock.once("connect", () => { sock.write(`OPTIONS ${v.url} ICAP/1.0\r\nHost: icap\r\n\r\n`); });
    sock.once("data", (d: Buffer) => done(d.toString("utf8").startsWith("ICAP/1.0")));
    sock.once("error", () => done(false));
    sock.once("close", () => done(false));
  });
}

/** ICAP (RFC 3507) REQMOD request head for one file scan. */
export function icapRequest(serviceUrl: string, fileName: string, sizeBytes: number): string {
  const safeName = fileName.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120) || "file.bin";
  const safeUrl = serviceUrl.replace(/[\s\r\n]/g, "");
  return [
    `REQMOD ${safeUrl} ICAP/1.0`,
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

export function parseIcapResponse(head: string, virusHeader = "X-Virus-ID"): { status: ScanStatus; signature: string | null } {
  const statusLine = head.split(/\r?\n/)[0] ?? "";
  const header = /^[A-Za-z0-9-]{1,64}$/.test(virusHeader) ? virusHeader : "X-Virus-ID";
  const virus = new RegExp(`^${header}:\\s*(.+)`, "im").exec(head)?.[1]?.trim().slice(0, 200)
    ?? /^X-Infection-Found:\s*(.+)/im.exec(head)?.[1]?.trim().slice(0, 200)
    ?? null;
  if (/^ICAP\/1\.0 204\b/.test(statusLine)) return { status: "clean", signature: null };
  if (/^ICAP\/1\.0 200\b/.test(statusLine) && virus) return { status: "infected", signature: virus };
  // A modified encapsulated response that blocks the file (403) beside an
  // infection header is a verdict; a bare 200 modification is not clean.
  if (/^ICAP\/1\.0 200\b/.test(statusLine) && /HTTP\/1\.[01] 403\b/.test(head) && /x-infection|x-virus/i.test(head)) {
    return { status: "infected", signature: virus ?? "icap" };
  }
  return { status: "pending_rescan", signature: null };
}

export function quotaVerdict(usedToday: number, dailyLimit: number): { allowed: boolean; remaining: number } {
  return { allowed: dailyLimit > 0 && usedToday < dailyLimit, remaining: Math.max(0, dailyLimit - usedToday) };
}

export function ocrConfigVerdict(cfg: { enabled?: boolean; ocr_enabled?: boolean; languages?: string[] }): { ok: boolean; error: string | null } {
  const ocrOn = cfg.ocr_enabled === true || (cfg.ocr_enabled === undefined && cfg.enabled === true);
  if (!ocrOn) return { ok: true, error: null };
  const langs = cfg.languages ?? [];
  if (langs.length === 0 || langs.some((l) => l !== "ara" && l !== "eng")) {
    return { ok: false, error: "OCR needs at least one packaged language (ara/eng) before activation" };
  }
  return { ok: true, error: null };
}

/** Whole-config bounds, checked on every save door before anything is stored. */
export function validateScanConfig(key: string, cfg: Record<string, unknown>): { ok: boolean; error: string | null } {
  const bad = (error: string) => ({ ok: false, error });
  const intIn = (name: string, lo: number, hi: number): string | null => {
    if (cfg[name] === undefined || cfg[name] === null) return null;
    const v = Number(cfg[name]);
    return Number.isInteger(v) && v >= lo && v <= hi ? null : `${name} must be between ${lo} and ${hi}`;
  };
  for (const [name, lo, hi] of [["daily_quota", 1, 100000], ["max_attempts", 1, 20], ["page_size", 1, 100000], ["clamd_port", 1, 65535], ["timeout_ms", 1000, 120000]] as const) {
    const e = intIn(name, lo, hi);
    if (e) return bad(e);
  }
  if (cfg.conflict_policy !== undefined && cfg.conflict_policy !== "infected_wins" && cfg.conflict_policy !== "pending_wins") {
    return bad("conflict_policy must be infected_wins or pending_wins");
  }
  if (cfg.scan_failure !== undefined && cfg.scan_failure !== "fail_closed" && cfg.scan_failure !== "fail_open") {
    return bad("scan_failure must be fail_closed or fail_open");
  }
  const mapping = validateFieldMapping(cfg.field_mapping);
  if (!mapping.ok) return mapping;
  if (key === "documents.scan_connectors") {
    if (cfg.clamav_enabled === true) {
      const ep = validateClamdEndpoint(cfg.clamd_host ?? "127.0.0.1", cfg.clamd_port ?? 3310, cfg.timeout_ms ?? 10000);
      if (!ep.ok) return ep;
    }
    const ocr = ocrConfigVerdict(cfg as { ocr_enabled?: boolean; languages?: string[] });
    if (!ocr.ok) return ocr;
    if (cfg.enabled === true && cfg.clamav_enabled !== true && cfg.ocr_enabled !== true) {
      return bad("enable ClamAV or OCR before enabling this connector");
    }
  }
  if (key === "documents.virustotal_icap") {
    const base = validateVirusTotalBase(String(cfg.virustotal_base_url ?? "https://www.virustotal.com"));
    if (!base.ok) return base;
    if (typeof cfg.icap_url === "string" && cfg.icap_url) {
      const icap = validateIcapUrl(cfg.icap_url);
      if (!icap.ok) return icap;
    }
    if (cfg.secret_expires_at !== undefined && cfg.secret_expires_at !== null
      && (typeof cfg.secret_expires_at !== "string" || cfg.secret_expires_at.length > 40
        || Number.isNaN(Date.parse(cfg.secret_expires_at)))) {
      return bad("secret_expires_at must be an ISO date or null");
    }
    if (cfg.enabled === true && cfg.secret_set !== true && !(typeof cfg.icap_url === "string" && cfg.icap_url)) {
      return bad("seal a VirusTotal API key or set an ICAP endpoint before enabling this connector");
    }
  }
  return { ok: true, error: null };
}

const VOLATILE_KEYS = new Set([
  "enabled", "test_fingerprint", "test_ok", "tested_at", "quota_day", "quota_used",
  "api_key", "api_key_envelope", "secret", "password", "token",
]);
/**
 * Fingerprint of the exact tested configuration. The enable switch itself,
 * volatile test/quota fields and any secret material are excluded, so a
 * Test passed while OFF still proves the same configuration when the admin
 * then enables it; the sealed secret contributes only its stored version
 * hash (secret_version), so rotating the secret re-arms the Test gate
 * without exposing it.
 */
export function scanConfigFingerprint(config: Record<string, unknown>): string {
  const entries = Object.entries(config)
    .filter(([k]) => !VOLATILE_KEYS.has(k))
    .sort(([a], [b]) => a.localeCompare(b));
  return createHash("sha256").update(JSON.stringify(Object.fromEntries(entries))).digest("hex");
}

/** Runtime/enable gate: enabled AND a passed Test on this exact fingerprint. */
export function scanGateVerdict(config: Record<string, unknown>): { ok: boolean; error: string | null } {
  if (config.enabled !== true) return { ok: false, error: "connector is off in Settings" };
  if (typeof config.secret_expires_at === "string" && config.secret_expires_at
    && !Number.isNaN(Date.parse(config.secret_expires_at))
    && Date.parse(config.secret_expires_at) <= Date.now()) {
    return { ok: false, error: "the sealed secret expiry date in Settings has passed; rotate the key and run Test Connection again" };
  }
  if (config.test_ok !== true || config.test_fingerprint !== scanConfigFingerprint(config)) {
    return { ok: false, error: "run Test Connection and pass it on this exact configuration before enabling" };
  }
  return { ok: true, error: null };
}

/** OCR runtime gate (package 30): Settings documents.scan_connectors alone
 * activates OCR (enabled + ocr_enabled + passed Test fingerprint). The
 * legacy documents.ocr_enabled switch neither activates nor blocks it. */
export function ocrRuntimeGate(config: Record<string, unknown>): boolean {
  return config.ocr_enabled === true && scanGateVerdict(config).ok;
}

/** Cursor pagination for the scan delivery log (newest first upstream), no
 * page-size cap: the admin page_size/limit is honoured as given and the
 * cursor walks every row. An unknown cursor yields an empty page, never a
 * repeat of page one. */
export function paginateScanLog<T extends { id: string }>(
  rows: T[], limit: number, cursor: string | null,
): { items: T[]; next_cursor: string | null } {
  const size = Math.max(1, Math.floor(limit) || 20);
  let start = 0;
  if (cursor) {
    const at = rows.findIndex((r) => r.id === cursor);
    if (at < 0) return { items: [], next_cursor: null };
    start = at + 1;
  }
  const items = rows.slice(start, start + size);
  return { items, next_cursor: start + size < rows.length ? (items[items.length - 1]?.id ?? null) : null };
}

export function backoffSeconds(attempt: number): number {
  return Math.min(3600, 5 * 2 ** Math.max(0, attempt - 1));
}

/** Multipart body for the VirusTotal file upload: the real bytes, one file part, nothing else. */
export function virusTotalUploadBody(fileName: string, content: Buffer, boundary = `----scan${randomUUID().replace(/-/g, "")}`): { body: Buffer; contentType: string } {
  const safeName = fileName.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120) || "file.bin";
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: application/octet-stream\r\n\r\n`, "ascii");
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "ascii");
  return { body: Buffer.concat([head, content, tail]), contentType: `multipart/form-data; boundary=${boundary}` };
}

export interface VtCallResult {
  status: number;
  verdict: { status: ScanStatus; signature: string | null } | null;
  analysisId: string | null;
  detail: string;
}

async function vtRequest(
  base: string, apiKey: string, path: string, method: string, body?: Buffer, contentType?: string,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const resolved = await resolveWebhookUrl(`${base}${path}`);
  if ("error" in resolved) throw new Error(resolved.error);
  const out = await requestPinnedHttpsBody(resolved.target, {
    method,
    headers: { "x-apikey": apiKey, accept: "application/json", ...(contentType ? { "content-type": contentType } : {}) },
    ...(body ? { body } : {}),
    timeoutMs: 60000, maxResponseBytes: 1048576,
  });
  let json: Record<string, unknown>;
  try { json = JSON.parse(out.body.toString("utf8") || "{}") as Record<string, unknown>; } catch { json = {}; }
  return { status: out.status, json };
}

function vtStatsOf(json: Record<string, unknown>): Record<string, unknown> {
  const data = json.data as { attributes?: { last_analysis_stats?: Record<string, unknown>; stats?: Record<string, unknown> } } | undefined;
  return data?.attributes?.last_analysis_stats ?? data?.attributes?.stats ?? {};
}

/** VirusTotal hash lookup through pinned-https to VirusTotal itself only. Throws only on transport/DNS failure. */
export async function virusTotalLookupHash(
  base: string, apiKey: string, sha256: string, fieldMapping: Record<string, string> = {},
): Promise<VtCallResult> {
  const { status, json } = await vtRequest(base, apiKey, `/api/v3/files/${sha256}`, "GET");
  if (status === 404) return { status, verdict: { status: "pending_rescan", signature: null }, analysisId: null, detail: "hash unknown to VirusTotal" };
  if (status < 200 || status >= 300) return { status, verdict: null, analysisId: null, detail: `VirusTotal answered ${status}` };
  return { status, verdict: virusTotalVerdict(vtStatsOf(json), fieldMapping), analysisId: null, detail: "hash verdict" };
}

/** Upload the real bytes for analysis (only when the admin enabled vt_upload_enabled); returns the analysis id to poll. */
export async function virusTotalUploadBytes(
  base: string, apiKey: string, fileName: string, content: Buffer,
): Promise<VtCallResult> {
  const { body, contentType } = virusTotalUploadBody(fileName, content);
  const { status, json } = await vtRequest(base, apiKey, "/api/v3/files", "POST", body, contentType);
  const id = (json.data as { id?: unknown } | undefined)?.id;
  if (status < 200 || status >= 300 || typeof id !== "string" || !id) {
    return { status, verdict: null, analysisId: null, detail: `VirusTotal upload answered ${status}` };
  }
  return { status, verdict: { status: "pending_rescan", signature: null }, analysisId: id, detail: "analysis queued" };
}

/** Poll one VirusTotal analysis; queued/in-progress stays pending_rescan, completed maps through the field mapping. */
export async function virusTotalAnalysis(
  base: string, apiKey: string, analysisId: string, fieldMapping: Record<string, string> = {},
): Promise<VtCallResult> {
  const safeId = encodeURIComponent(analysisId.slice(0, 200));
  const { status, json } = await vtRequest(base, apiKey, `/api/v3/analyses/${safeId}`, "GET");
  if (status < 200 || status >= 300) return { status, verdict: null, analysisId, detail: `VirusTotal analysis answered ${status}` };
  const attrs = (json.data as { attributes?: { status?: unknown } } | undefined)?.attributes;
  if (attrs?.status !== "completed") {
    return { status, verdict: { status: "pending_rescan", signature: null }, analysisId, detail: `analysis ${String(attrs?.status ?? "queued")}` };
  }
  return { status, verdict: virusTotalVerdict(vtStatsOf(json), fieldMapping), analysisId, detail: "analysis verdict" };
}
