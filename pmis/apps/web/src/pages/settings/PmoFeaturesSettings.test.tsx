import { screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { renderApp, signIn } from "@/test/utils";
import { SettingsRoutes } from "./Settings";

/** Settings > Data > PMO features (PMO bundle J-4, migrations 9690-9699): System Admin only. The mock has version 0, every behaviour gate off, and no programmes. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: "/admin/settings/data/features" });

describe("Settings > Data > PMO features", () => {
  it("shows the version, the toggles, the dependency record and the programme list", async () => {
    await signIn("pm");
    page();
    expect(await screen.findByTestId("page-pmo-features")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-features-version")).toHaveTextContent("0");
    expect(screen.getByTestId("pmo-features-toggle-monte_carlo-enabled")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-features-toggle-change_control-enforcement_enabled")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-features-toggle-lessons-auto_suggest_enabled")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-features-toggle-stakeholders-enabled")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-features-num-monte_carlo-iterations")).toHaveValue(2000);
    expect(screen.getByTestId("pmo-features-refs")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-features-ref-j1_projects")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-features-no_programmes")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-features-save")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-features-create")).toBeInTheDocument();
  });

  it("is listed under the Data tab for a System Admin", async () => {
    await signIn("pm");
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: "/admin/settings/data" });
    expect(await screen.findByTestId("settings-section-data-features")).toBeInTheDocument();
  });
});
