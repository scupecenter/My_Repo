import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * DOM-32: the invitation mail opened /external-invite/<token>, a route the
 * web app did not have, and no page called the accept API. The mail link
 * path now matches a web route, every {{app_url}}/... in mail texts matches
 * a web route, and a forged accept token answers one uniform 404.
 */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await db.end(); await app.close(); });

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".ts")) out.push(p);
  }
  return out;
}

describe("DOM-32 external invite accept page", () => {
  it("the mail link path and every app_url mail path match a web route", () => {
    const apiSrc = join(__dirname, "..", "src");
    const webApp = readFileSync(join(__dirname, "..", "..", "web", "src", "App.tsx"), "utf8");
    const routes = new Set([...webApp.matchAll(/path="\/?([^"/]+)/g)].map((m) => m[1]));
    const mailPaths = new Set<string>();
    for (const file of walk(apiSrc)) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/\{\{app_url\}\}\/([a-z0-9-]+)/g)) mailPaths.add(m[1]!);
    }
    expect(mailPaths.has("external-invite")).toBe(true);
    for (const p of mailPaths) expect(routes.has(p), `{{app_url}}/${p} has no web route`).toBe(true);
    expect(webApp).toContain('path="/external-invite/:token"');
  });

  it("a forged accept token answers 404 and creates nothing", async () => {
    const admin = await plainAdmin(app, db);
    const before = (await db.query("SELECT count(*)::int AS c FROM public.users")).rows[0].c;
    const r = await admin.api.call("post", "/external-gateway/invitations/accept", {
      token: "v1.00000000-0000-4000-8000-000000000000.9999999999." + "A".repeat(43) + ".forged",
      password: "DOM-32 forged attempt password",
    });
    expect(r.status).toBe(404);
    const after = (await db.query("SELECT count(*)::int AS c FROM public.users")).rows[0].c;
    expect(after).toBe(before);
  });
});
