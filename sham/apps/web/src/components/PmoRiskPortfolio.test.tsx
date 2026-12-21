// PMO-05 (0.15.9905): component test for the portfolio risk view.

import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PmoRiskPortfolio } from "./PmoRiskPortfolio";
import type { PmoAggregation, PmoTrendItem } from "@/lib/pmoRisk";

const aggregation: PmoAggregation = {
  available: true,
  pmo_type: "controlling",
  portfolio: {
    risk_total: 3,
    open_total: 3,
    unassigned_total: 1,
    total_exposure: 29,
    by_band: { low: 1, medium: 0, high: 0, critical: 1, unrated: 1 },
  },
  sites: [
    {
      site_id: "site-a",
      site_code: "A",
      risk_total: 2,
      open_total: 2,
      total_exposure: 29,
      by_band: { low: 1, critical: 1 },
    },
    {
      site_id: "site-b",
      site_code: "B",
      risk_total: 1,
      open_total: 1,
      total_exposure: 4,
      by_band: { low: 1 },
    },
  ],
  responses: {
    open_total: 2,
    overdue_total: 1,
    by_strategy: [{ strategy: "mitigate", count: 2 }],
    by_status: [{ status: "planned", count: 2 }],
  },
  top_risks: [
    {
      entity_id: "e1",
      record_id: "rec1",
      risk_id: "r1",
      statement: "Critical risk",
      score: 25,
      band: "critical",
      status: "open",
    },
    {
      entity_id: "e2",
      record_id: null,
      risk_id: "r2",
      statement: "Unrated risk",
      score: null,
      band: null,
      status: "open",
    },
  ],
};

const trend: PmoTrendItem[] = [
  {
    week_start: "2026-11-30",
    week_end: "2026-12-06",
    exposure: null,
    risk_count: null,
    open_count: null,
    critical: null,
    high: null,
    medium: null,
    low: null,
    snapshot_date: null,
  },
  {
    week_start: "2026-12-07",
    week_end: "2026-12-11",
    exposure: 29,
    risk_count: 3,
    open_count: 3,
    critical: 1,
    high: 0,
    medium: 0,
    low: 1,
    snapshot_date: "2026-12-11",
  },
];

describe("PmoRiskPortfolio", () => {
  it("shows the totals, the bands, the sites worst first and the trend", () => {
    render(<PmoRiskPortfolio aggregation={aggregation} trend={trend} onOpenRisk={() => {}} />);
    expect(screen.getByTestId("pmo-risk-band-critical")).toHaveTextContent("1");
    expect(screen.getByTestId("pmo-risk-band-unrated")).toHaveTextContent("1");
    const rows = screen.getAllByTestId(/pmo-risk-site-/);
    expect(rows[0]).toHaveAttribute("data-testid", "pmo-risk-site-A");
    expect(rows[1]).toHaveAttribute("data-testid", "pmo-risk-site-B");
    expect(screen.getByTestId("pmo-risk-week-2026-11-30")).toBeInTheDocument();
    expect(screen.getByTestId("pmo-risk-week-2026-12-07")).toHaveTextContent("29");
    expect(screen.getByTestId("pmo-risk-responses-open")).toHaveTextContent("2");
    expect(screen.getByTestId("pmo-risk-responses-overdue")).toHaveTextContent("1");
  });

  it("opens the register record of a top risk", () => {
    const onOpenRisk = vi.fn();
    render(<PmoRiskPortfolio aggregation={aggregation} trend={trend} onOpenRisk={onOpenRisk} />);
    fireEvent.click(screen.getByTestId("pmo-risk-top-r1").querySelector("button") as HTMLButtonElement);
    expect(onOpenRisk).toHaveBeenCalledWith("rec1");
  });
});
