import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// O&M carrier 8/8 (999749): Workspace Switcher [Portfolio | Delivery | O&M],
// the O&M dashboard inside the Dashboard engine, Site Hub/mobile/QR links,
// customer share via the existing share links, om.* settings visibility, and
// the full lifecycle chain through the API doors (mock layer, same gates as
// the database): IN_EXECUTION -> Readiness -> PAC (+spare) -> Hypercare/DLP
// -> Fault -> CUSTOMER_SITE (+Sub-WO) -> FAC -> Retention, plus negatives.
test("O&M workspace switcher, dashboard and full lifecycle chain", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, "pm");

  // Switcher is visible and routes between the three perspectives.
  await expect(page.getByTestId("workspace-switcher")).toBeVisible();
  await expect(page.getByTestId("workspace-portfolio")).toBeVisible();
  await expect(page.getByTestId("workspace-delivery")).toBeVisible();
  await page.getByTestId("workspace-om").click();
  await expect(page).toHaveURL(/workspace=om/);
  await expect(page.getByTestId("om-workspace")).toBeVisible();
  await expect(page.getByTestId("om-stage-IN_EXECUTION")).toBeVisible();
  await expect(page.getByTestId("om-stage-RETENTION")).toBeVisible();
  await expect(page.getByTestId("om-site-hub")).toHaveAttribute("href", /scope=om/);
  await expect(page.getByTestId("om-mobile")).toBeVisible();
  await expect(page.getByTestId("om-customer-share")).toBeVisible();
  await expect(page.getByTestId("om-setting-om.workspace")).toBeVisible();
  await expect(page.getByTestId("om-ask")).toBeVisible();

  // Full chain + negatives through the same doors the screens call.
  const result = await page.evaluate(async () => {
    const site = "00000000-0000-4000-8000-0000000000a1"; // mock site at IN_EXECUTION
    const post = async (path: string, body: unknown) => {
      const r = await fetch(`/api/v1${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: r.status, body: await r.json().catch(() => ({})) };
    };
    const steps: [string, Record<string, unknown>][] = [
      ["READINESS", {}],
      ["PAC", { spare_status: "available", spare_ref: "SP-1" }],
      ["HYPERCARE_DLP", {}],
      ["FAULT", { fault_ref: "FLT-1" }],
      ["CUSTOMER_SITE", { customer_site_ref: "CUST-1", sub_wo_ref: "SUBWO-1" }],
      ["FAC", { evidence_ref: "EV-1" }],
      ["RETENTION", { retention_percent: 5 }],
    ];
    const out: Record<string, number> = {};
    // Negative: skipping a stage is refused.
    // The one lifecycle door; there is no parallel transition endpoint.
    const door = `/dashboard/om-workspace/sites/${site}/lifecycle`;
    out.skip = (await post(door,
      { to_stage: "PAC", reason: "skip attempt", spare_status: "available" })).status;
    for (const [to, payload] of steps) {
      out[to] = (await post(door,
        { to_stage: to, reason: `step to ${to}`, ...payload })).status;
    }
    // Negative: no step exists after RETENTION.
    out.afterEnd = (await post(door,
      { to_stage: "RETENTION", reason: "again" })).status;
    // QR check-in: refused without the token, accepted with it.
    out.checkinNoQr = (await post("/dashboard/om-workspace/checkin",
      { site_id: site, source: "mobile" })).status;
    out.checkinQr = (await post("/dashboard/om-workspace/checkin",
      { site_id: site, qr_token_ref: "tok-12345", source: "mobile", latitude: 32.9, longitude: 13.18 })).status;
    // Steering escalation out and the authority answer back in.
    out.escalateOut = (await post("/dashboard/om-workspace/escalate",
      { site_id: site, direction: "out", reason: "steering decision needed", payload: {} })).status;
    out.escalateIn = (await post("/dashboard/om-workspace/escalate",
      { site_id: site, direction: "in", reason: "steering approved", payload: { decision: "approved" } })).status;
    return out;
  });
  expect(result.skip).toBe(409);
  for (const s of ["READINESS", "PAC", "HYPERCARE_DLP", "FAULT", "CUSTOMER_SITE", "FAC", "RETENTION"]) {
    expect(result[s], s).toBe(201);
  }
  expect(result.afterEnd).toBe(409);
  expect(result.checkinNoQr).toBe(422);
  expect(result.checkinQr).toBe(200);
  expect(result.escalateOut).toBe(200);
  expect(result.escalateIn).toBe(200);

  // Switcher back to Delivery and Portfolio.
  await page.getByTestId("workspace-delivery").click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.getByTestId("workspace-portfolio").click();
  await expect(page).toHaveURL(/\/portfolio/);
});

// O&M workspace (999746): switcher, O&M dashboard inside the Dashboard
// engine, customer links, Site Hub QR and settings by permission.
test('O&M workspace: switcher, dashboard panel, Site Hub QR, settings', async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, 'pm');
  await page.goto('/dashboard?workspace=om');
  await expect(page.getByTestId('workspace-switcher')).toBeVisible();
  await expect(page.getByTestId('om-workspace-panel')).toBeVisible();
  for (const stage of ['IN_EXECUTION', 'READINESS', 'PAC', 'HYPERCARE_DLP', 'FAULT', 'CUSTOMER_SITE', 'FAC', 'RETENTION']) {
    await expect(page.getByTestId(`om-stage-${stage}`)).toBeVisible();
  }
  await expect(page.getByTestId('om-ask-posture')).toContainText('can_execute=false');
  await expect(page.getByTestId('om-customer-link-portal')).toHaveAttribute('href', '/portal');
  await expect(page.getByTestId('om-settings-link')).toHaveAttribute('href', '/admin/settings/screens/om-workspace');

  await page.getByTestId('om-customer-link-site_hub').click();
  await expect(page.getByTestId('site-hub-table')).toBeVisible();
  await expect(page.locator('[data-testid^="site-qr-open-"]').first()).toBeVisible();

  await page.goto('/admin/settings/screens/om-workspace');
  await expect(page.getByTestId('om-workspace-settings')).toBeVisible();
  await expect(page.getByTestId('om-workspace-set-ask_can_execute')).toBeDisabled();
  await expect(page.getByTestId('om-workspace-set-ask_can_execute')).not.toBeChecked();
});
