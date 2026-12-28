import { describe, expect, it } from "vitest";
import { isAddressAllowed, isAlwaysBlockedAddress, resolveWebhookUrl } from "../src/common/pinned-https";
import { privateDestinationTransport } from "../src/common/private-destinations";

describe("INT-04 private destinations", () => {
  const setting = { rows: [
    { host: "10.20.0.0/16", kinds: ["erp"], owner: "admin", expires_at: "2099-01-01T00:00:00Z" },
    { host: "jira.corp.internal", port: 8443, kinds: ["jira"] },
    { host: "192.168.1.10", expires_at: "2020-01-01T00:00:00Z" },
  ] };
  it("listed LAN host passes, unlisted and expired are refused", async () => {
    const t = privateDestinationTransport(setting, "https://10.20.3.4/erp", "erp");
    expect(t?.allowPrivateHosts).toEqual(["10.20.0.0/16"]);
    expect(isAddressAllowed("10.20.3.4", "10.20.3.4", t)).toBe(true);
    expect(isAddressAllowed("10.99.3.4", "10.99.3.4", t)).toBe(false);
    expect(privateDestinationTransport(setting, "https://192.168.1.10/x", "erp")).toBeUndefined();
    expect(privateDestinationTransport(setting, "https://10.20.3.4/erp", "jira")).toBeUndefined();
    const ok = await resolveWebhookUrl("https://10.20.3.4/erp", t);
    expect("target" in ok).toBe(true);
    const no = await resolveWebhookUrl("https://10.20.3.4/erp");
    expect("error" in no).toBe(true);
  });
  it("metadata is always refused, allowlisted or not", async () => {
    expect(isAlwaysBlockedAddress("169.254.169.254")).toBe(true);
    expect(isAddressAllowed("169.254.169.254", "169.254.169.254",
      { allowPrivateHosts: ["169.254.169.254", "169.254.0.0/16"] })).toBe(false);
    const r = await resolveWebhookUrl("https://169.254.169.254/latest/meta-data",
      { allowPrivateHosts: ["169.254.169.254"] });
    expect("error" in r).toBe(true);
  });
  it("mTLS: sealed key opens only through the caller's vault opener", () => {
    const withMtls = { rows: [{ host: "10.20.0.0/16", kinds: ["erp"], ca_pem: "CA",
      mtls_cert_pem: "CERT", mtls_key_enc: "sealed-key" }] };
    const t = privateDestinationTransport(withMtls, "https://10.20.3.4/erp", "erp",
      new Date(), (enc) => (enc === "sealed-key" ? "KEY" : null));
    expect(t?.mtls).toEqual({ cert: "CERT", key: "KEY", ca: "CA" });
    const noOpener = privateDestinationTransport(withMtls, "https://10.20.3.4/erp", "erp");
    expect(noOpener?.mtls).toBeUndefined();
    const badKey = privateDestinationTransport(withMtls, "https://10.20.3.4/erp", "erp",
      new Date(), () => null);
    expect(badKey?.mtls).toBeUndefined();
  });
  it("port and kind scope the row", () => {
    expect(privateDestinationTransport(setting, "https://jira.corp.internal:8443/", "jira"))
      .toBeDefined();
    expect(privateDestinationTransport(setting, "https://jira.corp.internal/", "jira"))
      .toBeUndefined();
  });
});
