import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";

/**
 * RLS/grants gate (isolated-test repair item 8): the catalogue is the authority, not a static guess.
 *  1. No SECURITY DEFINER function is EXECUTE-able by PUBLIC unless it is named, with a reason, in
 *     tools/checks/public-execute-allowlist.txt (has_function_privilege('public', ...)). The list is a
 *     ratchet: an entry that is no longer PUBLIC-executable fails too, so it cannot rot, and a new
 *     PUBLIC definer door fails until its author revokes PUBLIC or documents why it stays.
 *  2. Every public table without row-level security is classified in tools/rls-allowlist.txt, with a
 *     reason, and the list is a ratchet like the one above: an entry whose table now has RLS (or no
 *     longer exists) fails as stale, and every listed table is app-write-closed at table level — no
 *     INSERT/UPDATE/DELETE/TRUNCATE grant to PUBLIC, sham_app or pmis_app in pg_class.relacl
 *     (column-scoped grants such as the user_sessions bookkeeping columns live in pg_attribute and
 *     stay a reviewed exception, not a table grant). app_grants.sql blanket-grants every table to
 *     sham_app, so an allow-list entry without its REVOKE would leave the table directly writable.
 *  3. The register edit locks are read-only for the app roles (writes only through the definer doors).
 */
let app: NestExpressApplication;
let db: PgClient;

function readAllowlist(path: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const parts = t.split(/\s+#\s*/);
    const name = (parts[0] ?? "").trim();
    if (name) out.set(name, parts.slice(1).join(" # ").trim());
  }
  return out;
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe("PUBLIC EXECUTE gate (has_function_privilege)", () => {
  it("every SECURITY DEFINER function EXECUTE-able by PUBLIC is allow-listed with a reason, and the list has no stale entry", async () => {
    const allow = readAllowlist(join(__dirname, "../../../tools/checks/public-execute-allowlist.txt"));
    for (const [name, why] of allow) expect(why, `allowlist entry without a reason: ${name}`).not.toBe("");
    const rows = (
      await db.query(
        `SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS sig
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND p.prosecdef
            AND has_function_privilege('public', p.oid, 'EXECUTE')
          ORDER BY 1`,
      )
    ).rows.map((r) => r.sig as string);
    const unlisted = rows.filter((sig) => !allow.has(sig));
    expect(unlisted, `SECURITY DEFINER functions EXECUTE-able by PUBLIC and not in tools/checks/public-execute-allowlist.txt:\n${unlisted.join("\n")}`).toEqual([]);
    const stale = [...allow.keys()].filter((sig) => !rows.includes(sig));
    expect(stale, `stale public-execute allowlist entries (no longer PUBLIC-executable, delete the row):\n${stale.join("\n")}`).toEqual([]);
  });

  it("every public table without row-level security is classified in tools/rls-allowlist.txt", async () => {
    const allow = readAllowlist(join(__dirname, "../../../tools/rls-allowlist.txt"));
    const rows = (
      await db.query(
        `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition AND NOT c.relrowsecurity
          ORDER BY 1`,
      )
    ).rows.map((r) => r.name as string);
    // No exception list: the ten identity/assignment tables were the last unclassified
    // no-RLS tables (measured live 584/668 while the static gate said 600 + 74 + 0);
    // migration 12312_identity_rls enables and forces RLS on them (TEST2-20261218-55),
    // so every table without RLS must now be allow-listed with a reason.
    const unclassified = rows.filter((name) => !allow.has(name));
    expect(unclassified, `tables without RLS and not in tools/rls-allowlist.txt: ${unclassified.join(", ")}`).toEqual([]);
    for (const [name, why] of allow) expect(why, `rls-allowlist entry without a reason: ${name}`).not.toBe("");
    const stale = [...allow.keys()].filter((name) => !rows.includes(name));
    expect(stale, `stale rls-allowlist entries (table now has RLS or no longer exists, delete the row): ${stale.join(", ")}`).toEqual([]);
    // Enabled is not enough: a non-allow-listed table must also FORCE row security, or its
    // owner bypasses the policies (pg_class is the authority, not the static gate).
    const unforced = (
      await db.query(
        `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
            AND c.relrowsecurity AND NOT c.relforcerowsecurity
          ORDER BY 1`,
      )
    ).rows.map((r) => r.name as string).filter((name) => !allow.has(name));
    expect(unforced, `tables with RLS enabled but not forced and not in tools/rls-allowlist.txt: ${unforced.join(", ")}`).toEqual([]);
    const writable = (
      await db.query(
        `SELECT c.relname AS name, coalesce(r.rolname, 'PUBLIC') AS grantee, a.privilege_type AS priv
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
           CROSS JOIN LATERAL aclexplode(c.relacl) a
           LEFT JOIN pg_roles r ON r.oid = a.grantee
          WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])
            AND a.privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
            AND (a.grantee = 0 OR r.rolname IN ('sham_app', 'pmis_app'))
          ORDER BY 1, 2, 3`,
        [[...allow.keys()]],
      )
    ).rows.map((r) => `${r.grantee} ${r.priv} on ${r.name}` as string);
    expect(writable, `rls-allowlisted tables still writable by an app role (add the REVOKE to db/sql/app_grants.sql):\n${writable.join("\n")}`).toEqual([]);
  });

  it("the register edit locks are read-only for the app roles", async () => {
    for (const t of ["register_record_locks", "register_column_locks"]) {
      for (const role of ["sham_app", "pmis_app"]) {
        for (const priv of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
          const r = await db.query(`SELECT has_table_privilege($1, $2, $3) AS ok`, [role, `public.${t}`, priv]);
          expect(r.rows[0].ok, `${role} ${priv} on ${t}`).toBe(false);
        }
      }
    }
  });
});
