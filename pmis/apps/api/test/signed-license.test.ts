import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  licenseFingerprintDecision,
  publicKeyFingerprint,
  SignedLicenseError,
  verifySignedLicense,
} from "../src/sales-readiness/signed-license";

/** Signed-license protection (9968): real Ed25519 verification, offline, no database. */
const vendor = generateKeyPairSync("ed25519");
const attacker = generateKeyPairSync("ed25519");
const vendorPem = vendor.publicKey.export({ type: "spki", format: "pem" }).toString();

const payload = {
  license_id: "LIC-TEST-1",
  issued_to: "Isolated test customer",
  edition: "professional",
  seat_limit: 2,
  modules: ["pmo"],
  issued_at: "2026-12-12T00:00:00.000Z",
  expires_at: "2027-12-31T00:00:00.000Z",
  grace_days: 30,
};

function signed(doc: unknown, key = vendor.privateKey) {
  return {
    payload: doc,
    signature: sign(null, Buffer.from(canonicalJson(doc), "utf8"), key).toString("base64"),
  };
}

describe("signed license verification (9968)", () => {
  it("accepts a vendor-signed license and reports both fingerprints", () => {
    const out = verifySignedLicense(signed(payload), vendorPem);
    expect(out.payload.license_id).toBe("LIC-TEST-1");
    expect(out.payload.seat_limit).toBe(2);
    expect(out.payload.modules).toEqual(["pmo"]);
    expect(out.signatureFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(out.signingKeyFingerprint).toBe(publicKeyFingerprint(vendorPem));
  });

  it("canonical JSON is key-order independent", () => {
    const shuffled = Object.fromEntries(Object.entries(payload).reverse());
    expect(canonicalJson(shuffled)).toBe(canonicalJson(payload));
    expect(verifySignedLicense(signed(shuffled), vendorPem).payload.license_id).toBe("LIC-TEST-1");
  });

  it("refuses a forged license (payload changed after signing)", () => {
    const doc = signed(payload);
    const forged = { ...doc, payload: { ...payload, seat_limit: 9999 } };
    expect(() => verifySignedLicense(forged, vendorPem)).toThrowError(SignedLicenseError);
    try {
      verifySignedLicense(forged, vendorPem);
    } catch (e) {
      expect((e as SignedLicenseError).code).toBe("forged");
    }
  });

  it("refuses a license signed by another key", () => {
    expect(() => verifySignedLicense(signed(payload, attacker.privateKey), vendorPem)).toThrowError(
      /does not verify/,
    );
  });

  it("refuses unsigned documents", () => {
    for (const doc of [{ payload }, { payload, signature: "" }, {}, null, "license"]) {
      try {
        verifySignedLicense(doc, vendorPem);
        expect.unreachable();
      } catch (e) {
        expect((e as SignedLicenseError).code).toBe("unsigned");
      }
    }
  });

  it("refuses imports while no vendor key is installed (placeholder), without a kill-switch", () => {
    try {
      verifySignedLicense(signed(payload), null);
      expect.unreachable();
    } catch (e) {
      expect((e as SignedLicenseError).code).toBe("no_vendor_key");
      expect((e as Error).message).toContain("Existing use keeps working");
    }
  });

  it("refuses when the installed key does not match the trusted fingerprint", () => {
    try {
      verifySignedLicense(signed(payload), vendorPem, "a".repeat(64));
      expect.unreachable();
    } catch (e) {
      expect((e as SignedLicenseError).code).toBe("key_mismatch");
    }
    expect(
      verifySignedLicense(signed(payload), vendorPem, publicKeyFingerprint(vendorPem)).payload.license_id,
    ).toBe("LIC-TEST-1");
  });

  it("refuses malformed payloads even when signed", () => {
    for (const bad of [
      { ...payload, license_id: "" },
      { ...payload, seat_limit: -1 },
      { ...payload, modules: [42] },
      { ...payload, grace_days: 400 },
      { ...payload, edition: "gold" },
    ]) {
      try {
        verifySignedLicense(signed(bad), vendorPem);
        expect.unreachable();
      } catch (e) {
        expect((e as SignedLicenseError).code).toBe("invalid_payload");
      }
    }
  });

  it("accepts unlimited seats, every module and perpetual expiry", () => {
    const out = verifySignedLicense(
      signed({ ...payload, seat_limit: null, modules: [], expires_at: null, edition: null }),
      vendorPem,
    );
    expect(out.payload.seat_limit).toBeNull();
    expect(out.payload.modules).toEqual([]);
    expect(out.payload.expires_at).toBeNull();
  });
  it("item 19: installation_fingerprint binds the license; unbound legacy stays null", () => {
    const fp = "a".repeat(64);
    expect(verifySignedLicense(signed({ ...payload, installation_fingerprint: fp }), vendorPem).payload.installation_fingerprint).toBe(fp);
    expect(verifySignedLicense(signed(payload), vendorPem).payload.installation_fingerprint).toBeNull();
    expect(() => verifySignedLicense(signed({ ...payload, installation_fingerprint: "xyz" }), vendorPem)).toThrowError(SignedLicenseError);
  });
  it("item 19: mismatch refuses new use only, never a kill-key", () => {
    const fp = "a".repeat(64);
    expect(licenseFingerprintDecision({ bound: fp, actual: fp })).toBe("allow");
    expect(licenseFingerprintDecision({ bound: fp, actual: "b".repeat(64) })).toBe("refuse-new-use");
    expect(licenseFingerprintDecision({ bound: null, actual: "b".repeat(64) })).toBe("allow-unbound");
    expect(licenseFingerprintDecision({ bound: fp, actual: null })).toBe("refuse-new-use");
    // Settings (9981 section 5): enforcement off only warns; requiring binding
    // refuses an unbound license, and only while enforcement is on.
    expect(licenseFingerprintDecision({ bound: fp, actual: "b".repeat(64), enforceBinding: false })).toBe("allow");
    expect(licenseFingerprintDecision({ bound: null, actual: fp, requireBinding: true })).toBe("refuse-unbound");
    expect(licenseFingerprintDecision({ bound: null, actual: fp, requireBinding: true, enforceBinding: false })).toBe("allow-unbound");
  });
});
