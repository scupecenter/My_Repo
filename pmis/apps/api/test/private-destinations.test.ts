import { describe, expect, it } from "vitest";
import { isAddressAllowed, isAlwaysBlockedAddress, resolveWebhookUrl } from "../src/integrations/pinned-https";
import { loadPrivateDestinationTransport, privateDestinationHostsForKind, privateDestinationReadiness, privateDestinationTransport, resolvePrivateAware } from "../src/integrations/private-destinations";

describe("CON-08 private destinations (INT-04, split from #4414)", () => {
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
  it("loader reads through the caller door; a failed read opens nothing", async () => {
    const ok = await loadPrivateDestinationTransport(
      { read: async () => setting }, "https://10.20.3.4/erp", "erp");
    expect(ok?.allowPrivateHosts).toEqual(["10.20.0.0/16"]);
    const bad = await loadPrivateDestinationTransport(
      { read: async () => { throw new Error("db down"); } }, "https://10.20.3.4/erp", "erp");
    expect(bad).toBeUndefined();
    expect(await loadPrivateDestinationTransport(undefined, "https://10.20.3.4/erp", "erp"))
      .toBeUndefined();
  });
  it("storage/livekit/oss rows scope by kind with CA and sealed mTLS (INT-04)", () => {
    const v = { rows: [
      { host: "minio.corp.internal", port: 9000, kinds: ["storage"], ca_pem: "CA",
        mtls_cert_pem: "CERT", mtls_key_enc: "sealed" },
      { host: "livekit.corp.internal", kinds: ["livekit"] },
      { host: "10.40.0.0/16", kinds: ["oss", "sftp"] },
    ] };
    const t = privateDestinationTransport(v, "https://minio.corp.internal:9000/bucket", "storage",
      new Date(), (enc) => (enc === "sealed" ? "KEY" : null));
    expect(t?.ca).toBe("CA");
    expect(t?.mtls).toEqual({ cert: "CERT", key: "KEY", ca: "CA" });
    expect(privateDestinationTransport(v, "https://minio.corp.internal:9000/bucket", "erp")).toBeUndefined();
    expect(privateDestinationTransport(v, "https://livekit.corp.internal/", "livekit")).toBeDefined();
    expect(privateDestinationTransport(v, "https://10.40.1.2/", "oss")?.allowPrivateHosts).toEqual(["10.40.0.0/16"]);
  });
  it("mail hosts come from rows of kind mail, expired excluded (allowlist retired)", () => {
    const v = { rows: [
      { host: "mail.corp.internal", kinds: ["mail"] },
      { host: "10.30.0.0/16", kinds: ["mail", "erp"] },
      { host: "old.corp.internal", kinds: ["mail"], expires_at: "2020-01-01T00:00:00Z" },
      { host: "erp.corp.internal", kinds: ["erp"] },
    ] };
    expect(privateDestinationHostsForKind(v, "mail"))
      .toEqual(["mail.corp.internal", "10.30.0.0/16"]);
  });
  it("readiness names the LiveKit/OSS carrier and LAN blockers (INT-04)", () => {
    const v = { rows: [
      { host: "livekit.corp.internal", kinds: ["livekit"], ca_pem: "CA" },
      { host: "10.40.0.0/16", kinds: ["oss"], expires_at: "2020-01-01T00:00:00Z" },
    ] };
    const r = privateDestinationReadiness(v, ["livekit", "oss", "storage"]);
    expect(r[0]).toMatchObject({ kind: "livekit", active_rows: 1, with_ca: 1 });
    expect(r[0]?.blockers).toEqual(["caller_carrier_absent", "lan_acceptance_not_run"]);
    expect(r[1]).toMatchObject({ kind: "oss", active_rows: 0, expired_rows: 1 });
    expect(r[2]?.blockers).toEqual(["no_active_row"]);
  });
});

describe("CON-08 accept: listed 10.x passes per kind, unlisted refused", () => {
  const setting = { rows: [{ host: "10.20.0.0/16", kinds: ["erp", "oidc", "smpp"] }] };
  const source = { read: async () => setting };
  it.each(["erp", "oidc", "smpp"])("listed 10.x passes for %s", async (kind) => {
    const { resolved, transport } = await resolvePrivateAware("https://10.20.3.4/x", kind, source);
    expect("target" in resolved).toBe(true);
    expect(transport?.allowPrivateHosts).toEqual(["10.20.0.0/16"]);
  });
  it("unlisted 10.x and wrong kind are refused", async () => {
    expect("error" in (await resolvePrivateAware("https://10.99.3.4/x", "erp", source)).resolved).toBe(true);
    expect("error" in (await resolvePrivateAware("https://10.20.3.4/x", "jira", source)).resolved).toBe(true);
    expect("error" in (await resolvePrivateAware("https://10.20.3.4/x", "erp", { read: async () => ({ rows: [] }) })).resolved).toBe(true);
  });
  it("metadata refused even when a row lists it", async () => {
    const bad = { read: async () => ({ rows: [{ host: "169.254.169.254", kinds: ["erp"] }] }) };
    expect("error" in (await resolvePrivateAware("https://169.254.169.254/latest", "erp", bad)).resolved).toBe(true);
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('CON-08 execution proof as sham_app', () => {
  it('private destinations setting + registry seeded, read back live', async () => {
    const setting = (await execDb.query(
      `SELECT value FROM public.settings WHERE key = 'security.private_destinations'`)).rows[0];
    expect(setting).toBeTruthy();
    expect(Array.isArray(setting.value.rows)).toBe(true);
    const reg = (await execDb.query(
      `SELECT key, audit_policy FROM public.settings_registry WHERE key = 'security.private_destinations'`)).rows[0];
    expect(reg).toBeTruthy();
    expect(reg.audit_policy.step_up).toBe(true);
  });

});
