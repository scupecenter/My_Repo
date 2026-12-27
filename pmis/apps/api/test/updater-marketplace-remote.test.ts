import { describe, expect, it } from "vitest";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  catalogEntryVerdict, feedConfigFingerprint, parseUpdateFeed,
  remoteUpdateVerdict, verifyCatalogSignature,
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
});
