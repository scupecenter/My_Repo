import { describe, expect, it } from "vitest";
import { BOARD_PACK_SECTIONS, BOARD_PACK_SETTINGS, assembleBoardPack, boardPackSections, boardPackSettings } from "../src/reports/board-pack.rules";
import { reportByKey } from "../src/reports/report-catalogue";

describe("board pack (11619)", () => {
  it("is a catalogue report, off by default, sections bilingual and reading existing reports", () => {
    expect(reportByKey("board_pack")).toMatchObject({ source: "board_pack", title_ar: "حزمة مجلس الإدارة" });
    expect(reportByKey("board_pack")!.source).not.toBe(reportByKey("pmo_metrics")!.source);
    expect(BOARD_PACK_SETTINGS.enabled).toBe(false);
    for (const s of BOARD_PACK_SECTIONS) {
      expect(s.title_en && s.title_ar).toBeTruthy();
      if (s.report_key) expect(reportByKey(s.report_key), s.key).toBeTruthy();
    }
  });
  it("assembles in order and names missing required sections", () => {
    const full = assembleBoardPack({
      readableReportKeys: ["pmo_metrics", "site_portfolio", "risk_register"],
      narratives: { executive_summary: "Summary", exceptions: "Two decisions asked" },
    });
    expect(full.complete).toBe(true);
    expect(full.sections[0]!.key).toBe("executive_summary");
    const partial = assembleBoardPack({ readableReportKeys: ["site_portfolio"], narratives: {} });
    expect(partial.complete).toBe(false);
    expect(partial.missing_required).toEqual(["executive_summary", "portfolio_health", "exceptions"]);
  });
});

describe("board pack settings", () => {
  it("defaults off, clamps sections and honours the required-section switches", () => {
    expect(boardPackSettings(null).enabled).toBe(false);
    expect(boardPackSettings({ enabled: true, max_sections: 999 }).max_sections).toBe(50);
    const cfg = boardPackSettings({ enabled: true, max_sections: 3, require_decisions_section: false, require_exceptions_section: false });
    expect(boardPackSections(cfg)).toHaveLength(3);
    const relaxed = boardPackSections(boardPackSettings({ enabled: true, require_decisions_section: false, require_exceptions_section: false }));
    expect(relaxed.find((s) => s.key === "exceptions")!.required).toBe(false);
  });
});

describe("board pack one-door merge save (item 250)", () => {
  it("saving the catalogue fields never wipes the scheduling fields, and vice versa", async () => {
    const { mergeBoardPackSettings } = await import("../src/reports/board-pack.rules");
    const scheduled = mergeBoardPackSettings(null, { enabled: true, cadence: "weekly", day_of_month: 5, hour_utc: 9, format: "html", sections: ["portfolio"], recipients: ["board@example.com"] });
    const catalogued = mergeBoardPackSettings(scheduled, { max_sections: 4, require_decisions_section: false, require_exceptions_section: true });
    expect(catalogued).toMatchObject({ enabled: true, cadence: "weekly", day_of_month: 5, hour_utc: 9, format: "html", sections: ["portfolio"], recipients: ["board@example.com"], max_sections: 4, require_decisions_section: false });
    const rescheduled = mergeBoardPackSettings(catalogued, { cadence: "monthly", recipients: [] });
    expect(rescheduled).toMatchObject({ max_sections: 4, require_decisions_section: false, cadence: "monthly", recipients: [], enabled: true });
  });
  it("defaults carry the full union of both doors, off by default", async () => {
    const { boardPackSettings } = await import("../src/reports/board-pack.rules");
    expect(boardPackSettings(null)).toMatchObject({ enabled: false, max_sections: 12, require_decisions_section: true, require_exceptions_section: true, cadence: "monthly", day_of_month: 1, hour_utc: 6, format: "markdown", recipients: [] });
  });
});
