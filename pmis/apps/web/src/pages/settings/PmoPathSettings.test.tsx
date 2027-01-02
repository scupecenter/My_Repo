import { screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { renderApp, signIn } from "@/test/utils";
import { SettingsRoutes } from "./Settings";

/** Settings > Data > PMO path (PMO bundle J-2, migrations 9670-9677): System Admin only. The mock has two demands (one accepted, one project created), one gate decision delivered, one pending settlement, one at-risk gate due date, one registered flow (off) and all ticks off. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: "/admin/settings/data/pmo-path" });

describe("Settings > Data > PMO path", () => {
  it("shows the metrics, the settings, the dormant ticks, the flows, the governance types and the approval areas", async () => {
    await signIn("pm");
    page();
    expect(await screen.findByTestId("page-pmo-path")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-metric-demands")).toHaveTextContent("2");
    expect(screen.getByTestId("pmo-path-metric-projects")).toHaveTextContent("1");
    expect(screen.getByTestId("pmo-path-metric-gates")).toHaveTextContent("1");
    expect(screen.getByTestId("pmo-path-metric-flows")).toHaveTextContent("1 / 0");
    expect(screen.getByTestId("pmo-path-tick-risk_snapshot")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-tick-contract_expiry")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-tick-allocation_expiry")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-tick-finance_overrun")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-tick-benefit_review_due")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-tick-gate_due")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-tick-portfolio_review")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-portfolio-reviews")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-flow-pmo-demand-accepted-demo")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-type-supportive")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-type-controlling")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-type-directive")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-type-strategic")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-area-pmo_demand")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-area-pmo_stage_gate")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-area-pmo_allocation")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-area-pmo_contract")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-save")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-run-all")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-register-flow")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-path-refresh")).toHaveAccessibleName();
  });

  it("is listed under the Data tab for a System Admin", async () => {
    await signIn("pm");
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: "/admin/settings/data" });
    expect(await screen.findByTestId("settings-section-data-pmo-path")).toBeInTheDocument();
  });
});
