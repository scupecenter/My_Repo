import { Inject, Injectable } from "@nestjs/common";
import { connect } from "node:net";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseEncKey } from "../common/totp";
import { problems } from "../common/problem";
import { APP_CONFIG, type AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { makeVault } from "../integrations/framework/secret-vault";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/pinned-https";
import { ClamdScanner } from "./clamav";
import {
  icapScanBytes, ocrConfigVerdict, paginateScanLog, scanConfigFingerprint,
  scanGateVerdict, validateIcapUrl, validateVirusTotalBase, virusTotalVerdict,
} from "./scan-connectors.rules";

/**
 * Packages 30/58 inside carrier #4510. Activation-only: settings keys
 * documents.scan_connectors / documents.virustotal_icap OFF by default,
 * the VirusTotal API key is sealed in the framework vault (api_key_envelope,
 * plaintext never stored or returned), zero env/daemon in the activation
 * path, Test Connection is recorded durably and its fingerprint is enforced
 * at enable time and at every runtime gate, the daily VirusTotal quota is
 * consumed atomically in the database, full delete wipes config + secret +
 * delivery ledger, unscanned stays pending_rescan (never clean), VirusTotal
 * goes through pinned-https to its own host only, ICAP scans the real bytes
 * beside ClamAV in the upload path, and failures enter the retry/DLQ ledger
 * (system events through automation_event_outbox alone).
 */
@Injectable()
export class ScanConnectorsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private keyOrThrow(key: string): string {
    if (!["documents.scan_connectors", "documents.virustotal_icap"].includes(key)) {
      throw problems.badRequest(`unknown scan connector key ${key}`);
    }
    return key;
  }

  private async settings(key: string): Promise<Record<string, unknown>> {
    const r = await this.db.tx.$queryRaw<{ value: Record<string, unknown> }[]>`
      SELECT value FROM public.settings WHERE key = ${key}`;
    return r[0]?.value ?? { enabled: false };
  }

  private async admin(_auth: AuthContext): Promise<void> {
    await this.access.requireAdmin("documents", "administer");
  }

  private vault() {
    return makeVault(this.config.fileEnc, parseEncKey(this.config.totpEncKey));
  }

  /** Sealed key only: a plaintext api_key in Settings is never read. */
  private apiKey(s: Record<string, unknown>): string {
    const envelope = typeof s.api_key_envelope === "string" ? s.api_key_envelope : "";
    if (!envelope) return "";
    try { return this.vault().decrypt("documents.virustotal_icap", envelope); } catch { return ""; }
  }

  private gate(s: Record<string, unknown>, key: string): void {
    const verdict = scanGateVerdict(s);
    if (!verdict.ok) throw problems.badRequest(`${key}: ${verdict.error}`);
  }

  /**
   * Save from Settings: config merged, a supplied API key is sealed into the
   * vault and plaintext is stripped, enabling requires a passed Test on the
   * exact resulting fingerprint. Secrets are never returned.
   */
  async save(auth: AuthContext, raw: { key?: string; config?: Record<string, unknown>; api_key?: string; clear_secret?: boolean }): Promise<unknown> {
    await this.admin(auth);
    const key = this.keyOrThrow(String(raw?.key ?? ""));
    const current = await this.settings(key);
    const { api_key: _plain, api_key_envelope: _env, test_fingerprint: _tf, test_ok: _to,
      tested_at: _ta, quota_day: _qd, quota_used: _qu, ...incoming } = raw?.config ?? {};
    const next: Record<string, unknown> = { ...current, ...incoming };
    delete next.api_key;
    if (raw?.clear_secret === true) delete next.api_key_envelope;
    if (typeof raw?.api_key === "string" && raw.api_key.trim()) {
      if (key !== "documents.virustotal_icap") throw problems.badRequest("only VirusTotal/ICAP takes an API key");
      next.api_key_envelope = this.vault().encrypt(key, raw.api_key.trim());
    }
    if (key === "documents.virustotal_icap") {
      const base = validateVirusTotalBase(String(next.virustotal_base_url ?? "https://www.virustotal.com"));
      if (!base.ok) throw problems.badRequest(base.error ?? "invalid virustotal_base_url");
      if (typeof next.icap_url === "string" && next.icap_url) {
        const icap = validateIcapUrl(next.icap_url);
        if (!icap.ok) throw problems.badRequest(icap.error ?? "invalid icap_url");
      }
    }
    if (next.enabled === true) {
      const verdict = scanGateVerdict(next);
      if (!verdict.ok) {
        throw problems.validation([{ path: "/enabled", code: "smoke_gate",
          message: `Save the settings, run Test Connection, then enable: ${verdict.error}` }]);
      }
    }
    await this.db.tx.$queryRaw`SELECT admin_save_setting(${key}::text, 'global'::text, NULL::text, NULL::uuid, NULL::text,
      ${JSON.stringify(next)}::jsonb, 'scan connector save'::text, NULL::text)`;
    const { api_key_envelope: _sealed, ...visible } = next;
    return { key, config: visible, secret_set: typeof next.api_key_envelope === "string" && !!next.api_key_envelope,
      fingerprint: scanConfigFingerprint(next) };
  }

  /** Test Connection: clamd PING + OCR config, or VT key probe / ICAP OPTIONS. Recorded durably. */
  async testConnection(auth: AuthContext, key: string): Promise<unknown> {
    await this.admin(auth);
    this.keyOrThrow(key);
    const s = await this.settings(key);
    let ok: boolean; let detail: string;
    if (key === "documents.scan_connectors") {
      const ocr = ocrConfigVerdict(s as { ocr_enabled?: boolean; languages?: string[] });
      const scanner = new ClamdScanner({
        host: String(s.clamd_host ?? "127.0.0.1"), port: Number(s.clamd_port ?? 3310),
        timeoutMs: Number(s.timeout_ms ?? 10000),
      });
      const clamOk = s.clamav_enabled !== true || (await scanner.ping());
      ok = ocr.ok && clamOk && (s.clamav_enabled === true || s.ocr_enabled === true);
      detail = ocr.error ?? (ok ? "clamd PING / OCR config ok"
        : s.clamav_enabled !== true && s.ocr_enabled !== true
          ? "enable ClamAV or OCR in Settings before Test Connection" : "clamd unreachable");
    } else if (this.apiKey(s)) {
      const base = String(s.virustotal_base_url ?? "https://www.virustotal.com");
      const valid = validateVirusTotalBase(base);
      if (!valid.ok) { ok = false; detail = valid.error ?? "invalid base"; }
      else {
        const emptySha = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
        const resolved = await resolveWebhookUrl(`${base}/api/v3/files/${emptySha}`);
        if ("error" in resolved) { ok = false; detail = resolved.error; }
        else {
          const out = await requestPinnedHttpsBody(resolved.target, {
            method: "GET", headers: { "x-apikey": this.apiKey(s), accept: "application/json" },
            timeoutMs: 30000, maxResponseBytes: 1048576,
          });
          ok = out.status === 200 || out.status === 404;
          detail = ok ? `VirusTotal key accepted (probe ${out.status}); daily quota ${String(s.daily_quota ?? 500)}`
            : `VirusTotal refused the probe (${out.status})`;
        }
      }
    } else if (typeof s.icap_url === "string" && s.icap_url) {
      const valid = validateIcapUrl(s.icap_url);
      if (!valid.ok) { ok = false; detail = valid.error ?? "invalid icap_url"; }
      else {
        ok = await new Promise<boolean>((resolve) => {
          const sock = connect(valid.port ?? 1344, valid.host ?? "");
          sock.setTimeout(10000, () => { sock.destroy(); resolve(false); });
          sock.once("connect", () => { sock.write("OPTIONS " + s.icap_url + " ICAP/1.0\r\nHost: icap\r\n\r\n"); });
          sock.once("data", (d: Buffer) => { sock.destroy(); resolve(d.toString("utf8").startsWith("ICAP/1.0")); });
          sock.once("error", () => resolve(false));
        });
        detail = ok ? "ICAP OPTIONS answered" : "ICAP endpoint unreachable";
      }
    } else {
      ok = false;
      detail = "no sealed VirusTotal API key or ICAP endpoint configured in Settings";
    }
    const fingerprint = scanConfigFingerprint(s);
    await this.db.tx.$queryRaw`SELECT scan_connector_test_record(${key}::text, ${fingerprint}::text, ${ok}::boolean)`;
    return { key, ok, detail, fingerprint };
  }

  private async enqueueFailure(kind: string, dedupe: string, payload: Record<string, unknown>, maxAttempts: number): Promise<void> {
    const body = { dedupe_key: dedupe, connector_key: "documents.virustotal_icap", kind, payload, max_attempts: maxAttempts };
    await this.db.tx.$queryRaw`SELECT scan_connector_delivery_enqueue(${JSON.stringify(body)}::jsonb)`;
  }

  /** VirusTotal hash lookup through pinned-https; durable quota consumed first. */
  async virusTotalLookup(auth: AuthContext, raw: { sha256?: string }): Promise<unknown> {
    await this.admin(auth);
    const s = await this.settings("documents.virustotal_icap");
    this.gate(s, "documents.virustotal_icap");
    const sha = String(raw.sha256 ?? "");
    if (!/^[0-9a-f]{64}$/.test(sha)) throw problems.badRequest("sha256 is required");
    const apiKey = this.apiKey(s);
    if (!apiKey) throw problems.badRequest("VirusTotal API key is not sealed in Settings; nothing was sent");
    const base = String(s.virustotal_base_url ?? "https://www.virustotal.com");
    const valid = validateVirusTotalBase(base);
    if (!valid.ok) throw problems.badRequest(valid.error ?? "invalid virustotal_base_url");
    const quotaRows = await this.db.tx.$queryRaw<{ r: { allowed: boolean; remaining: number } }[]>`
      SELECT scan_connector_quota_consume(${Number(s.daily_quota ?? 500)}::int) AS r`;
    const quota = quotaRows[0]?.r ?? { allowed: false, remaining: 0 };
    if (!quota.allowed) throw problems.rateLimited(3600);
    const resolved = await resolveWebhookUrl(`${base}/api/v3/files/${sha}`);
    if ("error" in resolved) {
      await this.enqueueFailure("virustotal_lookup", `vt:${sha}`, { sha256: sha }, Number(s.max_attempts ?? 5));
      throw problems.badRequest(resolved.error);
    }
    const out = await requestPinnedHttpsBody(resolved.target, {
      method: "GET", headers: { "x-apikey": apiKey, accept: "application/json" }, timeoutMs: 30000, maxResponseBytes: 1048576,
    });
    if (out.status === 404) return { status: "pending_rescan", signature: null, detail: "hash unknown to VirusTotal", quota_remaining: quota.remaining };
    if (out.status === 401 || out.status === 403) throw problems.badRequest(`VirusTotal refused the API key (${out.status})`);
    if (out.status === 429) {
      await this.enqueueFailure("virustotal_lookup", `vt:${sha}`, { sha256: sha }, Number(s.max_attempts ?? 5));
      throw problems.rateLimited(3600);
    }
    if (out.status < 200 || out.status >= 300) {
      await this.enqueueFailure("virustotal_lookup", `vt:${sha}`, { sha256: sha }, Number(s.max_attempts ?? 5));
      throw problems.badRequest(`VirusTotal answered ${out.status}`);
    }
    const body = JSON.parse(out.body.toString("utf8") || "{}") as { data?: { attributes?: { last_analysis_stats?: Record<string, unknown> } } };
    const mapping = (s.field_mapping && typeof s.field_mapping === "object")
      ? s.field_mapping as Record<string, string> : {};
    return { ...virusTotalVerdict(body.data?.attributes?.last_analysis_stats ?? {}, mapping), quota_remaining: quota.remaining };
  }

  /** ICAP scan beside ClamAV: the real file bytes go in the encapsulated body. */
  async icapScan(auth: AuthContext, raw: { file_name?: string; content_base64?: string }): Promise<unknown> {
    await this.admin(auth);
    const s = await this.settings("documents.virustotal_icap");
    this.gate(s, "documents.virustotal_icap");
    if (typeof s.icap_url !== "string" || !s.icap_url) {
      throw problems.badRequest("ICAP is unconfigured in Settings.");
    }
    const content = Buffer.from(String(raw.content_base64 ?? ""), "base64");
    if (content.length === 0) throw problems.badRequest("content_base64 with the file bytes is required; a head-only ICAP scan is refused");
    if (content.length > 25 * 1024 * 1024) throw problems.badRequest("file exceeds the 25 MB ICAP scan cap");
    const verdict = await icapScanBytes(s.icap_url, String(raw.file_name ?? "file.bin"), content);
    if (verdict.status === "pending_rescan") {
      const { createHash } = await import("node:crypto");
      const sha = createHash("sha256").update(content).digest("hex");
      await this.enqueueFailure("icap_scan", `icap:${sha}`, { sha256: sha }, Number(s.max_attempts ?? 5));
    }
    return verdict;
  }

  /** Paginated scan delivery log (retry/DLQ state), newest first. */
  async deliveries(auth: AuthContext, raw: { limit?: number; cursor?: string }): Promise<unknown> {
    await this.admin(auth);
    const rows = await this.db.tx.$queryRaw<{ r: { id: string }[] }[]>`
      SELECT scan_connector_delivery_list(${500}::int) AS r`;
    return paginateScanLog(rows[0]?.r ?? [], Number(raw?.limit ?? 20), raw?.cursor ?? null);
  }

  /** Retry due deliveries once (claim -> re-lookup -> finish; dead-letter via outbox). */
  async retryDeliveries(auth: AuthContext): Promise<unknown> {
    await this.admin(auth);
    const claimed = await this.db.tx.$queryRaw<{ r: { id: string; kind: string; payload: { sha256?: string } }[] }[]>`
      SELECT scan_connector_delivery_claim(${20}::int) AS r`;
    let delivered = 0; let failed = 0;
    for (const d of claimed[0]?.r ?? []) {
      let ok = false; let error = "unsupported delivery kind";
      if (d.kind === "virustotal_lookup" && d.payload?.sha256) {
        try {
          const verdict = await this.virusTotalLookup(auth, { sha256: d.payload.sha256 }) as { status: string };
          ok = verdict.status !== "pending_rescan";
          error = ok ? "" : "hash still unknown or suspicious";
        } catch (e) { error = e instanceof Error ? e.message : "lookup failed"; }
      }
      const body = { id: d.id, ok, error };
      await this.db.tx.$queryRaw`SELECT scan_connector_delivery_finish(${JSON.stringify(body)}::jsonb)`;
      if (ok) delivered++; else failed++;
    }
    return { claimed: (claimed[0]?.r ?? []).length, delivered, failed };
  }

  async requeue(auth: AuthContext, raw: { id?: string }): Promise<unknown> {
    await this.admin(auth);
    const body = { id: String(raw?.id ?? "") };
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>`
      SELECT scan_connector_delivery_requeue(${JSON.stringify(body)}::jsonb) AS r`;
    return rows[0]?.r ?? { ok: false };
  }

  /** Full delete: config + sealed secret + delivery ledger wiped, feature OFF. */
  async wipe(auth: AuthContext, key: string): Promise<unknown> {
    await this.admin(auth);
    this.keyOrThrow(key);
    await this.db.tx.$queryRaw`SELECT admin_save_setting(${key}::text, 'global'::text, NULL::text, NULL::uuid, NULL::text,
      ${JSON.stringify({ enabled: false })}::jsonb, 'scan connector full delete'::text, NULL::text)`;
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>`SELECT scan_connector_wipe(${key}::text) AS r`;
    return { key, wiped: true, enabled: false, ledger: rows[0]?.r ?? null };
  }
}
