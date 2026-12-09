import { describe, expect, it } from "vitest";
import { canonicalJson, checkSignature, signBundle, unsigned } from "../src/settings/settings-transfer.sign";

/** Settings transfer signature (contract 0.15.2784): pure functions, no database. */
const KEY = "k".repeat(40);
const bundle = () => ({ kind: "pmis-settings-bundle", version: 1, exported_at: "2026-12-03T00:00:00Z", settings: [{ key: "a.b", value: { y: 1, x: [2, { d: 1, c: 2 }] } }] }) as Record<string, unknown>;

describe("settings bundle signature", () => {
  it("canonical JSON ignores key order", () => {
    expect(canonicalJson({ b: 1, a: { d: 1, c: 2 } })).toBe(canonicalJson({ a: { c: 2, d: 1 }, b: 1 }));
  });
  it("a signed bundle verifies with the same key and the signature field is not part of what is signed", () => {
    const b = bundle();
    const signed = { ...b, signature: signBundle(b, KEY) };
    expect(checkSignature(signed, KEY)).toBe("valid");
    expect(unsigned(signed)).toEqual(b);
  });
  it("a changed value, another key or a bad shape is invalid; no signature is unsigned", () => {
    const b = bundle();
    const signed = { ...b, signature: signBundle(b, KEY) };
    const edited = { ...signed, settings: [{ key: "a.b", value: 2 }] };
    expect(checkSignature(edited, KEY)).toBe("invalid");
    expect(checkSignature(signed, "z".repeat(40))).toBe("invalid");
    expect(checkSignature({ ...b, signature: { alg: "none", value: "x" } }, KEY)).toBe("invalid");
    expect(checkSignature(b, KEY)).toBe("unsigned");
  });
  it("without a key nothing is checked", () => {
    expect(checkSignature(bundle(), undefined)).toBe("not_required");
    expect(checkSignature({ ...bundle(), signature: { alg: "x", value: "y" } }, undefined)).toBe("not_required");
  });
});
