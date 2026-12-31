import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { humanLabel, humanValue } from "@/components/StructuredValue";

/**
 * DOM-05: the PMO control page was a raw table - snake_case headers, JSON
 * objects, English-only codes, one shared member picker, reasons defaulting
 * to "PMO control". Accept: no snake_case or JSON text on any PMO page in
 * Arabic or English (this test greps the rendered-text helpers and sources).
 */
const tEn = (k: string, o?: Record<string, unknown>) =>
  (o?.defaultValue as string | undefined) ?? k;
const read = (p: string) => readFileSync(join(__dirname, p), "utf8");

describe("DOM-05 pmo control working screen", () => {
  it("labels and values render without snake_case or JSON", () => {
    expect(humanLabel("planned_date", tEn)).not.toMatch(/_/);
    expect(humanLabel("funding_amount", tEn)).not.toMatch(/_/);
    const obj = humanValue({ planned_date: "2027-01-04", value_score: 50, nested: { gate_code: "pac" } }, tEn);
    expect(obj).not.toMatch(/[{}"]/);
    expect(obj).not.toMatch(/planned_date|value_score|gate_code/);
    expect(humanValue("on_hold", tEn)).toBe("on hold");
    expect(humanValue(true, tEn)).toBe("Yes");
    expect(humanValue([{ a_b: 1 }, { c_d: 2 }], tEn)).not.toMatch(/_/);
  });

  it("no shared picker, no default reason, dialog per action, StandardTable", () => {
    const src = read("PmoControl.tsx");
    expect(src).not.toContain("pmo-control-member-user");
    expect(src).not.toContain('|| "PMO control"');
    expect(src).toContain("FormDialog");
    expect(src).toContain("StandardTable");
    expect(src).toContain("PmoControlView");
    expect(src).not.toMatch(/\{cols\.map\(\(c\) => <th/);
  });

  it("tail pages render structured values, not JSON text", () => {
    const src = read("PmoTailPages.tsx");
    expect(src).toContain("StructuredValue");
    // Rendered JSON is gone; JSON.stringify remains only for download/search.
    expect(src).not.toMatch(/<pre[^>]*>\{JSON\.stringify/);
    expect(src).not.toContain("metric-drill-out">{JSON.stringify");
  });
});
