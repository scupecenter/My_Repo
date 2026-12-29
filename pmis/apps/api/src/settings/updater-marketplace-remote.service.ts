import { Inject, Injectable, Optional } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../config/config";
import { decryptSecret, encryptSecret, parseEncKey } from "../common/totp";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { ProblemException } from "../common/problem";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/pinned-https";
import { DbDoorService } from "../platform/db-door";
import {
  downloadVerdict, feedConfigFingerprint, parseUpdateFeed, remoteUpdateVerdict,
  signedFeedVerdict, supportLinkVerdict, testFingerprintVerdict,
} from "./updater-marketplace-remote.rules";
import { readVendorKeyPem } from "./vendor-key";
import { UPDATER_PACKAGE, updaterDeliveryStatus, updaterMobileSummary, updaterReportCenter } from "./updater-surfaces";

/**
 * Package 34 inside carrier #3345. Activation-only: settings key
 * updater.feed OFF by default, host fixed from Settings (no config file,
 * zero env), every external request pinned, Test feed bound to the config
 * fingerprint, anti-rollback update check and signed-manifest apply
 * approval. The remote catalog itself lives only in MarketplaceService
 * (package 41, one config door, one vendor key); this door refuses any
 * remote_catalog payload instead of writing a parallel catalog or key.
 */
