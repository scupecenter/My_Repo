import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseEncKey } from "../common/totp";
import { problems } from "../common/problem";
import { APP_CONFIG, type AppConfig } from "../config/config";
import { Prisma } from "../generated/prisma/client";
import { DbCallService } from "../db/db-call.service";
import { makeVault } from "../integrations/framework/secret-vault";
import { ClamdScanner } from "./clamav";
import { ocrWorkerFactory } from "./ocr-extract";
import {
  icapOptions, icapScanBytes, ocrConfigVerdict, scanConfigFingerprint, scanGateVerdict,
  validateClamdEndpoint, validateIcapUrl, validateScanConfig, validateVirusTotalBase,
  virusTotalAnalysis, virusTotalLookupHash, virusTotalUploadBytes, type ScanStatus,
} from "./scan-connectors.rules";
import { StorageService } from "./storage.service";

/**
 * Packages 30/58 inside carrier #4510. Activation-only: settings keys
 * documents.scan_connectors / documents.virustotal_icap OFF by default,
 * the VirusTotal API key is sealed in the framework vault and stored
 * outside Settings (scan_connector_secrets; Settings carries only
 * secret_set + secret_version, plaintext/ciphertext never returned),
 * zero env/daemon in the activation path, Test Connection probes every
 * configured component and is recorded durably, its fingerprint is
 * enforced at enable time and at every runtime gate, the daily
 * VirusTotal quota is consumed atomically in the database on every
 * VirusTotal call, full delete wipes config + secret + delivery ledger
 * + verdict cache, unscanned stays pending_rescan (never clean),
 * VirusTotal goes through pinned-https to its own host only (hash
 * lookup, and real-byte upload only when the admin enabled it), ICAP
 * scans the real bytes beside ClamAV in the upload path, inbound
 * verdicts are applied to the stored attachment, and failures enter
 * the retry/DLQ ledger (system events through automation_event_outbox
 * alone).
 */
const KEYS = ["documents.scan_connectors", "documents.virustotal_icap"] as const;
const ALLOWED: Record<string, string[]> = {
  "documents.scan_connectors": [
    "enabled", "clamav_enabled", "clamd_host", "clamd_port", "timeout_ms", "ocr_enabled",
    "languages", "scan_failure", "conflict_policy", "max_attempts", "page_size",
  ],
  "documents.virustotal_icap": [
    "enabled", "virustotal_base_url", "icap_url", "daily_quota", "vt_upload_enabled",
    "field_mapping", "conflict_policy", "max_attempts", "page_size", "secret_expires_at",
  ],
};
const VT_UPLOAD_MAX_BYTES = 32 * 1024 * 1024;

