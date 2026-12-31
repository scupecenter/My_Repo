import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  caPemProblem, gmailSendCall, graphSendMailCall, imapXoauth2Command,
  MailOAuthTokenCache, mailTokenRequest, parseMailOAuthSecret, smtpAuthPlan, xoauth2Sasl,
} from "../src/mail/oauth-mail";

const ms = { provider: "microsoft" as const, tenantId: "t1", clientId: "c1", clientSecret: "s1", mailbox: "alerts@example.com" };

describe("CON-09 mail OAuth2 (XOAUTH2, Graph sendMail, Gmail API)", () => {
  it("XOAUTH2 SASL is user=..^Aauth=Bearer ..^A^A base64 for SMTP and IMAP", () => {
    const sasl = xoauth2Sasl("alerts@example.com", "tok");
    expect(Buffer.from(sasl, "base64").toString("utf8")).toBe("user=alerts@example.com\x01auth=Bearer tok\x01\x01");
    expect(imapXoauth2Command("a1", "alerts@example.com", "tok")).toBe(`a1 AUTHENTICATE XOAUTH2 ${sasl}`);
  });

  it("smtp auth plan: oauth2 requires XOAUTH2 and never falls back to password", () => {
    expect(smtpAuthPlan(["AUTH PLAIN LOGIN XOAUTH2"], "oauth2", true)).toBe("xoauth2");
    expect(() => smtpAuthPlan(["AUTH PLAIN LOGIN"], "oauth2", true)).toThrow(/XOAUTH2/);
    expect(smtpAuthPlan(["AUTH PLAIN LOGIN"], "password", true)).toBe("plain");
    expect(smtpAuthPlan(["AUTH LOGIN"], "password", true)).toBe("login");
    expect(smtpAuthPlan(["AUTH PLAIN"], "none", true)).toBe("none");
  });

  it("token requests: microsoft client-credentials and google refresh", () => {
    const r = mailTokenRequest(ms, "smtp");
    expect(r.url).toBe("https://login.microsoftonline.com/t1/oauth2/v2.0/token");
    const b = new URLSearchParams(r.body);
    expect(b.get("grant_type")).toBe("client_credentials");
    expect(b.get("scope")).toBe("https://outlook.office365.com/.default");
    const g = mailTokenRequest(
      { provider: "google", clientId: "c", clientSecret: "s", refreshToken: "rt", mailbox: "a@example.com" }, "gmail");
    expect(g.url).toBe("https://oauth2.googleapis.com/token");
    expect(new URLSearchParams(g.body).get("grant_type")).toBe("refresh_token");
  });

  it("an expired/refused token is refreshed exactly once", async () => {
    let calls = 0;
    const cache = new MailOAuthTokenCache(ms, "smtp", async () => {
      calls += 1;
      return { status: 200, json: { access_token: `tok${calls}`, expires_in: 3600 } };
    });
    expect(await cache.token()).toBe("tok1");
    expect(await cache.token()).toBe("tok1");
    expect(await cache.token(true)).toBe("tok2");
    await expect(cache.token(true)).rejects.toThrow(/already refreshed once/);
    expect(calls).toBe(2);
  });

  it("Graph sendMail and Gmail send calls carry the bearer token, no secret", () => {
    const g = graphSendMailCall("alerts@example.com", "tok", { to: "x@example.com", subject: "S", text: "T" });
    expect(g.url).toContain("/users/alerts%40example.com/sendMail");
    expect(g.headers.authorization).toBe("Bearer tok");
    expect(g.body).not.toContain("s1");
    const gm = gmailSendCall("tok", "From: a@example.com\r\n\r\nbody");
    expect(gm.url).toContain("gmail.googleapis.com");
    expect(JSON.parse(gm.body).raw).toBe(Buffer.from("From: a@example.com\r\n\r\nbody").toString("base64url"));
  });

  it("private CA from Settings: certificate only, never a key", () => {
    expect(caPemProblem("-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----")).toBeNull();
    expect(caPemProblem("-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----")).toMatch(/never a private key/);
    expect(caPemProblem("not a pem")).toMatch(/PEM certificate/);
    expect(caPemProblem("")).toBeNull();
  });

  it("sealed secret slot: plain client secret or JSON envelope", () => {
    expect(parseMailOAuthSecret("plain-secret")).toEqual({ clientSecret: "plain-secret" });
    expect(parseMailOAuthSecret(JSON.stringify({ client_secret: "cs", refresh_token: "rt" })))
      .toEqual({ clientSecret: "cs", refreshToken: "rt" });
    expect(parseMailOAuthSecret(null)).toEqual({});
  });

  it("migration: OFF seed, definer door, mirror identical; callers wired", () => {
    const sql = readFileSync(new URL(
      "../prisma/migrations/202612311811_con09_mail_oauth2/migration.sql", import.meta.url), "utf8");
    const mirror = readFileSync(new URL(
      "../../../db/sql/202612311811_con09_mail_oauth2.sql", import.meta.url), "utf8");
    expect(mirror).toBe(sql);
    expect(sql).toContain('"enabled":false');
    expect(sql).toContain("mail_oauth_config_json");
    const smtp = readFileSync(new URL("../src/mail/smtp.ts", import.meta.url), "utf8");
    expect(smtp).toContain("AUTH XOAUTH2");
    const providers = readFileSync(new URL("../src/mailbox/providers.ts", import.meta.url), "utf8");
    expect(providers).toContain("imapXoauth2Command");
    const transport = readFileSync(new URL("../src/db/transport-settings.ts", import.meta.url), "utf8");
    expect(transport).toContain("auth_method");
    expect(transport).toContain("microsoft_graph");
    expect(transport).toContain("gmail_api");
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
describe('CON-09 execution proof as sham_app', () => {
  it('mail oauth config door executes as sham_app; anon refused; no secret returned', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const cfg = await asApp(async () => (await execDb.query(
        `SELECT public.mail_oauth_config_json() AS j`)).rows[0].j);
      expect(typeof cfg.enabled).toBe('boolean');
      expect(['password', 'oauth2', 'none']).toContain(cfg.auth_method);
      expect(JSON.stringify(cfg)).not.toMatch(/secret|refresh_token/i);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(`SELECT public.mail_oauth_config_json()`), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