@Injectable()
export class UpdaterMarketplaceRemoteService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService,
    @Optional() @Inject(APP_CONFIG) private readonly appConfig?: AppConfig) {}

  private async settings(key: string): Promise<Record<string, unknown>> {
    const rows = await this.door.queryRows<{ value: Record<string, unknown> }[]>(
      Prisma.sql`SELECT value FROM public.settings WHERE key = ${key}`);
    return rows[0]?.value ?? { enabled: false };
  }

  private async admin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, "action_forbidden", { detail: "System administrators only." });
    }
  }

  private async recordDelivery(event: string, httpStatus: number, attempt: number, error?: string): Promise<void> {
    const status = updaterDeliveryStatus(httpStatus, attempt);
    await this.door.queryRows(Prisma.sql`SELECT updater_outbox_record(${event}::text,
      ${`updater_support:${event}:${new Date().toISOString().slice(0, 13)}`}::text,
      ${status}::text, ${attempt}::int, ${error ?? null}::text) AS j`).catch(() => null);
  }

  private secretKey(): Buffer {
    const key = this.appConfig ? parseEncKey(this.appConfig.totpEncKey) : null;
    if (!key) throw new ProblemException(500, "internal_error", { detail: "The secret key is not configured." });
    return key;
  }
  /** Sealed feed secret (AAD updater.feed), write-only, never returned. */
  private feedSecret(s: Record<string, unknown>): string {
    const enc = String(s.secret_enc ?? "");
    if (!enc) return "";
    try { return decryptSecret(this.secretKey(), "updater.feed", enc).toString("utf8"); } catch { return ""; }
  }

  private async pinnedJson(url: string, secret = ""): Promise<unknown> {
    const resolved = await resolveWebhookUrl(url);
    if ("error" in resolved) throw new ProblemException(422, "validation_failed", { detail: resolved.error });
    let lastStatus = 0;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const out = await requestPinnedHttpsBody(resolved.target, {
          method: "GET", headers: { accept: "application/json", ...(secret ? { authorization: `Bearer ${secret}` } : {}) }, timeoutMs: 30000, maxResponseBytes: 2097152,
        });
        lastStatus = out.status;
        await this.recordDelivery("feed_fetch", out.status, attempt);
        if (out.status >= 200 && out.status < 300) {
          return JSON.parse(out.body.toString("utf8") || "{}") as unknown;
        }
        if (updaterDeliveryStatus(out.status, attempt) === "dead") break;
      } catch (e) {
        await this.recordDelivery("feed_fetch", 0, attempt, e instanceof Error ? e.message : "fetch failed");
        if (attempt === 3) throw e;
      }
      await new Promise((r) => setTimeout(r, 250 * attempt));
    }
    throw new ProblemException(502, "validation_failed", { detail: `Remote answered ${lastStatus}.` });
  }

  private feedUrlOrThrow(s: Record<string, unknown>): string {
    const host = String(s.host ?? "");
    const feedUrl = String(s.feed_url ?? "");
    let url: URL;
    try { url = new URL(feedUrl); } catch {
      throw new ProblemException(422, "validation_failed", { detail: "feed_url is not a URL." });
    }
    if (url.protocol !== "https:" || url.hostname !== host) {
      throw new ProblemException(422, "validation_failed", { detail: "feed_url must be https on the pinned Settings host; nothing was fetched." });
    }
    return feedUrl;
  }

  /** Package 34: Test feed (pinned host from Settings, fingerprint-bound).
   * A candidate config from the screen is tested as-is; the stored sealed
   * secret is reused only while host and feed URL are unchanged. */
  async testFeed(raw?: { updater_feed?: Record<string, unknown> }): Promise<unknown> {
    await this.admin();
    const stored = await this.settings("updater.feed");
    const c = raw?.updater_feed;
    const s: Record<string, unknown> = c ? {
      enabled: c.enabled === true,
      host: String(c.host ?? ""), feed_url: String(c.feed_url ?? ""),
      support_centre_url: String(c.support_centre_url ?? ""),
      secret_enc: String(c.host ?? "") === String(stored.host ?? "")
        && String(c.feed_url ?? "") === String(stored.feed_url ?? "")
        ? String(stored.secret_enc ?? "") : "",
    } : stored;
    const host = String(s.host ?? "");
    const feedUrl = String(s.feed_url ?? "");
    if (!host || !feedUrl) return { ok: false, detail: "feed host/url not configured in Settings", fingerprint: feedConfigFingerprint(s) };
    const rawFeed = await this.pinnedJson(this.feedUrlOrThrow(s), this.feedSecret(s)) as Record<string, unknown>;
    const parsed = parseUpdateFeed(rawFeed, host);
    return { ok: parsed.ok, detail: parsed.error ?? `feed ${parsed.feed?.version} ok`, fingerprint: feedConfigFingerprint(s), feed: parsed.feed };
  }

  /** Package 34: remote update check against the running version. */
  async checkUpdate(raw: { current_version?: string }): Promise<unknown> {
    await this.admin();
    const s = await this.settings("updater.feed");
    if (s.enabled !== true) throw new ProblemException(422, "validation_failed", { detail: "updater.feed is off in Settings." });
    const verdict = testFingerprintVerdict(feedConfigFingerprint(s), String(s.tested_fingerprint ?? ""));
    if (!verdict.ok) {
      throw new ProblemException(422, "validation_failed", { detail: "updater.feed config changed since its connection test; re-test before checking updates." });
    }
    const feedRaw = await this.pinnedJson(this.feedUrlOrThrow(s), this.feedSecret(s)) as Record<string, unknown>;
    const parsed = parseUpdateFeed(feedRaw, String(s.host ?? ""));
    if (!parsed.ok || !parsed.feed) throw new ProblemException(422, "validation_failed", { detail: parsed.error ?? "bad feed" });
    let current = String(raw?.current_version ?? "");
    if (!current) {
      const rows = await this.door.queryRows<{ value: unknown }[]>(
        Prisma.sql`SELECT value FROM public.settings WHERE key = 'updater.current_version'`);
      const v = rows[0]?.value;
      current = typeof v === "string" ? v
        : v && typeof v === "object" && typeof (v as { version?: unknown }).version === "string"
          ? String((v as { version: string }).version) : "0.0.0";
    }
    return { ...remoteUpdateVerdict(current, parsed.feed.version), current_version: current, feed: parsed.feed };
  }

  /** The validated support-centre link from updater.feed (usable https only). */
  async supportLink(): Promise<unknown> {
    await this.admin();
    const feed = await this.settings("updater.feed");
    const verdict = supportLinkVerdict(String(feed.support_centre_url ?? ""));
    return { enabled: feed.enabled === true, usable: verdict.ok, url: verdict.url };
  }

  /** Screen read: the updater.feed config, OFF by default, no secret values.
   * The remote catalog is read only through its own door in MarketplaceService. */
  async config(): Promise<unknown> {
    await this.admin();
    const feed = await this.settings("updater.feed");
    const link = supportLinkVerdict(String(feed.support_centre_url ?? ""));
    return {
      updater_feed: { enabled: feed.enabled === true, host: String(feed.host ?? ""),
        feed_url: String(feed.feed_url ?? ""), support_centre_url: String(feed.support_centre_url ?? ""),
        support_link: { usable: link.ok, url: link.url },
        secret_configured: Boolean(feed.secret_enc), fingerprint: feedConfigFingerprint(feed) },
    };
  }

  /** Screen save: enabling probes the exact config in this save and requires
   * the binding Test fingerprint for that exact config. A remote_catalog
   * payload is refused: the catalog has exactly one door (MarketplaceService). */
  async saveConfig(raw: { updater_feed?: Record<string, unknown>; remote_catalog?: unknown;
    tested_fingerprint?: string; reason?: string }): Promise<unknown> {
    await this.admin();
    if (raw?.remote_catalog !== undefined) {
      throw new ProblemException(422, "validation_failed", {
        detail: "The remote catalog is configured only through its own door (/settings/marketplace/remote); this door never writes it." });
    }
    const reason = String(raw?.reason ?? "").trim();
    if (reason.length < 3) throw new ProblemException(422, "validation_failed", { detail: "a reason of at least 3 characters is required" });
    const httpsOnHost = (url: string, host: string): boolean => {
      try { const u = new URL(url); return u.protocol === "https:" && u.hostname === host; } catch { return false; }
    };
    if (raw.updater_feed) {
      const f = raw.updater_feed;
      const currentFeed = await this.settings("updater.feed");
      const feedSecret = f.clear_secret === true ? "" : (String(f.secret ?? "") || this.feedSecret(currentFeed));
      const supportUrl = String(f.support_centre_url ?? "");
      if (supportUrl && !supportLinkVerdict(supportUrl).ok) {
        throw new ProblemException(422, "validation_failed", { detail: "support_centre_url must be a usable https support link" });
      }
      const value: Record<string, unknown> = { enabled: f.enabled === true, host: String(f.host ?? "") || null,
        feed_url: String(f.feed_url ?? "") || null, support_centre_url: supportUrl || null,
        secret_enc: feedSecret ? encryptSecret(this.secretKey(), "updater.feed", Buffer.from(feedSecret, "utf8")) : "" };
      if (value.enabled) {
        if (!value.host || !value.feed_url || !httpsOnHost(String(value.feed_url), String(value.host))) {
          throw new ProblemException(422, "validation_failed", { detail: "updater.feed needs an https feed_url on the pinned host before it can be enabled" });
        }
        const binding = testFingerprintVerdict(feedConfigFingerprint(value), String(raw.tested_fingerprint ?? ""));
        if (!binding.ok) {
          throw new ProblemException(422, "validation_failed", { detail: `updater.feed was not enabled: ${binding.error}` });
        }
        const parsed = parseUpdateFeed(await this.pinnedJson(String(value.feed_url), feedSecret) as Record<string, unknown>, String(value.host));
        if (!parsed.ok) throw new ProblemException(422, "validation_failed", { detail: `updater.feed was not enabled: its connection test failed (${parsed.error}).` });
        value.tested_fingerprint = feedConfigFingerprint(value);
      }
      await this.door.queryRows(Prisma.sql`SELECT admin_save_setting('updater.feed'::text, 'global'::text, NULL::text, NULL::uuid, NULL::text,
        ${JSON.stringify(value)}::jsonb, ${reason}::text, NULL::text)`);
    }
    return this.config();
  }

  /** Apply approval: the feed must be a vendor-signed manifest with a declared
   * size, the downloaded bytes must match its sha256/size, and the approval is
   * recorded on updater.feed with the reason. No code is executed here and
   * nothing is written outside the database; the host updater claims the
   * approved version through its own door. Unsigned or tampered feeds are
   * refused and recorded on the one outbox. */
  async applyFeed(raw: { reason?: string; fingerprint?: string }): Promise<unknown> {
    await this.admin();
    const reason = String(raw?.reason ?? "").trim();
    if (reason.length < 3) throw new ProblemException(422, "validation_failed", { detail: "a reason of at least 3 characters is required" });
    const s = await this.settings("updater.feed");
    if (s.enabled !== true) throw new ProblemException(422, "validation_failed", { detail: "updater.feed is off in Settings." });
    const binding = testFingerprintVerdict(feedConfigFingerprint(s), String(raw?.fingerprint ?? ""));
    if (!binding.ok) throw new ProblemException(422, "validation_failed", { detail: binding.error ?? "fingerprint mismatch" });
    const feedRaw = await this.pinnedJson(this.feedUrlOrThrow(s), this.feedSecret(s)) as Record<string, unknown>;
    const parsed = parseUpdateFeed(feedRaw, String(s.host ?? ""));
    if (!parsed.ok || !parsed.feed) throw new ProblemException(422, "validation_failed", { detail: parsed.error ?? "bad feed" });
    const pem = await readVendorKeyPem(this.door, this.appConfig);
    const signed = signedFeedVerdict(feedRaw, parsed.feed, pem ?? "");
    if (!signed.ok) {
      await this.recordDelivery("feed_apply_refused", 422, 1, signed.error ?? "unsigned feed");
      throw new ProblemException(422, "validation_failed", { detail: signed.error ?? "update feed is unsigned: apply refused" });
    }
    const resolved = await resolveWebhookUrl(parsed.feed.url);
    if ("error" in resolved) throw new ProblemException(422, "validation_failed", { detail: resolved.error });
    const out = await requestPinnedHttpsBody(resolved.target,
      { method: "GET", headers: { accept: "application/octet-stream" }, timeoutMs: 60000, maxResponseBytes: 512 * 1024 * 1024 });
    if (out.status < 200 || out.status >= 300) {
      await this.recordDelivery("feed_download", out.status, 1, `download answered ${out.status}`);
      throw new ProblemException(502, "validation_failed", { detail: `Update download answered ${out.status}; nothing was approved.` });
    }
    const verdict = downloadVerdict({ sha256: parsed.feed.sha256, size: parsed.feed.size }, out.body);
    if (!verdict.ok) {
      await this.recordDelivery("feed_download_refused", 422, 1, verdict.error ?? "checksum mismatch");
      throw new ProblemException(422, "validation_failed", { detail: verdict.error ?? "downloaded package does not match the signed manifest; refused" });
    }
    const value = { ...s, approved_version: parsed.feed.version, approved_sha256: parsed.feed.sha256,
      approved_at: new Date().toISOString() };
    await this.door.queryRows(Prisma.sql`SELECT admin_save_setting('updater.feed'::text, 'global'::text, NULL::text, NULL::uuid, NULL::text,
      ${JSON.stringify(value)}::jsonb, ${reason}::text, NULL::text)`);
    await this.recordDelivery("feed_apply_approved", 200, 1);
    return { approved: true, version: parsed.feed.version, sha256: parsed.feed.sha256, bytes: verdict.bytes };
  }

  /** Full delete: only updater.feed, config wiped, back to OFF. The remote
   * catalog is deleted only through its own door in MarketplaceService. */
  async wipe(key: string, reason = ""): Promise<unknown> {
    await this.admin();
    if (key !== "updater.feed") {
      throw new ProblemException(422, "validation_failed", { detail: `unknown updater key ${key}` });
    }
    const rows = await this.door.queryRows<{ j: unknown }[]>(Prisma.sql`SELECT updater_settings_delete(${key}::text,
      ${reason.trim().length >= 3 ? reason.trim() : "updater feed full delete"}::text) AS j`);
    return rows[0]?.j ?? { key, deleted: true, enabled: false };
  }

  /** Package 34 point 9: whole-table support totals (SQL counts, no page cap). */
  private async supportTotals(): Promise<Record<string, unknown>> {
    const rows = await this.door.queryRows<Record<string, unknown>[]>(
      Prisma.sql`SELECT count(*)::int AS cases_total,
        count(*) FILTER (WHERE status IN ('open', 'in_progress', 'waiting'))::int AS cases_open,
        count(*) FILTER (WHERE breached
          OR (status IN ('open', 'in_progress', 'waiting') AND resolution_due_at < now()))::int AS cases_breached,
        count(*) FILTER (WHERE status IN ('resolved', 'closed'))::int AS cases_resolved,
        max(opened_at) AS last_case_at
        FROM public.support_cases`);
    return rows[0] ?? {};
  }

  /** Package 34 point 9 Mobile surface: read-only, whitelist, System Admin. */
  async mobileSummary(): Promise<unknown> {
    await this.admin();
    const feed = await this.settings("updater.feed");
    return updaterMobileSummary(feed, await this.supportTotals());
  }

  /** Package 34 point 9 Report Center surface: aggregates + sanitized log. */
  async reportCenter(): Promise<unknown> {
    await this.admin();
    const feed = await this.settings("updater.feed");
    const byStatus = await this.door.queryRows<Record<string, unknown>[]>(
      Prisma.sql`SELECT status AS key, count(*)::int AS count FROM public.support_cases GROUP BY status`);
    const bySeverity = await this.door.queryRows<Record<string, unknown>[]>(
      Prisma.sql`SELECT severity AS key, count(*)::int AS count FROM public.support_cases GROUP BY severity`);
    const recent = await this.door.queryRows<Record<string, unknown>[]>(
      Prisma.sql`SELECT id, status, severity, opened_at, resolved_at,
        (breached OR (status IN ('open', 'in_progress', 'waiting')
                      AND resolution_due_at < now())) AS breached
        FROM public.support_cases ORDER BY opened_at DESC, id DESC LIMIT 20`);
    return { package: UPDATER_PACKAGE, ...updaterReportCenter(feed, await this.supportTotals(), byStatus, bySeverity, recent) };
  }
}
