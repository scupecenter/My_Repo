import { screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { renderApp, signIn } from "@/test/utils";
import { SettingsRoutes } from "./Settings";

/** Settings > Data > Sales readiness (PMO bundle J-5, migrations 9661-9666): System Admin only. The mock has no license activated, the wizard not complete, no successful base backup yet, and the standard SLA plan. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: "/admin/settings/data/sales" });

describe("Settings > Data > Sales readiness", () => {
  it("shows the installed version, the unactivated license, the wizard steps, the backup state and the SLA plans", async () => {
    await signIn("pm");
    page();
    expect(await screen.findByTestId("page-sales-readiness")).toBeInTheDocument();
    expect(screen.getByTestId("sales-version")).toHaveTextContent("0.15.9666");
    expect(screen.getByTestId("sales-license-status")).toHaveTextContent(/Not activated|غير مفعَّل/);
    expect(screen.getByTestId("sales-setup-step-domain")).toBeInTheDocument();
    expect(screen.getByTestId("sales-setup-step-identity")).toBeInTheDocument();
    expect(screen.getByTestId("sales-backup-last")).toHaveTextContent(/No successful backup|لا نسخة ناجحة/);
    expect(screen.getByTestId("sales-sla-standard")).toBeInTheDocument();
    expect(screen.getByTestId("sales-activate")).toBeInTheDocument();
    expect(screen.getByTestId("sales-export")).toBeInTheDocument();
    expect(screen.getByTestId("sales-open-case")).toBeInTheDocument();
    expect(screen.getByTestId("sales-refresh")).toHaveAccessibleName();
    expect(await screen.findByTestId("sales-entitlements")).toBeInTheDocument();
    expect(screen.getByTestId("sales-ent-save-settings")).toBeInTheDocument();
    expect(await screen.findByTestId("sales-update-trust")).toBeInTheDocument();
    expect(screen.getByTestId("sales-update-trust-save")).toBeInTheDocument();
    expect(await screen.findByTestId("sales-protection")).toBeInTheDocument();
    expect(screen.getByTestId("sales-protection-version")).toHaveTextContent("0.15.9666");
    expect(screen.getByTestId("sales-protection-license")).toBeInTheDocument();
    expect(screen.getByTestId("sales-protection-integrity")).toBeInTheDocument();
    expect(screen.getByTestId("sales-protection-save")).toBeInTheDocument();
    expect(screen.getByTestId("sales-protection-import")).toBeInTheDocument();
    expect(screen.getByTestId("sales-protection-log")).toBeInTheDocument();
  });

  it("is listed under the Data tab for a System Admin", async () => {
    await signIn("pm");
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: "/admin/settings/data" });
    expect(await screen.findByTestId("settings-section-data-sales")).toBeInTheDocument();
  });
});
