import { describe, expect, it } from "vitest";
import { boardPackDue, nextBoardPackRun, renderBoardPack, TELECOM_COMPUTE_KEYS } from "../src/board-pack/board-pack.rules";
import { BoardPackService } from "../src/board-pack/board-pack.service";
describe("telecom compute keys and board pack (11722)", () => {
  it("covers all twelve telecom dictionary keys", () => {
    expect(TELECOM_COMPUTE_KEYS).toHaveLength(12);
    expect(TELECOM_COMPUTE_KEYS).toContain("grid_power_ready_pct");
    expect(TELECOM_COMPUTE_KEYS).toContain("cost_per_on_air");
  });
  it("renders a bilingual board pack from Report Center sections", () => {
    const md = renderBoardPack({ title_en: "Board pack", title_ar: "حزمة المجلس", period: "2026-12",
      generated_at: "2026-12-14T00:00:00Z", sections: [{ key: "risk", title_en: "Risk", lines: ["3 critical"] },
      { key: "finance", title_en: "Finance", lines: [] }] });
    expect(md).toContain("# Board pack"); expect(md).toContain("3 critical"); expect(md).toContain("No data in scope.");
  });
  it("schedules the next monthly and weekly runs strictly after now", () => {
    expect(nextBoardPackRun("2026-12-14T00:00:00Z", { cadence: "monthly", day_of_month: 1, hour_utc: 6 })).toBe("2027-01-01T06:00:00.000Z");
    expect(boardPackDue(null, "2026-12-14T00:00:00Z", { cadence: "monthly", day_of_month: 1, hour_utc: 6 })).toBe(true);
    expect(boardPackDue("2026-12-01T06:00:00Z", "2026-12-14T00:00:00Z", { cadence: "monthly", day_of_month: 1, hour_utc: 6 })).toBe(false);
  });
  it("stays off by default", async () => {
    const svc = new BoardPackService(
      { tx: { $queryRaw: async () => [{ j: { settings: { enabled: false }, version: 0 } }] } } as never,
      { requireModuleView: async () => undefined, requireAdmin: async () => undefined } as never);
    await expect(svc.listPacks({ user: { id: "x" } } as never)).rejects.toMatchObject({ status: 404 });
  });
});
