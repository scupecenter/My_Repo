import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DashTabStrip } from "./dashboardTabStrip";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

const ok = () => true;
describe("DashTabStrip", () => {
  it("shows PMO as the whole, the parts under it, and a way back from a part", () => {
    const onSelect = vi.fn();
    render(<DashTabStrip tabs={["pmo", "cw", "te"]} tab="cw" available={ok} onSelect={onSelect} />);
    expect(screen.getByTestId("dash-tab-pmo")).toBeTruthy();
    expect(screen.getByTestId("dash-tab-connector")).toBeTruthy();
    expect(screen.getByTestId("dash-breadcrumb-pmo")).toBeTruthy();
    fireEvent.click(screen.getByTestId("dash-back-whole"));
    expect(onSelect).toHaveBeenCalledWith("pmo");
  });
  it("without PMO there is no parent link and no connector", () => {
    render(<DashTabStrip tabs={["cw"]} tab="cw" available={ok} onSelect={() => {}} />);
    expect(screen.queryByTestId("dash-tab-pmo")).toBeNull();
    expect(screen.queryByTestId("dash-breadcrumb-pmo")).toBeNull();
    expect(screen.queryByTestId("dash-back-whole")).toBeNull();
    expect(screen.getByTestId("dash-breadcrumb-current")).toBeTruthy();
  });
  it("on PMO there is no breadcrumb", () => {
    render(<DashTabStrip tabs={["pmo", "cw", "te"]} tab="pmo" available={ok} onSelect={() => {}} />);
    expect(screen.queryByTestId("dash-breadcrumb")).toBeNull();
  });
});

describe("DashTabStrip counts", () => {
  it("shows a count only for a scope that has one", () => {
    render(<DashTabStrip tabs={["pmo", "cw", "te"]} tab="pmo" available={ok} onSelect={() => {}} counts={{ pmo: 12, cw: 5 }} />);
    expect(screen.getByTestId("dash-tab-count-pmo").textContent).toContain("12");
    expect(screen.getByTestId("dash-tab-count-cw").textContent).toContain("5");
    expect(screen.queryByTestId("dash-tab-count-te")).toBeNull();
  });
});

describe("DashTabStrip progress", () => {
  it("shows the percent of each part that has one, and nothing for the others", () => {
    render(<DashTabStrip tabs={["pmo", "cw", "te"]} tab="pmo" available={ok} onSelect={() => {}} pcts={{ pmo: 41.26, cw: 55, te: null }} />);
    expect(screen.getByTestId("dash-tab-pct-pmo").textContent).toContain("41.3%");
    expect(screen.getByTestId("dash-tab-pct-cw").textContent).toContain("55.0%");
    expect(screen.queryByTestId("dash-tab-pct-te")).toBeNull();
  });
});
