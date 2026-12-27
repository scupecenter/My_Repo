import { Inject, Injectable, Optional } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../config/config";
import { decryptSecret, encryptSecret, parseEncKey } from "../common/totp";
import { Prisma } from "../../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { ProblemException } from "../common/problem";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/outbound.service";
import { DbDoorService } from "../platform/db-door";
import {
  feedConfigFingerprint, parseUpdateFeed, remoteUpdateVerdict, verifyCatalogSignature,
} from "./updater-marketplace-remote.rules";
import { UPDATER_PACKAGE, updaterDeliveryStatus, updaterMobileSummary, updaterReportCenter } from "./updater-surfaces";

/**
 * Packages 34/41 inside carrier #3345. Activation-only: settings keys
 * updater.feed / marketplace.remote_catalog OFF by default, host fixed from
 * Settings (no config file, zero env), every external request pinned,
 * Test feed bound to the config fingerprint and anti-rollback update
 * check. The remote catalog itself lives only in MarketplaceService
 * (package 41, one config door); no parallel catalog path here.
 */
@Injectable()
export class UpdaterMarketplaceRemoteService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService,
    @Optional() @Inject(APP_CONFIG) private readonly config?: AppConfig) {}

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
    const key = this.config ? parseEncKey(this.config.totpEncKey) : null;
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

  /** Package 34: Test feed (pinned host from Settings, fingerprint-bound). */
  async testFeed(): Promise<unknown> {
    await this.admin();
    const s = await this.settings("updater.feed");
    const host = String(s.host ?? "");
    const feedUrl = String(s.feed_url ?? "");
    if (!host || !feedUrl) return { ok: false, detail: "feed host/url not configured in Settings", fingerprint: feedConfigFingerprint(s) };
    const raw = await this.pinnedJson(this.feedUrlOrThrow(s), this.feedSecret(s)) as Record<string, unknown>;
    const parsed = parseUpdateFeed(raw, host);
    return { ok: parsed.ok, detail: parsed.error ?? `feed ${parsed.feed?.version} ok`, fingerprint: feedConfigFingerprint(s), feed: parsed.feed };
  }

  /** Package 34/41: remote update check against the running version. */
  async checkUpdate(raw: { current_version?: string }): Promise<unknown> {
    await this.admin();
    const s = await this.settings("updater.feed");
    if (s.enabled !== true) throw new ProblemException(422, "validation_failed", { detail: "updater.feed is off in Settings." });
    if (String(s.tested_fingerprint ?? "") !== feedConfigFingerprint(s)) {
      throw new ProblemException(422, "validation_failed", { detail: "updater.feed config changed since its connection test; re-test before checking updates." });
    }
    const feedRaw = await this.pinnedJson(this.feedUrlOrThrow(s), this.feedSecret(s)) as Record<string, unknown>;
    const parsed = parseUpdateFeed(feedRaw, String(s.host ?? ""));
    if (!parsed.ok || !parsed.feed) throw new ProblemException(422, "validation_failed", { detail: parsed.error ?? "bad feed" });
    return { ...remoteUpdateVerdict(String(raw.current_version ?? "0.0.0"), parsed.feed.version), feed: parsed.feed };
  }

  /** Screen read: both configs, OFF by default, no secret values. */
  async config(): Promise<unknown> {
    await this.admin();
    const feed = await this.settings("updater.feed");
    const catalog = await this.settings("marketplace.remote_catalog");
    return {
      updater_feed: { enabled: feed.enabled === true, host: String(feed.host ?? ""),
        feed_url: String(feed.feed_url ?? ""), support_centre_url: String(feed.support_centre_url ?? ""),
        secret_configured: Boolean(feed.secret_enc), fingerprint: feedConfigFingerprint(feed) },
      remote_catalog: { enabled: catalog.enabled === true, host: String(catalog.host ?? ""),
        catalog_url: String(catalog.catalog_url ?? ""),
        vendor_key_configured: String(catalog.vendor_public_key_pem ?? "").length > 0,
        secret_configured: Boolean(catalog.secret_enc),
        fingerprint: feedConfigFingerprint(catalog) },
    };
  }

  /** Screen save (point 4): enabling probes the exact config in this save. */
  async saveConfig(raw: { updater_feed?: Record<string, unknown>; remote_catalog?: Record<string, unknown>; reason?: string }): Promise<unknown> {
    await this.admin();
    const reason = String(raw?.reason ?? "").trim();
    if (reason.length < 3) throw new ProblemException(422, "validation_failed", { detail: "a reason of at least 3 characters is required" });
    const httpsOnHost = (url: string, host: string): boolean => {
      try { const u = new URL(url); return u.protocol === "https:" && u.hostname === host; } catch { return false; }
    };
    if (raw.updater_feed) {
      const f = raw.updater_feed;
      const currentFeed = await this.settings("updater.feed");
      const feedSecret = f.clear_secret === true ? "" : (String(f.secret ?? "") || this.feedSecret(currentFeed));
      const value: Record<string, unknown> = { enabled: f.enabled === true, host: String(f.host ?? "") || null,
        feed_url: String(f.feed_url ?? "") || null, support_centre_url: String(f.support_centre_url ?? "") || null,
        secret_enc: feedSecret ? encryptSecret(this.secretKey(), "updater.feed", Buffer.from(feedSecret, "utf8")) : "" };
      if (value.enabled) {
        if (!value.host || !value.feed_url || !httpsOnHost(value.feed_url, value.host)) {
          throw new ProblemException(422, "validation_failed", { detail: "updater.feed needs an https feed_url on the pinned host before it can be enabled" });
        }
        const parsed = parseUpdateFeed(await this.pinnedJson(String(value.feed_url), feedSecret) as Record<string, unknown>, String(value.host));
        if (!parsed.ok) throw new ProblemException(422, "validation_failed", { detail: `updater.feed was not enabled: its connection test failed (${parsed.error}).` });
        value.tested_fingerprint = feedConfigFingerprint(value);
      }
      await this.door.queryRows(Prisma.sql`SELECT admin_save_setting('updater.feed'::text, 'global'::text, NULL::text, NULL::uuid, NULL::text,
        ${JSON.stringify(value)}::jsonb, ${reason}::text, NULL::text)`);
    }
    if (raw.remote_catalog) {
      const c = raw.remote_catalog;
      const current = await this.settings("marketplace.remote_catalog");
      const vendorKey = String(c.vendor_public_key_pem ?? "") || String(current.vendor_public_key_pem ?? "");
      const value = { enabled: c.enabled === true, host: String(c.host ?? "") || null,
        catalog_url: String(c.catalog_url ?? "") || null,
        secret_enc: String(current.secret_enc ?? ""),
        ...(vendorKey ? { vendor_public_key_pem: vendorKey } : {}) };
      if (value.enabled) {
        if (!value.host || !value.catalog_url || !httpsOnHost(value.catalog_url, value.host) || !vendorKey) {
          throw new ProblemException(422, "validation_failed", { detail: "marketplace.remote_catalog needs an https catalog_url on the pinned host and the vendor public key before it can be enabled" });
        }
        const fetched = await this.pinnedJson(value.catalog_url) as { catalog?: unknown; signature?: string };
        if (!verifyCatalogSignature(JSON.stringify(fetched.catalog ?? []), String(fetched.signature ?? ""), vendorKey)) {
          throw new ProblemException(422, "validation_failed", { detail: "marketplace.remote_catalog was not enabled: its signed catalog test failed." });
        }
      }
      await this.door.queryRows(Prisma.sql`SELECT admin_save_setting('marketplace.remote_catalog'::text, 'global'::text, NULL::text, NULL::uuid, NULL::text,
        ${JSON.stringify(value)}::jsonb, ${reason}::text, NULL::text)`);
    }
    return this.config();
  }

  /** Full delete: only these two keys, config wiped, back to OFF (point 5). */
  async wipe(key: string, reason = ""): Promise<unknown> {
    await this.admin();
    if (key !== "updater.feed" && key !== "marketplace.remote_catalog") {
      throw new ProblemException(422, "validation_failed", { detail: `unknown updater key ${key}` });
    }
    const rows = await this.door.queryRows<{ j: unknown }[]>(Prisma.sql`SELECT updater_settings_delete(${key}::text,
      ${reason.trim().length >= 3 ? reason.trim() : "updater/marketplace remote full delete"}::text) AS j`);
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
