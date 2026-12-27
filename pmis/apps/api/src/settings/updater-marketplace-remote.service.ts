import { Injectable, Logger } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { ProblemException } from "../common/problem";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/pinned-https";
import { DbDoorService } from "../platform/db-door";
import {
  downloadVerdict, feedConfigFingerprint, normaliseFeedConfig, paginateReleases, parseUpdateFeed,
  remoteUpdateVerdict, signedFeedVerdict, supportLinkVerdict, testFingerprintVerdict,
  type FeedConfigValue, type UpdateFeed,
} from "./updater-marketplace-remote.rules";

/**
 * Packages 34/41 inside carrier #3345. Activation-only: settings keys
 * updater.feed / marketplace.remote_catalog OFF by default, host fixed from
 * Settings (no config file, zero env), every external request pinned.
 * Package 34 (Updater/Support): Test is fingerprint-enforced (enabling or
 * applying with a config that was not the exact tested config is refused),
 * the update package is actually downloaded over the pinned host and its
 * sha256/size verified before apply approves that exact version through the
 * existing updater door (updater.approved_version + updater_record, whose
 * Outbox event is the sole event path; the host service then applies and
 * rolls back), and the support-centre link is validated, probed when it sits
 * on the pinned host, rendered on the screen and synced to the existing
 * support.portal_url the Support Centre reads. The remote catalog itself
 * lives only in MarketplaceService (package 41, one config door); no
 * parallel catalog path here.
 */