@Injectable()
export class ScanConnectorsService {
  constructor(
    private readonly call: DbCallService,
    private readonly access: AccessService,
    private readonly storage: StorageService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private keyOrThrow(key: string): string {
    if (!(KEYS as readonly string[]).includes(key)) {
      throw problems.badRequest(`unknown scan connector key ${key}`);
    }
    return key;
  }

  private async settings(key: string): Promise<Record<string, unknown>> {
    const r = await this.call.rows<{ value: Record<string, unknown> }>(Prisma.sql`
      SELECT value FROM public.settings WHERE key = ${key}`);
    return r[0]?.value ?? { enabled: false };
  }

  private async admin(_auth: AuthContext): Promise<void> {
    await this.access.requireAdmin("documents", "administer");
  }

  private vault() {
    return makeVault(this.config.fileEnc, parseEncKey(this.config.totpEncKey));
  }

  /** Sealed key only, read from the secret store; plaintext in Settings is never read. */
  private async apiKey(): Promise<string> {
    const rows = await this.call.rows<{ r: string | null }>(Prisma.sql`
      SELECT scan_connector_secret_get('documents.virustotal_icap'::text) AS r`);
    const envelope = rows[0]?.r ?? "";
    if (!envelope) return "";
    try { return this.vault().decrypt("documents.virustotal_icap", envelope); } catch { return ""; }
  }

  private gate(s: Record<string, unknown>, key: string): void {
    const verdict = scanGateVerdict(s);
    if (!verdict.ok) throw problems.badRequest(`${key}: ${verdict.error}`);
  }

  private visible(key: string, s: Record<string, unknown>): Record<string, unknown> {
    const { api_key: _a, api_key_envelope: _e, secret: _s, password: _p, token: _t, ...rest } = s;
    const gate = scanGateVerdict(s);
    return {
      key, config: rest,
      secret_set: s.secret_set === true,
      fingerprint: scanConfigFingerprint(s),
      gate_ok: gate.ok, gate_error: gate.ok ? null : gate.error,
    };
  }

  /** Read one connector for the Settings screen: config + secret_set + gate state, never secret material. */
  async read(auth: AuthContext, key: string): Promise<unknown> {
    await this.admin(auth);
    this.keyOrThrow(key);
    return this.visible(key, await this.settings(key));
  }

  /**
   * Save from Settings: only whitelisted config keys are stored, a supplied
   * API key is sealed into the secret store and plaintext is stripped,
   * enabling requires a passed Test on the exact resulting fingerprint.
   * Secrets are never returned.
   */
  async save(auth: AuthContext, raw: { key?: string; config?: Record<string, unknown>; api_key?: string; clear_secret?: boolean }): Promise<unknown> {
    await this.admin(auth);
    const key = this.keyOrThrow(String(raw?.key ?? ""));
    const current = await this.settings(key);
    const incoming: Record<string, unknown> = {};
    for (const name of ALLOWED[key]!) {
      if (raw?.config && name in raw.config) incoming[name] = raw.config[name];
    }
    const next: Record<string, unknown> = { ...current, ...incoming };
    delete next.api_key;
    delete next.api_key_envelope;
    if (typeof next.icap_url === "string" && next.icap_url) {
      const icap = validateIcapUrl(next.icap_url);
      if (!icap.ok || !icap.url) throw problems.badRequest(icap.error ?? "invalid icap_url");
      next.icap_url = icap.url;
    }
    if (raw?.clear_secret === true) {
      await this.call.rows(Prisma.sql`SELECT scan_connector_secret_delete(${key}::text)`);
      next.secret_set = false;
      next.secret_version = null;
    }
    if (typeof raw?.api_key === "string" && raw.api_key.trim()) {
      if (key !== "documents.virustotal_icap") throw problems.badRequest("only VirusTotal/ICAP takes an API key");
      const envelope = this.vault().encrypt(key, raw.api_key.trim());
      const rows = await this.call.rows<{ r: string }>(Prisma.sql`
        SELECT scan_connector_secret_set(${key}::text, ${envelope}::text) AS r`);
      next.secret_set = true;
      next.secret_version = rows[0]?.r ?? createHash("sha256").update(envelope).digest("hex");
    }
    const valid = validateScanConfig(key, next);
    if (!valid.ok) throw problems.badRequest(valid.error ?? "invalid scan connector config");
    if (scanConfigFingerprint(next) !== scanConfigFingerprint(current)) {
      next.test_ok = false;
      next.test_fingerprint = null;
      next.tested_at = null;
    }
    if (next.enabled === true) {
      const verdict = scanGateVerdict(next);
      if (!verdict.ok) {
        throw problems.validation([{ path: "/enabled", code: "smoke_gate",
          message: `Save the settings, run Test Connection, then enable: ${verdict.error}` }]);
      }
    }
    await this.call.rows(Prisma.sql`SELECT admin_save_setting(${key}::text, 'global'::text, NULL::text, NULL::uuid, NULL::text,
      ${JSON.stringify(next)}::jsonb, 'scan connector save'::text, NULL::text)`);
    if (key === "documents.scan_connectors") {
      // Keep the legacy OCR switch a truthful reflection of the connector:
      // enabling OCR here is the complete activation, no second switch.
      const legacyOn = next.enabled === true && next.ocr_enabled === true;
      await this.call.rows(Prisma.sql`
        UPDATE public.settings
           SET value = (CASE WHEN jsonb_typeof(value) = 'object' THEN value ELSE '{}'::jsonb END)
                       || jsonb_build_object('enabled', ${legacyOn}::boolean),
               updated_at = now()
         WHERE key = 'documents.ocr_enabled'`);
    }
    return this.visible(key, next);
  }

  /** Test Connection: every configured component is probed (clamd PING, OCR worker load, VirusTotal key, ICAP OPTIONS). Recorded durably. */
  async testConnection(auth: AuthContext, key: string): Promise<unknown> {
    await this.admin(auth);
    this.keyOrThrow(key);
    const s = await this.settings(key);
    const valid = validateScanConfig(key, { ...s, enabled: false });
    const parts: string[] = [];
    let ok = valid.ok;
    if (!valid.ok) parts.push(valid.error ?? "invalid config");
    if (key === "documents.scan_connectors") {
      if (s.clamav_enabled !== true && s.ocr_enabled !== true) {
        ok = false;
        parts.push("enable ClamAV or OCR in Settings before Test Connection");
      }
      if (s.clamav_enabled === true) {
        const ep = validateClamdEndpoint(s.clamd_host ?? "127.0.0.1", s.clamd_port ?? 3310, s.timeout_ms ?? 10000);
        if (!ep.ok) { ok = false; parts.push(ep.error ?? "invalid clamd endpoint"); }
        else {
          const scanner = new ClamdScanner({
            host: String(s.clamd_host ?? "127.0.0.1"), port: Number(s.clamd_port ?? 3310),
            timeoutMs: Number(s.timeout_ms ?? 10000),
          });
          const ping = await scanner.ping();
          if (!ping) ok = false;
          parts.push(ping ? "clamd PING ok" : "clamd unreachable");
        }
      }
      if (s.ocr_enabled === true) {
        const ocr = ocrConfigVerdict(s as { ocr_enabled?: boolean; languages?: string[] });
        if (!ocr.ok) { ok = false; parts.push(ocr.error ?? "invalid OCR config"); }
        else {
          try {
            const languages = (s.languages as string[]).filter((l) => l === "ara" || l === "eng");
            const worker = await ocrWorkerFactory(languages);
            try {
              // A 1x1 PNG: loading the packaged traineddata is the proof;
              // empty text (or a blank-image refusal) on it is fine.
              await worker.recognize(Buffer.from(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64"))
                .catch(() => "");
            } finally { await worker.terminate(); }
            parts.push(`OCR worker ok (${languages.join("+")})`);
          } catch {
            ok = false;
            parts.push("OCR language data unavailable");
          }
        }
      }
    } else {
      const apiKey = await this.apiKey();
      const hasIcap = typeof s.icap_url === "string" && s.icap_url.length > 0;
      if (!apiKey && !hasIcap) {
        ok = false;
        parts.push("no sealed VirusTotal API key or ICAP endpoint configured in Settings");
      }
      if (apiKey) {
        const base = String(s.virustotal_base_url ?? "https://www.virustotal.com");
        const baseOk = validateVirusTotalBase(base);
        if (!baseOk.ok) { ok = false; parts.push(baseOk.error ?? "invalid base"); }
        else if (!(await this.consumeQuota(s)).allowed) {
          ok = false;
          parts.push("daily VirusTotal quota exhausted");
        } else {
          try {
            const emptySha = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
            const probe = await virusTotalLookupHash(base, apiKey, emptySha);
            const accepted = probe.status === 200 || probe.status === 404;
            if (!accepted) ok = false;
            parts.push(accepted ? `VirusTotal key accepted (probe ${probe.status})` : `VirusTotal refused the probe (${probe.status})`);
          } catch {
            ok = false;
            parts.push("VirusTotal unreachable");
          }
        }
      }
      if (hasIcap) {
        const icapOk = await icapOptions(String(s.icap_url));
        if (!icapOk) ok = false;
        parts.push(icapOk ? "ICAP OPTIONS answered" : "ICAP endpoint unreachable");
      }
    }
    const fingerprint = scanConfigFingerprint(s);
    await this.call.rows(Prisma.sql`SELECT scan_connector_test_record(${key}::text, ${fingerprint}::text, ${ok}::boolean)`);
    return { key, ok, detail: parts.join("; "), fingerprint };
  }

  private async consumeQuota(s: Record<string, unknown>): Promise<{ allowed: boolean; remaining: number }> {
    const rows = await this.call.rows<{ r: { allowed: boolean; remaining: number } }>(Prisma.sql`
      SELECT scan_connector_quota_consume(${Number(s.daily_quota ?? 500)}::int) AS r`);
    return rows[0]?.r ?? { allowed: false, remaining: 0 };
  }

  private async enqueueFailure(
    kind: string, dedupe: string, payload: Record<string, unknown>, maxAttempts: number,
  ): Promise<void> {
    const body = {
      dedupe_key: createHash("sha256").update(dedupe).digest("hex"),
      connector_key: "documents.virustotal_icap", kind, payload, max_attempts: maxAttempts,
    };
    await this.call.rows(Prisma.sql`SELECT scan_connector_delivery_enqueue(${JSON.stringify(body)}::jsonb)`);
  }

  /** Apply an inbound verdict to the stored attachment (clean releases, infected quarantines + alerts). */
  private async applyVerdict(storageKey: string, status: ScanStatus, signature: string | null): Promise<void> {
    if (status === "pending_rescan") return;
    await this.storage.meta.setScan(storageKey, status);
    if (status === "infected") {
      await this.storage.meta.malwareAlert(
        "A stored file was found to contain malware on external scan",
        { storage_key: storageKey, signature, stage: "external_scan" },
        `malware_external:${storageKey}`);
    }
  }

  /**
   * VirusTotal lookup through pinned-https; durable quota consumed first.
   * With real bytes supplied and vt_upload_enabled on, an unknown hash is
   * uploaded for analysis and the poll enters the delivery ledger.
   */
  async virusTotalLookup(
    auth: AuthContext,
    raw: { sha256?: string; content_base64?: string; file_name?: string; storage_key?: string },
    opts: { suppressEnqueue?: boolean; system?: boolean } = {},
  ): Promise<unknown> {
    if (!opts.system) await this.admin(auth);
    const s = await this.settings("documents.virustotal_icap");
    this.gate(s, "documents.virustotal_icap");
    const content = raw.content_base64 ? Buffer.from(String(raw.content_base64), "base64") : null;
    if (content && content.length > VT_UPLOAD_MAX_BYTES) throw problems.badRequest("file exceeds the 32 MB VirusTotal upload cap");
    const sha = content && content.length > 0
      ? createHash("sha256").update(content).digest("hex")
      : String(raw.sha256 ?? "");
    if (!/^[0-9a-f]{64}$/.test(sha)) throw problems.badRequest("sha256 is required");
    const apiKey = await this.apiKey();
    if (!apiKey) throw problems.badRequest("VirusTotal API key is not sealed in Settings; nothing was sent");
    const base = String(s.virustotal_base_url ?? "https://www.virustotal.com");
    const valid = validateVirusTotalBase(base);
    if (!valid.ok) throw problems.badRequest(valid.error ?? "invalid virustotal_base_url");
    const mapping = (s.field_mapping && typeof s.field_mapping === "object")
      ? s.field_mapping as Record<string, string> : {};
    const cached = await this.call.rows<{ r: { status: ScanStatus; signature: string | null } | null }>(Prisma.sql`
      SELECT scan_connector_verdict_get('documents.virustotal_icap'::text, ${sha}::text) AS r`);
    if (cached[0]?.r) {
      if (raw.storage_key) await this.applyVerdict(String(raw.storage_key), cached[0].r.status, cached[0].r.signature);
      return { ...cached[0].r, cached: true };
    }
    const quota = await this.consumeQuota(s);
    if (!quota.allowed) throw problems.rateLimited(3600);
    const fail = async (detail: string): Promise<never> => {
      if (!opts.suppressEnqueue) {
        await this.enqueueFailure("virustotal_lookup", `vt:${sha}:${raw.storage_key ?? ""}`,
          { sha256: sha, ...(raw.storage_key ? { storage_key: String(raw.storage_key) } : {}) },
          Number(s.max_attempts ?? 5));
      }
      throw problems.badRequest(detail);
    };
    let out;
    try {
      out = await virusTotalLookupHash(base, apiKey, sha, mapping);
    } catch {
      return fail("VirusTotal unreachable");
    }
    if (out.status === 401 || out.status === 403) throw problems.badRequest(`VirusTotal refused the API key (${out.status})`);
    if (out.status === 429) {
      if (!opts.suppressEnqueue) {
        await this.enqueueFailure("virustotal_lookup", `vt:${sha}:${raw.storage_key ?? ""}`,
          { sha256: sha, ...(raw.storage_key ? { storage_key: String(raw.storage_key) } : {}) },
          Number(s.max_attempts ?? 5));
      }
      throw problems.rateLimited(3600);
    }
    if (!out.verdict) return fail(out.detail);
    if (out.status === 404 && content && content.length > 0 && s.vt_upload_enabled === true) {
      const uploadQuota = await this.consumeQuota(s);
      if (!uploadQuota.allowed) throw problems.rateLimited(3600);
      let uploaded;
      try {
        uploaded = await virusTotalUploadBytes(base, apiKey, String(raw.file_name ?? "file.bin"), content);
      } catch {
        return fail("VirusTotal upload unreachable");
      }
      if (!uploaded.analysisId) return fail(uploaded.detail);
      await this.enqueueFailure("virustotal_analysis", `vta:${uploaded.analysisId}:${raw.storage_key ?? ""}`,
        { sha256: sha, analysis_id: uploaded.analysisId, ...(raw.storage_key ? { storage_key: String(raw.storage_key) } : {}) },
        Number(s.max_attempts ?? 5));
      return { status: "pending_rescan", signature: null, detail: "uploaded for analysis", analysis_id: uploaded.analysisId, quota_remaining: uploadQuota.remaining };
    }
    if (out.verdict.status !== "pending_rescan") {
      await this.call.rows(Prisma.sql`SELECT scan_connector_verdict_put('documents.virustotal_icap'::text, ${sha}::text,
        ${out.verdict.status}::text, ${out.verdict.signature}::text, 'virustotal'::text)`);
      if (raw.storage_key) await this.applyVerdict(String(raw.storage_key), out.verdict.status, out.verdict.signature);
    }
    return { ...out.verdict, detail: out.detail, quota_remaining: quota.remaining };
  }

  /** ICAP scan beside ClamAV: the real file bytes go in the encapsulated body. */
  async icapScan(auth: AuthContext, raw: { file_name?: string; content_base64?: string; storage_key?: string }): Promise<unknown> {
    await this.admin(auth);
    const s = await this.settings("documents.virustotal_icap");
    this.gate(s, "documents.virustotal_icap");
    if (typeof s.icap_url !== "string" || !s.icap_url) {
      throw problems.badRequest("ICAP is unconfigured in Settings.");
    }
    const content = Buffer.from(String(raw.content_base64 ?? ""), "base64");
    if (content.length === 0) throw problems.badRequest("content_base64 with the file bytes is required; a head-only ICAP scan is refused");
    if (content.length > 25 * 1024 * 1024) throw problems.badRequest("file exceeds the 25 MB ICAP scan cap");
    const mapping = (s.field_mapping && typeof s.field_mapping === "object")
      ? s.field_mapping as Record<string, string> : {};
    const verdict = await icapScanBytes(s.icap_url, String(raw.file_name ?? "file.bin"), content, 30000, mapping.icap_virus_header ?? "X-Virus-ID");
    if (verdict.status === "pending_rescan") {
      const sha = createHash("sha256").update(content).digest("hex");
      await this.enqueueFailure("icap_scan", `icap:${sha}:${raw.storage_key ?? ""}`,
        { sha256: sha, ...(raw.storage_key ? { storage_key: String(raw.storage_key) } : {}) },
        Number(s.max_attempts ?? 5));
    } else if (raw.storage_key) {
      await this.applyVerdict(String(raw.storage_key), verdict.status, verdict.signature);
    }
    return verdict;
  }

  /** Cursor-paginated scan delivery log (retry/DLQ state), newest first, paged in the database. */
  async deliveries(auth: AuthContext, raw: { limit?: number; cursor?: string }): Promise<unknown> {
    await this.admin(auth);
    const s = await this.settings("documents.virustotal_icap");
    const limit = Math.min(100, Math.max(1, Math.floor(Number(raw?.limit ?? s.page_size ?? 20)) || 20));
    const rows = await this.call.rows<{ r: { items: unknown[]; next_cursor: string | null } }>(Prisma.sql`
      SELECT scan_connector_delivery_page(${limit}::int, ${raw?.cursor ?? null}::text) AS r`);
    return rows[0]?.r ?? { items: [], next_cursor: null };
  }

  /** Retry due deliveries once (claim -> re-check -> apply locally -> finish; dead-letter via outbox). */
  async retryDeliveries(auth: AuthContext): Promise<unknown> {
    await this.admin(auth);
    return this.retryCore(auth);
  }

  /** The nightly job's retry pass: same ledger, no admin session. */
  async retryDeliveriesSystem(): Promise<unknown> {
    return this.retryCore(null);
  }

  private async retryCore(auth: AuthContext | null): Promise<unknown> {
    const s = await this.settings("documents.virustotal_icap");
    if (!scanGateVerdict(s).ok) return { claimed: 0, delivered: 0, failed: 0, skipped: "connector off or test fingerprint not passed" };
    const claimed = await this.call.rows<{ r: { id: string; kind: string; payload: { sha256?: string; analysis_id?: string; storage_key?: string } }[] }>(Prisma.sql`
      SELECT scan_connector_delivery_claim(${20}::int) AS r`);
    let delivered = 0; let failed = 0;
    for (const d of claimed[0]?.r ?? []) {
      let ok = false; let error = "unsupported delivery kind";
      try {
        if (d.kind === "virustotal_lookup" && d.payload?.sha256) {
          const verdict = await this.virusTotalLookup(auth as AuthContext,
            { sha256: d.payload.sha256, storage_key: d.payload.storage_key },
            { suppressEnqueue: true, system: auth === null }) as { status: string };
          ok = verdict.status !== "pending_rescan";
          error = ok ? "" : "hash still unknown or suspicious";
        } else if (d.kind === "virustotal_analysis" && d.payload?.analysis_id) {
          const apiKey = await this.apiKey();
          if (!apiKey) throw new Error("VirusTotal API key is not sealed in Settings");
          const quota = await this.consumeQuota(s);
          if (!quota.allowed) throw new Error("daily VirusTotal quota exhausted");
          const mapping = (s.field_mapping && typeof s.field_mapping === "object")
            ? s.field_mapping as Record<string, string> : {};
          const out = await virusTotalAnalysis(
            String(s.virustotal_base_url ?? "https://www.virustotal.com"), apiKey, d.payload.analysis_id, mapping);
          if (!out.verdict) throw new Error(out.detail);
          ok = out.verdict.status !== "pending_rescan";
          error = ok ? "" : out.detail;
          if (ok && d.payload.sha256) {
            await this.call.rows(Prisma.sql`SELECT scan_connector_verdict_put('documents.virustotal_icap'::text, ${d.payload.sha256}::text,
              ${out.verdict.status}::text, ${out.verdict.signature}::text, 'virustotal'::text)`);
          }
          if (ok && d.payload.storage_key) await this.applyVerdict(d.payload.storage_key, out.verdict.status, out.verdict.signature);
        } else if (d.kind === "icap_scan" && d.payload?.storage_key && typeof s.icap_url === "string" && s.icap_url) {
          const content = await this.storage.store.readPlain(d.payload.storage_key);
          const mapping = (s.field_mapping && typeof s.field_mapping === "object")
            ? s.field_mapping as Record<string, string> : {};
          const verdict = await icapScanBytes(s.icap_url, "upload.bin", content, 30000, mapping.icap_virus_header ?? "X-Virus-ID");
          ok = verdict.status !== "pending_rescan";
          error = ok ? "" : "ICAP still gives no verdict";
          if (ok) await this.applyVerdict(d.payload.storage_key, verdict.status, verdict.signature);
        } else if (d.kind === "icap_scan") {
          error = "ICAP delivery has no stored file to rescan";
        }
      } catch (e) {
        error = (e instanceof Error ? e.message : "delivery failed").slice(0, 500);
      }
      const body = { id: d.id, ok, error };
      await this.call.rows(Prisma.sql`SELECT scan_connector_delivery_finish(${JSON.stringify(body)}::jsonb)`);
      if (ok) delivered++; else failed++;
    }
    return { claimed: (claimed[0]?.r ?? []).length, delivered, failed };
  }

  async requeue(auth: AuthContext, raw: { id?: string }): Promise<unknown> {
    await this.admin(auth);
    const body = { id: String(raw?.id ?? "") };
    const rows = await this.call.rows<{ r: unknown }>(Prisma.sql`
      SELECT scan_connector_delivery_requeue(${JSON.stringify(body)}::jsonb) AS r`);
    return rows[0]?.r ?? { ok: false };
  }

  /** Full delete: config + sealed secret + delivery ledger + verdict cache wiped, feature OFF. */
  async wipe(auth: AuthContext, key: string): Promise<unknown> {
    await this.admin(auth);
    this.keyOrThrow(key);
    const defaults = key === "documents.scan_connectors"
      ? { enabled: false, clamav_enabled: false, clamd_host: "127.0.0.1", clamd_port: 3310, timeout_ms: 10000,
          ocr_enabled: false, languages: ["ara", "eng"], scan_failure: "fail_closed",
          conflict_policy: "infected_wins", max_attempts: 5, page_size: 20,
          test_fingerprint: null, test_ok: false, tested_at: null }
      : { enabled: false, virustotal_base_url: "https://www.virustotal.com", icap_url: null, daily_quota: 500,
          vt_upload_enabled: false, field_mapping: {}, conflict_policy: "infected_wins", max_attempts: 5,
          page_size: 20, secret_set: false, secret_version: null, secret_expires_at: null, quota_day: null, quota_used: 0,
          test_fingerprint: null, test_ok: false, tested_at: null };
    await this.call.rows(Prisma.sql`SELECT admin_save_setting(${key}::text, 'global'::text, NULL::text, NULL::uuid, NULL::text,
      ${JSON.stringify(defaults)}::jsonb, 'scan connector full delete'::text, NULL::text)`);
    const rows = await this.call.rows<{ r: unknown }>(Prisma.sql`SELECT scan_connector_wipe(${key}::text) AS r`);
    return { key, wiped: true, enabled: false, ledger: rows[0]?.r ?? null };
  }
}
