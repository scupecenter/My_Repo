import { Injectable } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { ProblemException } from "../common/problem";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/outbound.service";
import { DbDoorService } from "../platform/db-door";
import {
  catalogEntryVerdict, feedConfigFingerprint, parseUpdateFeed,
  remoteUpdateVerdict, verifyCatalogSignature,
} from "./updater-marketplace-remote.rules";

/**
 * Packages 34/41 inside carrier #3345. Activation-only: settings keys
 * updater.feed / marketplace.remote_catalog OFF by default, host fixed from
 * Settings (no config file, zero env), every external request pinned,
 * Test feed bound to the config fingerprint, signed remote catalog
 * verified with the vendor key already entered in Settings, download and
 * remote update check feed the existing marketplace package door.
 */
@Injectable()
export class UpdaterMarketplaceRemoteService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService) {}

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

  private async pinnedJson(url: string): Promise<unknown> {
    const resolved = await resolveWebhookUrl(url);
    if ("error" in resolved) throw new ProblemException(422, "validation_failed", { detail: resolved.error });
    const out = await requestPinnedHttpsBody(resolved.target, {
      method: "GET", headers: { accept: "application/json" }, timeoutMs: 30000, maxResponseBytes: 2097152,
    });
    if (out.status < 200 || out.status >= 300) {
      throw new ProblemException(502, "validation_failed", { detail: `Remote answered ${out.status}.` });
    }
    return JSON.parse(out.body.toString("utf8") || "{}") as unknown;
  }

  /** Package 34: Test feed (pinned host from Settings, fingerprint-bound). */
  async testFeed(): Promise<unknown> {
    await this.admin();
    const s = await this.settings("updater.feed");
    const host = String(s.host ?? "");
    const feedUrl = String(s.feed_url ?? "");
    if (!host || !feedUrl) return { ok: false, detail: "feed host/url not configured in Settings", fingerprint: feedConfigFingerprint(s) };
    const raw = await this.pinnedJson(feedUrl) as Record<string, unknown>;
    const parsed = parseUpdateFeed(raw, host);
    return { ok: parsed.ok, detail: parsed.error ?? `feed ${parsed.feed?.version} ok`, fingerprint: feedConfigFingerprint(s), feed: parsed.feed };
  }

  /** Package 34/41: remote update check against the running version. */
  async checkUpdate(raw: { current_version?: string }): Promise<unknown> {
    await this.admin();
    const s = await this.settings("updater.feed");
    if (s.enabled !== true) throw new ProblemException(422, "validation_failed", { detail: "updater.feed is off in Settings." });
    const feedRaw = await this.pinnedJson(String(s.feed_url ?? "")) as Record<string, unknown>;
    const parsed = parseUpdateFeed(feedRaw, String(s.host ?? ""));
    if (!parsed.ok || !parsed.feed) throw new ProblemException(422, "validation_failed", { detail: parsed.error ?? "bad feed" });
    return { ...remoteUpdateVerdict(String(raw.current_version ?? "0.0.0"), parsed.feed.version), feed: parsed.feed };
  }

  /** Package 41: signed remote catalog; entries verified before download. */
  async remoteCatalog(): Promise<unknown> {
    await this.admin();
    const s = await this.settings("marketplace.remote_catalog");
    if (s.enabled !== true) throw new ProblemException(422, "validation_failed", { detail: "marketplace.remote_catalog is off in Settings." });
    const host = String(s.host ?? "");
    const raw = await this.pinnedJson(String(s.catalog_url ?? "")) as { catalog?: unknown; signature?: string };
    const catalogJson = JSON.stringify(raw.catalog ?? []);
    const vendorKey = String(s.vendor_public_key_pem ?? "");
    if (!vendorKey || !verifyCatalogSignature(catalogJson, String(raw.signature ?? ""), vendorKey)) {
      throw new ProblemException(422, "validation_failed", { detail: "Remote catalog signature does not verify." });
    }
    const entries = (Array.isArray(raw.catalog) ? raw.catalog : []) as Record<string, unknown>[];
    return {
      entries: entries.map((e) => ({ ...e, verdict: catalogEntryVerdict(e as never, host) })),
      fingerprint: feedConfigFingerprint(s),
    };
  }

  /** Full delete: config wiped, back to OFF. */
  async wipe(key: string): Promise<unknown> {
    await this.admin();
    await this.door.queryRows(Prisma.sql`SELECT admin_save_setting(${key}::text, 'global'::text, NULL::text, NULL::uuid, NULL::text,
      ${JSON.stringify({ enabled: false })}::jsonb, 'updater/marketplace remote full delete'::text, NULL::text)`);
    return { key, wiped: true, enabled: false };
  }
}
