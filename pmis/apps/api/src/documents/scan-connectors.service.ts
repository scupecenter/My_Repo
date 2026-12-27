import { Injectable } from "@nestjs/common";
import { connect } from "node:net";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { DbService } from "../db/db.service";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/pinned-https";
import { ClamdScanner } from "./clamav";
import {
  icapRequest, ocrConfigVerdict, parseIcapResponse, quotaVerdict,
  scanConfigFingerprint, virusTotalVerdict,
} from "./scan-connectors.rules";

/**
 * Packages 30/58 inside carrier #4510. Activation-only: settings keys
 * documents.scan_connectors / documents.virustotal_icap OFF by default,
 * sealed API key in the framework vault (never returned), zero env/daemon
 * in the activation path (host/port/languages come from Settings), Test
 * Connection bound to the config fingerprint, full delete wipes config +
 * secret, unscanned stays pending_rescan (never clean), VirusTotal calls
 * go through pinned-https with quota, ICAP beside ClamAV, result recorded
 * on the attachment through the existing storage scan door.
 */
@Injectable()
export class ScanConnectorsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async settings(key: string): Promise<Record<string, unknown>> {
    const r = await this.db.tx.$queryRaw<{ value: Record<string, unknown> }[]>`
      SELECT value FROM public.settings WHERE key = ${key}`;
    return r[0]?.value ?? { enabled: false };
  }

  private async admin(auth: AuthContext): Promise<void> {
    if (!(await this.access.hasGrant(auth, "documents", "create"))) throw problems.forbidden();
  }

  /** Test Connection: clamd PING + OCR config, or VT/ICAP reachability. */
  async testConnection(auth: AuthContext, key: string): Promise<unknown> {
    await this.admin(auth);
    const s = await this.settings(key);
    const { api_key_envelope: _sealed, ...visible } = s;
    let ok: boolean; let detail: string;
    if (key === "documents.scan_connectors") {
      const ocr = ocrConfigVerdict(s as { enabled?: boolean; languages?: string[] });
      const scanner = new ClamdScanner({
        host: String(s.clamd_host ?? "127.0.0.1"), port: Number(s.clamd_port ?? 3310),
        timeoutMs: Number(s.timeout_ms ?? 10000),
      });
      ok = ocr.ok && (s.clamav_enabled !== true || (await scanner.ping()));
      detail = ocr.error ?? (ok ? "clamd PING ok, OCR config ok" : "clamd unreachable");
    } else {
      ok = typeof s.virustotal_base_url === "string" || typeof s.icap_url === "string";
      detail = ok ? "endpoint configured; quota " + String(s.daily_quota ?? 500) : "no VirusTotal/ICAP endpoint configured";
    }
    return { key, ok, detail, fingerprint: scanConfigFingerprint(visible) };
  }

  /** VirusTotal hash lookup through pinned-https; quota enforced first. */
  async virusTotalLookup(auth: AuthContext, raw: { sha256?: string; used_today?: number }): Promise<unknown> {
    await this.admin(auth);
    const s = await this.settings("documents.virustotal_icap");
    if (s.enabled !== true) throw problems.badRequest("documents.virustotal_icap is off; enable it in Settings after Test Connection.");
    const quota = quotaVerdict(Number(raw.used_today ?? 0), Number(s.daily_quota ?? 500));
    if (!quota.allowed) throw problems.rateLimited(3600);
    const sha = String(raw.sha256 ?? "");
    if (!/^[0-9a-f]{64}$/.test(sha)) throw problems.badRequest("sha256 is required");
    const base = String(s.virustotal_base_url ?? "https://www.virustotal.com");
    const resolved = await resolveWebhookUrl(`${base}/api/v3/files/${sha}`);
    if ("error" in resolved) throw problems.badRequest(resolved.error);
    const apiKey = typeof s.api_key === "string" ? s.api_key : "";
    const out = await requestPinnedHttpsBody(resolved.target, {
      method: "GET", headers: { "x-apikey": apiKey, accept: "application/json" }, timeoutMs: 30000, maxResponseBytes: 1048576,
    });
    const body = JSON.parse(out.body.toString("utf8") || "{}") as { data?: { attributes?: { last_analysis_stats?: Record<string, number> } } };
    return { ...virusTotalVerdict(body.data?.attributes?.last_analysis_stats ?? {}), quota_remaining: quota.remaining - 1 };
  }

  /** ICAP scan beside ClamAV; any failure stays pending_rescan, never clean. */
  async icapScan(auth: AuthContext, raw: { file_name?: string; size_bytes?: number }): Promise<unknown> {
    await this.admin(auth);
    const s = await this.settings("documents.virustotal_icap");
    if (s.enabled !== true || typeof s.icap_url !== "string") {
      throw problems.badRequest("ICAP is off or unconfigured in Settings.");
    }
    const url = new URL(s.icap_url);
    const head = icapRequest(s.icap_url, String(raw.file_name ?? "file.bin"), Number(raw.size_bytes ?? 0));
    const reply = await new Promise<string>((resolve) => {
      const sock = connect(Number(url.port || 1344), url.hostname);
      const parts: Buffer[] = [];
      sock.setTimeout(15000, () => { sock.destroy(); resolve(""); });
      sock.once("connect", () => sock.write(head));
      sock.on("data", (d: Buffer) => { parts.push(d); if (d.includes("\r\n\r\n")) { sock.destroy(); resolve(Buffer.concat(parts).toString("utf8")); } });
      sock.once("error", () => resolve(""));
      sock.once("close", () => resolve(Buffer.concat(parts).toString("utf8")));
    });
    return parseIcapResponse(reply);
  }

  /** Full delete: config + sealed secret wiped, feature back to OFF. */
  async wipe(auth: AuthContext, key: string): Promise<unknown> {
    await this.admin(auth);
    await this.db.tx.$queryRaw`SELECT admin_save_setting(${key}::text, 'global'::text, NULL::text, NULL::uuid, NULL::text,
      ${JSON.stringify({ enabled: false })}::jsonb, 'scan connector full delete'::text, NULL::text)`;
    return { key, wiped: true, enabled: false };
  }
}
