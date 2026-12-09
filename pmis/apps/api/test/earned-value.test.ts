import { describe, expect, it } from "vitest";
import { dayNumber, monthPoints, progressAt, scheduleShare, summarize, window, type EvTask } from "../src/finance-hub/earned-value";

const T = (state: string, start: string | null, finish: string | null, approved: string | null = null): EvTask => ({ state, start, finish, approved });
const d = (s: string) => dayNumber(s)!;

describe("earned value arithmetic (s13k)", () => {
  it("the window runs from the earliest start to the latest finish; none without both, or when the finish is not after the start", () => {
    expect(window([T("open", "2026-01-01", "2026-01-31"), T("open", "2026-01-10", "2026-03-01")])).toEqual({ s: d("2026-01-01"), f: d("2026-03-01") });
    expect(window([T("open", null, "2026-01-31")])).toBeNull();
    expect(window([T("open", "2026-02-01", "2026-02-01")])).toBeNull();
    expect(window([])).toBeNull();
  });

  it("planned value is a straight line: 0 before the start, 1 after the finish, proportional between", () => {
    const w = window([T("open", "2026-01-01", "2026-01-11")]);
    expect(scheduleShare(w, d("2025-12-01"))).toBe(0);
    expect(scheduleShare(w, d("2026-01-06"))).toBe(0.5);
    expect(scheduleShare(w, d("2026-06-01"))).toBe(1);
    expect(scheduleShare(null, d("2026-01-06"))).toBeNull();
  });

  it("progress counts approved tasks by approval date; an approved task without a date counts from today only", () => {
    const tk = [T("approved", null, null, "2026-02-10"), T("approved", null, null, null), T("open", null, null), T("open", null, null)];
    expect(progressAt(tk, d("2026-02-09"), d("2026-03-01"))).toBe(0);
    expect(progressAt(tk, d("2026-02-10"), d("2026-03-01"))).toBe(0.25);
    expect(progressAt(tk, d("2026-03-01"), d("2026-03-01"))).toBe(0.5);
    expect(progressAt([], d("2026-03-01"), d("2026-03-01"))).toBeNull();
  });

  it("CPI, SPI, EAC and VAC for a line", () => {
    // 10 tasks, 4 approved; window 2026-01-01 to 2026-01-11, today is the middle: PV = 50% of 100000, EV = 40%.
    const tk = Array.from({ length: 10 }, (_, i) => T(i < 4 ? "approved" : "open", "2026-01-01", "2026-01-11", i < 4 ? "2026-01-04" : null));
    const s = summarize(100000, 50000, tk, d("2026-01-06"));
    expect(s).toMatchObject({ progress_pct: 40, ev: 40000, pv: 50000, cpi: 0.8, spi: 0.8, eac: 125000, vac: -25000, start: "2026-01-01", finish: "2026-01-11" });
  });

  it("no cost yet gives no CPI; no dates gives no PV or SPI; no tasks gives nothing", () => {
    const tk = [T("approved", null, null, "2026-01-02"), T("open", null, null)];
    expect(summarize(1000, 0, tk, d("2026-01-06"))).toMatchObject({ progress_pct: 50, ev: 500, pv: null, cpi: null, spi: null, eac: null, vac: null });
    expect(summarize(1000, 10, [], d("2026-01-06"))).toMatchObject({ progress_pct: null, ev: null, pv: null, spi: null });
  });

  it("twelve month points end on today", () => {
    const p = monthPoints(d("2026-12-02"), 12);
    expect(p).toHaveLength(12);
    expect(p[0]).toEqual({ month: "2026-01", asOf: d("2026-01-31") });
    expect(p[10]).toEqual({ month: "2026-11", asOf: d("2026-11-30") });
    expect(p[11]).toEqual({ month: "2026-12", asOf: d("2026-12-02") });
  });
});
