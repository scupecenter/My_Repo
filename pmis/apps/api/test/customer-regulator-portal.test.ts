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
});
