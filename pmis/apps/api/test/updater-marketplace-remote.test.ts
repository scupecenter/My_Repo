import { describe, expect, it } from "vitest";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import {
  catalogEntryVerdict, downloadVerdict, feedConfigFingerprint, normaliseFeedConfig, paginateReleases,
  canonicalFeedJson, parseUpdateFeed, remoteUpdateVerdict, signedFeedVerdict, supportLinkVerdict, testFingerprintVerdict, verifyCatalogSignature,
} from "../src/settings/updater-marketplace-remote.rules";

/** Packages 34/41 (marketplace side) acceptance, pure layer. */
describe("updater + marketplace remote 34/41", () => {
  it("update feed parses, host is pinned from settings, no config file", () => {
    const feed = parseUpdateFeed({ version: "1.2.3", url: "https://updates.example/pkg.tgz", sha256: "a".repeat(64), released_at: "2026-12-27T00:00:00Z" }, "updates.example");
    expect(feed.ok).toBe(true);
    expect(parseUpdateFeed({ version: "1.2.3", url: "https://evil.example/pkg.tgz", sha256: "a".repeat(64) }, "updates.example").ok).toBe(false);
    expect(parseUpdateFeed({ version: "x", url: "https://updates.example/p", sha256: "zz" }, "updates.example").ok).toBe(false);
  });
  it("remote update verdict: newer only, anti-rollback", () => {
    expect(remoteUpdateVerdict("1.2.3", "1.2.4").update).toBe(true);
    expect(remoteUpdateVerdict("1.2.4", "1.2.3").update).toBe(false);
    expect(remoteUpdateVerdict("1.2.3", "1.2.3").update).toBe(false);
  });
  it("signed remote catalog verifies with the vendor key, tamper fails", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const catalog = JSON.stringify([{ key: "pack-a", version: 2 }]);
    const sig = sign(null, Buffer.from(catalog), privateKey).toString("base64");
    expect(verifyCatalogSignature(catalog, sig, pem)).toBe(true);
    expect(verifyCatalogSignature(catalog.replace("2", "3"), sig, pem)).toBe(false);
  });
  it("catalog entry verdict requires checksum and https download on pinned host", () => {
    expect(catalogEntryVerdict({ key: "a", version: 1, download_url: "https://cdn.example/a.json", sha256: "b".repeat(64) }, "cdn.example").ok).toBe(true);
    expect(catalogEntryVerdict({ key: "a", version: 1, download_url: "http://cdn.example/a.json", sha256: "b".repeat(64) }, "cdn.example").ok).toBe(false);
  });
  it("feed fingerprint stable", () => {
    expect(feedConfigFingerprint({ enabled: true, host: "u.example" })).toMatch(/^[0-9a-f]{64}$/);
  });
  it("package 34 field mapping: manifest names map, conflicts refuse", () => {
    const sha = "a".repeat(64);
    const mapped = parseUpdateFeed({ version: "2.0.0", package_url: "https://updates.example/p.tgz", package_sha256: sha, package_size: 123 }, "updates.example");
    expect(mapped.ok).toBe(true);
    expect(mapped.feed?.url).toBe("https://updates.example/p.tgz");
    expect(mapped.feed?.size).toBe(123);
    const conflict = parseUpdateFeed({ version: "2.0.0", url: "https://updates.example/a.tgz", package_url: "https://updates.example/b.tgz", sha256: sha }, "updates.example");
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toMatch(/conflict/);
    expect(parseUpdateFeed({ version: "2.0.0", package_url: "https://updates.example/p.tgz", package_sha256: sha, package_size: 1, size: 2 }, "updates.example").ok).toBe(false);
  });
  it("package 34 support link: https usable, http/credentials/private refused", () => {
    expect(supportLinkVerdict("https://support.example/help").ok).toBe(true);
    expect(supportLinkVerdict("http://support.example/help").ok).toBe(false);
    expect(supportLinkVerdict("https://user:pass@support.example/help").ok).toBe(false);
    expect(supportLinkVerdict("https://127.0.0.1/help").ok).toBe(false);
    expect(supportLinkVerdict("https://192.168.1.5/help").ok).toBe(false);
    expect(supportLinkVerdict("https://100.64.1.5/help").ok).toBe(false);
    expect(supportLinkVerdict("https://[fd00::1]/help").ok).toBe(false);
    expect(supportLinkVerdict("https://[::ffff:127.0.0.1]/help").ok).toBe(false);
  });
  it("package 34 download verdict: actual bytes must match sha256 and size", () => {
    const pkg = Buffer.from("update-package-bytes");
    const sha = createHash("sha256").update(pkg).digest("hex");
    expect(downloadVerdict({ sha256: sha, size: pkg.length }, pkg).ok).toBe(true);
    expect(downloadVerdict({ sha256: "a".repeat(64), size: pkg.length }, pkg).ok).toBe(false);
    expect(downloadVerdict({ sha256: sha, size: 999 }, pkg).ok).toBe(false);
    expect(downloadVerdict({ sha256: sha, size: null }, Buffer.alloc(0)).ok).toBe(false);
  });
  it("package 34 releases pagination is bounded", () => {
    const rel = Array.from({ length: 25 }, (_, i) => ({ version: `1.0.${i}` }));
    expect(paginateReleases(rel, 2, 10)).toMatchObject({ total: 25, pages: 3, page: 2, page_size: 10 });
    expect(paginateReleases(rel, 2, 10).items).toHaveLength(10);
    expect(paginateReleases(rel, 99, 10).items).toHaveLength(0);
    expect(paginateReleases(rel, 1, 10000).page_size).toBe(100);
    expect(paginateReleases("nope", 1, 10).total).toBe(0);
  });
  it("package 34 Test fingerprint is enforced on the normalised config", () => {
    const cfg = normaliseFeedConfig({ enabled: true, host: "updates.example", feed_url: "https://updates.example/feed.json", support_centre_url: "" });
    expect(cfg).toEqual({ enabled: true, host: "updates.example", feed_url: "https://updates.example/feed.json", support_centre_url: null });
    const fp = feedConfigFingerprint({ ...cfg });
    expect(testFingerprintVerdict(fp, fp).ok).toBe(true);
    expect(testFingerprintVerdict(fp, "0".repeat(64)).ok).toBe(false);
    expect(testFingerprintVerdict(fp, "").ok).toBe(false);
    const changed = normaliseFeedConfig({ ...cfg, feed_url: "https://updates.example/other.json" });
    expect(testFingerprintVerdict(feedConfigFingerprint({ ...changed }), fp).ok).toBe(false);
  });
  it("package 34 apply requires a signed manifest with declared size", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const unsigned = { version: "2.0.0", package_url: "https://updates.example/p.tgz", package_sha256: "a".repeat(64), package_size: 123 };
    const signature = sign(null, Buffer.from(canonicalFeedJson(unsigned)), privateKey).toString("base64");
    const raw = { ...unsigned, signature };
    const feed = parseUpdateFeed(raw, "updates.example").feed!;
    expect(signedFeedVerdict(raw, feed, pem).ok).toBe(true);
    expect(signedFeedVerdict(unsigned, parseUpdateFeed(unsigned, "updates.example").feed!, pem).ok).toBe(false);
    expect(signedFeedVerdict({ ...raw, package_size: 124 }, feed, pem).ok).toBe(false);
    expect(signedFeedVerdict(raw, feed, "").ok).toBe(false);
  });
  it("feed secret presence binds the fingerprint; stored config matches tested candidate", () => {
    const base = { enabled: true, host: "updates.example", feed_url: "https://updates.example/feed.json", support_centre_url: null };
    const withSecret = feedConfigFingerprint({ ...base, secret_enc: "v1:sealed" });
    expect(withSecret).not.toBe(feedConfigFingerprint({ ...base }));
    // tested_fingerprint stored beside the config never changes its fingerprint
    expect(feedConfigFingerprint({ ...base, secret_enc: "v1:sealed", tested_fingerprint: withSecret })).toBe(withSecret);
    expect(feedConfigFingerprint({ ...base, secret_configured: true })).toBe(withSecret);
  });
});
