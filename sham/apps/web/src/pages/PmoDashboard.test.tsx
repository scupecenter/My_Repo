import { screen, waitFor } from "@testing-library/react";
import { fireEvent } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { API_BASE } from "@/api/client";
import { server } from "@/mocks/server";
import { renderApp, signIn } from "@/test/utils";
import { PmoDashboard as Pmo } from "./PmoDashboard";
import { PmoProjectSites } from "./PmoProjectSites";
import { PmoRegionSites } from "./PmoRegionSites";

/** PMO foundation (contract 0.15.9643): the dashboard lists every project of the portfolio, the regions link to their site rows, and the site rows link back to /pmo. */
const open = (route: string) =>
  renderApp(
    <Routes>
      <Route path="/pmo" element={<Pmo />} />
      <Route path="/pmo/projects/:projectId" element={<PmoProjectSites />} />
      <Route path="/pmo/regions/:regionId" element={<PmoRegionSites />} />
    </Routes>,
    { route },
  );

describe("pmo dashboard", () => {
  it("lists the portfolio projects, the rollup totals, the regions and the reconciliation", async () => {
    await signIn("pm");
    open("/pmo");
    expect(await screen.findByTestId("pmo-rollup-totals")).toHaveTextContent("3");
    expect(await screen.findByTestId("pmo-rollup-computed")).toHaveTextContent("2026-12-11T10:00:00.000Z");
    expect(await screen.findByText("PRJ-1")).toBeInTheDocument();
    expect(await screen.findByText("PRJ-2")).toBeInTheDocument();
    expect(await screen.findByText("PRJ-3")).toBeInTheDocument();
    // Live metric values from the shared dictionary (scope all, ref_date of the rollup);
    // the three metrics whose dependency is not merged show the dependency note, no value.
    expect(await screen.findByText(/Value: 33\.33/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByTestId("pmo-metric-value")).toHaveLength(8));
    expect(await screen.findByText(/Budget used/)).toBeInTheDocument();
    expect(screen.getAllByText(/needs #3872/)).toHaveLength(2);
    expect(await screen.findByTestId("pmo-reconciliation")).toHaveTextContent("The two paths agree within the recorded bound");
    expect(await screen.findByTestId("pmo-alerts-summary")).toBeInTheDocument();
    expect(screen.getAllByTestId("pmo-region-link")).toHaveLength(3);
  });

  it("opens a project's site rows with a return link to /pmo", async () => {
    await signIn("pm");
    open("/pmo");
    const link = (await screen.findAllByTestId("pmo-project-link"))[0]!;
    expect(link).toHaveAttribute("href", "/pmo/projects/10000000-0000-4000-8000-000000000011");
    fireEvent.click(link);
    expect(await screen.findByTestId("pmo-project-site-row")).toHaveTextContent("S-001");
    expect(screen.getByTestId("pmo-return-to-pmo")).toHaveAttribute("href", "/pmo");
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

  it("selects a site on the dashboard and starts its site package from the export dialog", async () => {
    await signIn("pm");
    let posted: unknown = null;
    server.use(
      http.get(`${API_BASE}/settings/pmo-exports`, () =>
        HttpResponse.json({ default_format: "pdf", pdf_orientation: "portrait", site_row_cap: 1500, bulk_max_sites: 50, include_cover: true, notify_on_done: false, updated_at: null, updated_by: null, version: 1, can_edit: true })),
      http.post(`${API_BASE}/pmo/exports/site-package`, async ({ request }) => {
        posted = await request.json();
        return HttpResponse.json({ id: "00000000-0000-4000-8000-0000000000b1", kind: "pmo_export", export_kind: "site_package", format: "pdf", parts: ["tasks"], site_id: "a0000000-0000-4000-8000-000000000001", site_code: "S-001", status: "queued", progress: 0, row_count: null, created_at: new Date().toISOString(), finished_at: null, expires_at: null }, { status: 202 });
      }),
      http.get(`${API_BASE}/pmo/exports`, () => HttpResponse.json({ items: [], page: { limit: 50, next_cursor: null } })),
    );
    open("/pmo");
    const box = await screen.findByTestId("pmo-export-site-S-001");
    fireEvent.click(box);
    expect(screen.getByTestId("pmo-export-selected")).toHaveTextContent("1");
    fireEvent.click(screen.getByTestId("pmo-export-open"));
    expect(await screen.findByTestId("pmo-export-dialog")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-export-start")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("pmo-export-start"));
    expect(await screen.findByTestId("pmo-export-job")).toBeInTheDocument();
    expect(posted).toMatchObject({ site_id: "a0000000-0000-4000-8000-000000000001", format: "pdf" });
  });
});
