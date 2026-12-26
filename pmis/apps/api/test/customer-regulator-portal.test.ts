import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");
const mig = read("../prisma/migrations/999989_customer_regulator_portal/migration.sql");
describe("item 24 customer/regulator portal over share/QR", () => {
  it("no parallel portal table: audience on dashboard_share_links, mirror identical", () => {
    expect(read("../../../db/sql/999989_customer_regulator_portal.sql")).toBe(mig);
    expect(mig).not.toMatch(/CREATE TABLE/);
    expect(mig).toContain("audience IN ('internal', 'customer', 'regulator')");
  });
  it("OFF by default, prices/contacts hidden, passcode + project + party mandatory", () => {
    expect(mig).toContain("'share_links.customer_portal_enabled', 'false'::jsonb");
    expect(mig).toContain("'share_links.regulator_portal_enabled', 'false'::jsonb");
    expect(mig).toContain("allow_prices = false AND allow_contacts = false AND passcode_hash IS NOT NULL");
    const svc = read("../src/dashboard/dashboard-shares.service.ts");
    expect(svc).toContain("portal is switched off");
    expect(svc).toContain("const allowPrices = !isPortal");
  });
  it("external party is a real FK and must be active at create and at open", () => {
    expect(mig).toContain("dashboard_share_links_external_party_fk");
    expect(mig).toContain("REFERENCES public.external_parties(id) ON DELETE RESTRICT");
    expect(mig).toContain("external_party_inactive");
  });
  it("portal switches persist through the settings door and stop existing links when off", () => {
    expect(mig).toContain("admin_save_share_links");
    expect(mig).toContain("'customer_portal_enabled', coalesce((p_body ->> 'customer_portal_enabled')::boolean");
    expect(mig).toContain("'regulator_portal_enabled', coalesce((p_body ->> 'regulator_portal_enabled')::boolean");
    expect(mig).toContain("portal_disabled");
  });
  it("portal snapshot is bound to one project/party, never a portfolio snapshot", () => {
    expect(mig).toContain("dashboard_share_portal_snapshot");
    expect(mig).toContain("'read_only', true");
    const svc = read("../src/dashboard/dashboard-shares.service.ts");
    expect(svc).toContain("dashboard_share_portal_snapshot");
    expect(svc).toContain("isPortal || b.sensitive");
  });
  it("create door: 20 columns/20 values, explicit passcode + bound project snapshot, enforced audit/return", () => {
    expect(mig).toContain("audience, external_party_id, portal_scope)");
    expect(mig).toContain("allow_c, allow_p, aud, party, scope)");
    expect(mig).toContain("A customer/regulator portal link requires a passcode.");
    expect(mig).toContain("portal_snapshot_mismatch");
    expect(mig).toContain("IF aud <> 'internal' THEN allow_c := false; allow_p := false; sens := true;");
    expect(mig).toContain("'portal_scope', scope");
  });
  it("grants: PUBLIC revoked, snapshot to pmis_app/pmis_definer, guard trigger to definer only", () => {
    expect(mig).toContain("REVOKE ALL ON FUNCTION public.%s FROM PUBLIC");
    expect(mig).toContain("GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer");
    expect(mig).toContain("GRANT EXECUTE ON FUNCTION public.dashboard_share_portal_snapshot(uuid, uuid, text) TO pmis_app");
    expect(mig).toContain("REVOKE ALL ON FUNCTION public.dashboard_share_portal_guard() FROM pmis_app");
  });
  it("isolation: guard canonicalizes scope and rejects a swapped snapshot; public door refuses passcode-less/mismatched portal rows", () => {
    expect(mig).toContain("NEW.portal_scope := jsonb_build_object('audience', NEW.audience");
    expect(mig).toContain("portal snapshot is not bound to its project and external party");
    expect(mig).toContain("portal_passcode_missing");
    expect(mig).toContain("portal_snapshot_mismatch");
    expect(mig).toContain("UPDATE OF audience, is_public, allow_prices, allow_contacts, external_party_id, project_id,");
  });
  it("resolve + public check return portal_scope with allow_* forced false for portal audiences", () => {
    expect(mig).toContain("CREATE OR REPLACE FUNCTION public.dashboard_share_resolve(p_token text)");
    expect((mig.match(/'portal_scope', CASE WHEN r\.audience = 'internal'/g) ?? []).length).toBe(3);
    expect((mig.match(/CASE WHEN r\.audience = 'internal' THEN r\.allow_/g) ?? []).length).toBe(4);
    const svc = read("../src/dashboard/dashboard-shares.service.ts");
    expect(svc).toContain("const allowContacts = !isPortal && opened.allow_contacts === true");
    expect(svc).toContain("const allowPrices = !isPortal && opened.allow_prices === true");
  });
  it("OpenAPI: resolve carries audience/external_party_id/portal_scope; portal_scope is closed", () => {
    const api = read("../../../contracts/openapi.yaml");
    const resolve = api.slice(api.indexOf("    DashboardShareResolve:"), api.indexOf("    ShareLinkSettings:"));
    expect(resolve).toContain("audience:");
    expect(resolve).toContain("external_party_id:");
    expect(resolve).toContain("portal_scope: { $ref: '#/components/schemas/DashboardSharePortalScope' }");
    const scope = api.slice(api.indexOf("    DashboardSharePortalScope:"), api.indexOf("    DashboardShareLink:"));
    expect(scope).toContain("additionalProperties: false");
  });
});
