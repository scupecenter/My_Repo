import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { DashboardOps } from "@/api/dashboard";
import { KpiDisciplinesCard, kpiTiles, streamSites } from "./dashboardKpis";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o ? `${k} ${JSON.stringify(o)}` : k) }),
}));

const streams = [
  { code: "DESIGN_ACQ", counts: { done: 30, in_progress: 10, not_due: 5, not_started: 5, na: 100 } },
  { code: "CW", counts: { done: 60, in_progress: 20, not_due: 20 } },
  { code: "TE", counts: { done: 10, in_progress: 40, not_due: 50 } },
  { code: "CLOSURE", counts: { done: 5, in_progress: 5, not_due: 90 } },
];
const ops = {
  procurement: { available: true, open_total: 12, materials: { available: true, receive_pct: 64 } },
  grid_power_optical_fiber: {
    grid_power: { available: true, in_scope: 80, powered: 20 },
    optical_fiber: { available: false, in_scope: null, in_service: null },
  },
} as unknown as DashboardOps;

describe("discipline KPI tiles (DB-K, DB-X)", () => {
  it("counts the sites at the last stage of the stream, out of the sites it applies to (not applicable ones are left out)", () => {
    expect(streamSites(streams[0])).toEqual({ done: 30, total: 50 });
    expect(streamSites(undefined)).toBeNull();
  });
  it("builds the seven tiles from the streams and the ops section", () => {
    const t = kpiTiles(streams, ops);
    expect(t.map((x) => x.key)).toEqual(["design", "procurement", "civil", "te", "handover", "power", "fiber"]);
    expect(t[2]).toMatchObject({ done: 60, total: 100, stream: "CW" });
    expect(t[1]).toMatchObject({ extra: { open_orders: 12, receive_pct: 64 }, to: "/registers/procurement" });
    expect(t[5]).toMatchObject({ done: 20, total: 80, to: "/registers/grid_power" });
    expect(t[6].unavailable).toBe(true);
  });
  it("shows percentages, links the tiles and says not available where the reader has no right", () => {
    render(
      <MemoryRouter>
        <KpiDisciplinesCard streams={streams} ops={ops} siteLink={(s) => `/sites?stream=${s}`} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("dash-kpi-civil-value").textContent).toBe("60%");
    expect(screen.getByTestId("dash-kpi-design-value").textContent).toBe("60%");
    expect(screen.getByTestId("dash-kpi-fiber-na")).toBeTruthy();
    expect(screen.getByTestId("dash-kpi-civil").querySelector("a")?.getAttribute("href")).toBe("/sites?stream=CW");
    expect(screen.getByTestId("dash-kpi-power").querySelector("a")?.getAttribute("href")).toBe("/registers/grid_power");
  });
  it("shows a dash, not zero, when the stream is missing", () => {
    render(
      <MemoryRouter>
        <KpiDisciplinesCard streams={[]} ops={undefined} siteLink={() => "/x"} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("dash-kpi-design-na")).toBeTruthy();
  });
});
