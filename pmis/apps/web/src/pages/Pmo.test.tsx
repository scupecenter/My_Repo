import { screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { renderApp, signIn } from "@/test/utils";
import { Pmo } from "./Pmo";
import { PmoRegionSites } from "./PmoRegionSites";

/** PMO foundation (contract 0.15.9643): the dashboard lists every project of the portfolio, the regions link to their site rows, and the site rows link back to /pmo. */
const open = (route: string) =>
  renderApp(
    <Routes>
      <Route path="/pmo" element={<Pmo />} />
      <Route path="/pmo/regions/:regionId" element={<PmoRegionSites />} />
    </Routes>,
    { route },
  );

describe("pmo dashboard", () => {
  it("lists the portfolio projects, the rollup totals, the regions and the reconciliation", async () => {
    await signIn("pm");
    open("/pmo");
    expect(await screen.findByTestId("pmo-rollup-totals")).toHaveTextContent("3");
    expect(await screen.findByText("PRJ-1")).toBeInTheDocument();
    expect(await screen.findByText("PRJ-2")).toBeInTheDocument();
    expect(await screen.findByText("PRJ-3")).toBeInTheDocument();
    expect(await screen.findByTestId("pmo-reconciliation")).toHaveTextContent("The two paths agree within the recorded bound");
    expect(await screen.findByTestId("pmo-alerts-summary")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-region-link")).toBeInTheDocument();
  });

  it("opens a region's site rows with a return link to /pmo", async () => {
    await signIn("pm");
    open("/pmo/regions/1");
    expect(await screen.findByTestId("pmo-region-site-row")).toHaveTextContent("S-001");
    expect(screen.getByTestId("pmo-return-to-pmo")).toHaveAttribute("href", "/pmo");
  });

  it("opens the export dialog and the settings landing page", async () => {
    await signIn("pm");
    open("/pmo");
    expect(await screen.findByTestId("pmo-export-open")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-link-settings")).toHaveAttribute("href", "/admin/settings/pmo/overview");
  });
});