@Injectable()
export class UpdaterMarketplaceRemoteService {
  private readonly log = new Logger("updater-feed");
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly door: DbDoorService, private readonly access: AccessService) {}

  /** Serialises save/apply/wipe in this process so a double submit dedupes
   * on the approved version instead of downloading/recording twice. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(fn, fn);
    this.tail = run.catch((e) => { this.log.warn(`updater failure-record failed: ${e instanceof Error ? e.message : "error"}`); return null; });
    return run;
  }

  /** The central external kill switch suspends this external feed too. */
  private async assertNotSuspended(): Promise<void> {
    const v = await this.settings("integrations.external_suspended") as { suspended?: unknown } | boolean;
    if (v === true || (typeof v === "object" && v !== null && v.suspended === true)) {
      throw new ProblemException(422, "validation_failed", { detail: "External access is suspended by the central kill switch; the updater feed was not contacted." });
    }
  }

  private async settings(key: string): Promise<Record<string, unknown>> {
    const rows = await this.door.queryRows<{ value: Record<string, unknown> }[]>(
      Prisma.sql`SELECT value FROM public.settings WHERE key = ${key}`);
    return rows[0]?.value ?? { enabled: false };
  }

  private async scalarSetting(key: string): Promise<string> {
    const rows = await this.door.queryRows<{ value: unknown }[]>(
      Prisma.sql`SELECT value FROM public.settings WHERE key = ${key}`);
    return typeof rows[0]?.value === "string" ? rows[0].value : "";
  }

  private async saveSetting(key: string, value: unknown, reason: string): Promise<void> {
    await this.door.queryRows(Prisma.sql`SELECT admin_save_setting(${key}::text, 'global'::text, NULL::text, NULL::uuid, NULL::text,
      ${JSON.stringify(value)}::jsonb, ${reason}::text, NULL::text)`);
  }

  private async admin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) {
      throw new ProblemException(403, "action_forbidden", { detail: "System administrators only." });
    }
  }

  /** Pinned HTTPS GET with bounded retry on transient failure (point 7):
   * network errors and 5xx retry up to 3 attempts; 4xx never retries. */
  private async pinnedBytes(url: string, maxResponseBytes: number, timeoutMs = 30000): Promise<{ status: number; body: Buffer; attempts: number }> {
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const resolved = await resolveWebhookUrl(url);
        if ("error" in resolved) throw new ProblemException(422, "validation_failed", { detail: resolved.error });
        const out = await requestPinnedHttpsBody(resolved.target, {
          method: "GET", headers: { accept: "application/json, application/octet-stream" }, timeoutMs, maxResponseBytes,
        });
        if (out.status >= 500 && attempt < 3) {
          await new Promise((r) => setTimeout(r, 250 * attempt));
          continue;
        }
        return { ...out, attempts: attempt };
      } catch (e) {
        if (e instanceof ProblemException) throw e;
        lastError = e;
        if (attempt < 3) await new Promise((r) => setTimeout(r, 250 * attempt));
      }
    }
    throw new ProblemException(502, "validation_failed", {
      detail: `Pinned request to the Settings host failed after 3 attempts (${lastError instanceof Error ? lastError.message : "network error"}).`,
    });
  }

  private async pinnedJson(url: string): Promise<unknown> {
    const out = await this.pinnedBytes(url, 2097152);
    if (out.status < 200 || out.status >= 300) {
      throw new ProblemException(502, "validation_failed", { detail: `Remote answered ${out.status}.` });
    }
    return JSON.parse(out.body.toString("utf8") || "{}") as unknown;
  }

  private feedUrlOrThrow(s: FeedConfigValue): string {
    let url: URL;
    try { url = new URL(s.feed_url ?? ""); } catch {
      throw new ProblemException(422, "validation_failed", { detail: "feed_url is not a URL." });
    }
    if (url.protocol !== "https:" || url.hostname !== s.host || url.username || url.password) {
      throw new ProblemException(422, "validation_failed", { detail: "feed_url must be https on the pinned Settings host; nothing was fetched." });
    }
    return s.feed_url as string;
  }

  /** Support link state for a config: usable only when enabled and the link
   * verdict passes; probed over the pinned host only when it sits there
   * (a foreign support host is never fetched by the server: no SSRF). */
  private async supportState(value: FeedConfigValue, probe: boolean): Promise<{ url: string | null; usable: boolean; probed: boolean; ok: boolean; detail: string }> {
    if (!value.support_centre_url) return { url: null, usable: false, probed: false, ok: true, detail: "no support centre link configured" };
    const verdict = supportLinkVerdict(value.support_centre_url);
    if (!verdict.ok || !verdict.url) return { url: null, usable: false, probed: false, ok: false, detail: verdict.error ?? "support link refused" };
    const onPinnedHost = new URL(verdict.url).hostname === value.host;
    if (!probe || !onPinnedHost) {
      return { url: verdict.url, usable: value.enabled, probed: false, ok: true,
        detail: onPinnedHost ? "support link validated" : "support link validated (foreign host: opened by the browser, never fetched by the server)" };
    }
    const out = await this.pinnedBytes(verdict.url, 262144);
    const ok = out.status >= 200 && out.status < 400;
    return { url: verdict.url, usable: value.enabled && ok, probed: true, ok,
      detail: ok ? `support link answered ${out.status} on the pinned host` : `support link answered ${out.status} on the pinned host` };
  }

  private async probeFeed(value: FeedConfigValue): Promise<{ feed: UpdateFeed | null; error: string | null; feed_error: string | null; support: Awaited<ReturnType<UpdaterMarketplaceRemoteService["supportState"]>>; raw: Record<string, unknown> }> {
    const raw = await this.pinnedJson(this.feedUrlOrThrow(value)) as Record<string, unknown>;
    const parsed = parseUpdateFeed(raw, value.host ?? "");
    const support = await this.supportState(value, true);
    return { feed: parsed.feed, feed_error: parsed.error, error: parsed.error ?? (support.ok ? null : support.detail), support, raw };
  }

  /**
   * Package 34: Test feed, fingerprint-enforced. Testing the saved config
   * requires its exact fingerprint; testing a draft returns the fingerprint
   * of that exact draft, and enabling later requires it unchanged.
   */
  async testFeed(raw: { updater_feed?: Record<string, unknown>; fingerprint?: string } = {}): Promise<unknown> {
    await this.admin();
    await this.assertNotSuspended();
    const draft = raw?.updater_feed ? normaliseFeedConfig(raw.updater_feed) : null;
    const value = draft ?? normaliseFeedConfig(await this.settings("updater.feed"));
    const fingerprint = feedConfigFingerprint({ ...value });
    if (!draft || raw?.fingerprint) {
      const verdict = testFingerprintVerdict(fingerprint, String(raw?.fingerprint ?? ""));
      if (!verdict.ok) throw new ProblemException(422, "validation_failed", { detail: verdict.error ?? "updater feed refused" });
    }
    if (!value.host || !value.feed_url) {
      return { ok: false, detail: "feed host/url not configured in Settings", fingerprint, support: await this.supportState(value, false) };
    }
    const probe = await this.probeFeed(value);
    return { ok: !probe.error, detail: probe.error ?? `feed ${probe.feed?.version} ok; ${probe.support.detail}`,
      fingerprint, feed: probe.feed, support: probe.support };
  }

  /** Package 34: remote update check against the running version in Settings
   * (a client-supplied version is only a fallback when Settings has none),
   * with bounded pagination over a feed releases list when present. */
  async checkUpdate(raw: { current_version?: string; page?: number; page_size?: number }): Promise<unknown> {
    await this.admin();
    await this.assertNotSuspended();
    const value = normaliseFeedConfig(await this.settings("updater.feed"));
    if (!value.enabled) throw new ProblemException(422, "validation_failed", { detail: "updater.feed is off in Settings." });
    const probe = await this.probeFeed(value);
    if (!probe.feed) throw new ProblemException(422, "validation_failed", { detail: probe.feed_error ?? "bad feed" });
    const current = (await this.scalarSetting("updater.current_version")) || String(raw?.current_version ?? "0.0.0");
    const page = paginateReleases(probe.raw.releases, raw?.page, raw?.page_size);
    const parsed = page.items.map((r) => parseUpdateFeed(
      (typeof r === "object" && r !== null ? r : {}) as Record<string, unknown>, value.host ?? ""));
    return { ...remoteUpdateVerdict(current, probe.feed.version), current_version: current, feed: probe.feed,
      support: probe.support,
      releases: { ...page, items: parsed.filter((x) => x.ok).map((x) => x.feed),
        invalid: parsed.filter((x) => !x.ok).length } };
  }

  private async record(kind: string, state: string, from: string | null, to: string, detail: string, reason: string): Promise<unknown> {
    const rows = await this.door.queryRows<{ r: unknown }[]>(
      Prisma.sql`SELECT updater_record(${kind}::text, ${state}::text, ${from}::text, ${to}::text, 'pull'::text, ${detail}::text, ${reason}::text) AS r`);
    return rows[0]?.r ?? null;
  }

  /**
   * Package 34: download and apply an actual update. The package bytes are
   * downloaded from the pinned feed host and verified (sha256 + declared
   * size) here; apply then approves that exact version through the existing
   * updater door (feed_url + manual_approve + approved_version +
   * updater_record), so the host service pulls, backs up, applies, health
   * checks and rolls back. A repeat apply of the approved version dedupes;
   * a refused/failed download is recorded (log/DLQ) and nothing is approved.
   */
  async applyUpdate(raw: { reason?: string; fingerprint?: string }): Promise<unknown> {
    return this.serial(() => this.applyUpdateLocked(raw));
  }

  private async applyUpdateLocked(raw: { reason?: string; fingerprint?: string }): Promise<unknown> {
    await this.admin();
    await this.assertNotSuspended();
    const reason = String(raw?.reason ?? "").trim();
    if (reason.length < 3) throw new ProblemException(422, "validation_failed", { detail: "a reason of at least 3 characters is required" });
    const value = normaliseFeedConfig(await this.settings("updater.feed"));
    if (!value.enabled) throw new ProblemException(422, "validation_failed", { detail: "updater.feed is off in Settings; nothing was downloaded." });
    const verdict = testFingerprintVerdict(feedConfigFingerprint({ ...value }), String(raw?.fingerprint ?? ""));
    if (!verdict.ok) throw new ProblemException(422, "validation_failed", { detail: verdict.error ?? "updater feed refused" });
    const probe = await this.probeFeed(value);
    if (!probe.feed) throw new ProblemException(422, "validation_failed", { detail: probe.feed_error ?? "bad feed" });
    const feed = probe.feed;
    const current = (await this.scalarSetting("updater.current_version")) || null;
    if (current && !remoteUpdateVerdict(current, feed.version).update) {
      throw new ProblemException(409, "invalid_transition", {
        detail: `feed version ${feed.version} is not newer than the installed ${current}: anti-rollback refused, nothing was downloaded.` });
    }
    const signed = signedFeedVerdict(probe.raw, feed, await this.scalarSetting("updater.signing_public_key"));
    if (!signed.ok) {
      await this.record("apply", "refused", current, feed.version, signed.error ?? "unsigned feed refused", reason)
        .catch((e) => { this.log.warn(`updater refused-record failed: ${e instanceof Error ? e.message : "error"}`); return null; });
      throw new ProblemException(422, "validation_failed", { detail: signed.error ?? "updater feed refused" });
    }
    const approved = await this.scalarSetting("updater.approved_version");
    const mode = await this.scalarSetting("updater.mode");
    if (approved === feed.version && (mode === "manual_approve" || mode === "auto_in_window")) {
      return { applied: false, deduped: true, version: feed.version, current_version: current,
        detail: `version ${feed.version} is already approved for the host updater; not downloaded or recorded again`, support: probe.support };
    }
    let pkg: Buffer;
    try {
      const out = await this.pinnedBytes(feed.url, 134217728, 120000);
      if (out.status < 200 || out.status >= 300) {
        throw new ProblemException(502, "validation_failed", { detail: `Update package download answered ${out.status} after ${out.attempts} attempt(s).` });
      }
      pkg = out.body;
    } catch (e) {
      const detail = e instanceof Error ? e.message : "update package download failed";
      await this.record("apply", "failed", current, feed.version, `download failed: ${detail}`, reason).catch((e) => { this.log.warn(`updater failure-record failed: ${e instanceof Error ? e.message : "error"}`); return null; });
      throw e;
    }
    const check = downloadVerdict(feed, pkg);
    if (!check.ok) {
      await this.record("apply", "refused", current, feed.version, check.error ?? "download refused", reason).catch((e) => { this.log.warn(`updater failure-record failed: ${e instanceof Error ? e.message : "error"}`); return null; });
      throw new ProblemException(422, "validation_failed", { detail: check.error ?? "updater feed refused" });
    }
    await this.saveSetting("updater.feed_url", value.feed_url, reason);
    await this.saveSetting("updater.require_backup", true, reason);
    await this.saveSetting("updater.auto_rollback", true, reason);
    if (mode !== "manual_approve" && mode !== "auto_in_window") await this.saveSetting("updater.mode", "manual_approve", reason);
    await this.saveSetting("updater.approved_version", feed.version, reason);
    const run = await this.record("apply", "approved", current, feed.version,
      `signed package downloaded from the pinned host (${check.bytes} bytes, sha256/size/signature verified), backup+auto-rollback required, approved; host updater applies it`, reason);
    return { applied: true, deduped: false, version: feed.version, current_version: current,
      bytes: check.bytes, sha256: check.sha256, run, support: probe.support };
  }

  /** Package 34: the usable support-centre link (validated, enabled only). */
  async supportLink(): Promise<unknown> {
    await this.admin();
    const value = normaliseFeedConfig(await this.settings("updater.feed"));
    const support = await this.supportState(value, false);
    return { ...support, enabled: value.enabled };
  }

  /** Screen read: updater config only, OFF by default, no secret values.
   * The remote catalog (package 41) is read/saved/deleted solely through
   * MarketplaceService (/settings/marketplace/remote); this door never
   * touches marketplace.remote_catalog, so it cannot wipe its sealed secret. */
  async config(): Promise<unknown> {
    await this.admin();
    const feed = normaliseFeedConfig(await this.settings("updater.feed"));
    return {
      updater_feed: { enabled: feed.enabled, host: feed.host ?? "",
        feed_url: feed.feed_url ?? "", support_centre_url: feed.support_centre_url ?? "",
        support_link: await this.supportState(feed, false),
        current_version: await this.scalarSetting("updater.current_version"),
        approved_version: await this.scalarSetting("updater.approved_version"),
        signing_key_configured: (await this.scalarSetting("updater.signing_public_key")).trim().length > 0,
        fingerprint: feedConfigFingerprint({ ...feed }) },
    };
  }

  /**
   * Screen save (point 4): enabling the updater feed requires the Test
   * fingerprint of this exact config and re-probes it in the same save; the
   * support link is synced to support.portal_url only while enabled, and
   * cleared there when disabled/removed if it still holds this feed's link.
   * A remote_catalog payload is refused here: package 41 has its own door.
   */
  async saveConfig(raw: { updater_feed?: Record<string, unknown>; remote_catalog?: Record<string, unknown>; tested_fingerprint?: string; reason?: string }): Promise<unknown> {
    return this.serial(async () => {
      await this.admin();
      const reason = String(raw?.reason ?? "").trim();
      if (reason.length < 3) throw new ProblemException(422, "validation_failed", { detail: "a reason of at least 3 characters is required" });
      if (raw.remote_catalog) {
        throw new ProblemException(422, "validation_failed", { detail: "The remote catalog is saved only through /settings/marketplace/remote; nothing was saved here." });
      }
      if (!raw.updater_feed) throw new ProblemException(422, "validation_failed", { detail: "updater_feed is required" });
      const before = normaliseFeedConfig(await this.settings("updater.feed"));
      const value = normaliseFeedConfig(raw.updater_feed);
      if (value.support_centre_url && !supportLinkVerdict(value.support_centre_url).ok) {
        throw new ProblemException(422, "validation_failed", { detail: supportLinkVerdict(value.support_centre_url).error ?? "updater feed refused" });
      }
      if (value.enabled) {
        await this.assertNotSuspended();
        let hostOk = false;
        try { const u = new URL(value.feed_url ?? ""); hostOk = u.protocol === "https:" && u.hostname === value.host && !u.username && !u.password; } catch { hostOk = false; }
        if (!value.host || !value.feed_url || !hostOk) {
          throw new ProblemException(422, "validation_failed", { detail: "updater.feed needs an https feed_url on the pinned host before it can be enabled" });
        }
        const verdict = testFingerprintVerdict(feedConfigFingerprint({ ...value }), String(raw.tested_fingerprint ?? ""));
        if (!verdict.ok) throw new ProblemException(422, "validation_failed", { detail: `updater.feed was not enabled: ${verdict.error}` });
        const probe = await this.probeFeed(value);
        if (probe.error) throw new ProblemException(422, "validation_failed", { detail: `updater.feed was not enabled: its connection test failed (${probe.error}).` });
      }
      await this.saveSetting("updater.feed", value, reason);
      const portal = await this.scalarSetting("support.portal_url");
      if (value.enabled && value.support_centre_url) {
        await this.saveSetting("support.portal_url", value.support_centre_url, reason);
      } else if (portal && (portal === before.support_centre_url || portal === value.support_centre_url)) {
        await this.saveSetting("support.portal_url", "", reason);
      }
      return this.config();
    });
  }

  /** Full delete of the updater feed only (point 5): config wiped back to
   * OFF, pending approved version cancelled, support.portal_url cleared
   * only when it still holds this feed's link. The remote catalog and its
   * sealed secret are deleted solely through DELETE /settings/marketplace/remote. */
  async wipe(key: string, reason = ""): Promise<unknown> {
    return this.serial(async () => {
      await this.admin();
      if (key !== "updater.feed") {
        throw new ProblemException(422, "validation_failed", { detail: `unknown updater key ${key}; the remote catalog is deleted only through /settings/marketplace/remote` });
      }
      const why = reason.trim().length >= 3 ? reason.trim() : "updater feed full delete";
      const before = normaliseFeedConfig(await this.settings("updater.feed"));
      await this.saveSetting(key, { enabled: false, host: null, feed_url: null, support_centre_url: null }, why);
      await this.saveSetting("updater.approved_version", "", why);
      if (before.support_centre_url && (await this.scalarSetting("support.portal_url")) === before.support_centre_url) {
        await this.saveSetting("support.portal_url", "", why);
      }
      return { key, wiped: true, enabled: false };
    });
  }
}
