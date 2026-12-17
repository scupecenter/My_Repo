import { screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { renderApp, signIn } from "@/test/utils";
import { SettingsRoutes } from "./Settings";

/** Settings > Data > Baseline and measurement (PMO bundle J-3, migrations 9680-9686): System Admin only. The mock has one approved version (Q1 2026, cut-off 2026-03-01) and one draft, one open LYD period (2026Q1), one active combined scenario with a funding ref and a simulation ref, and one person rate. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: "/admin/settings/data/pmo-baseline" });

describe("Settings > Data > Baseline and measurement", () => {
  it("shows the approved version, the draft, the open period, the scenario and the counters", async () => {
    await signIn("pm");
    page();
    expect(await screen.findByTestId("page-pmo-baseline")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-version-11111111-1111-4111-8111-111111111111")).toHaveTextContent(/Baseline Q1 2026/);
    expect(screen.getByTestId("pmo-version-33333333-3333-4333-8333-333333333333")).toHaveTextContent(/Baseline Q2 2026/);
    expect(screen.getByTestId("pmo-period-44444444-4444-4444-8444-444444444444")).toHaveTextContent(/2026Q1/);
    expect(screen.getByTestId("pmo-scenario-55555555-5555-4555-8555-555555555555")).toHaveTextContent(/Q1 combined scenario/);
    expect(screen.getByTestId("pmo-create-draft")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-approve")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-match")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-create-period")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-create-scenario")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-rollup")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-refresh")).toHaveAccessibleName();
  });

  it("is listed under the Data tab for a System Admin", async () => {
    await signIn("pm");
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: "/admin/settings/data" });
    expect(await screen.findByTestId("settings-section-data-pmo-baseline")).toBeInTheDocument();
  });
});
