import { describe, expect, it } from "vitest";
import type { WidgetRegistry } from "@/api/widgetRegistry";
import { registryLabel, resolveWidgets } from "./widgetRegistry";

const reg = (enabled: boolean): WidgetRegistry => ({
  enabled, version: 1, updated_at: null, updated_by: null,
  entries: [
    { code: "b", kind: "hub_widget", surface: "data_hub", label_en: "B", label_ar: "ب", defined_in: "t" },
    { code: "a", kind: "hub_widget", surface: "data_hub", label_en: "A", defined_in: "t" },
    { code: "x", kind: "hub_widget", surface: "finance_hub", label_en: "X", defined_in: "t" },
  ],
});
const items = [{ id: "a" }, { id: "z" }, { id: "b" }];
const id = (x: { id: string }) => x.id;

describe("widget registry engine", () => {
  it("OFF or not loaded: the list is returned unchanged (same reference)", () => {
    expect(resolveWidgets(reg(false), "data_hub", ["hub_widget"], items, id)).toBe(items);
    expect(resolveWidgets(undefined, "data_hub", ["hub_widget"], items, id)).toBe(items);
  });
  it("ON: registry order for known items, unknown kept after, nothing dropped or added", () => {
    const out = resolveWidgets(reg(true), "data_hub", ["hub_widget"], items, id);
    expect(out.map(id)).toEqual(["b", "a", "z"]);
    expect(out).toHaveLength(items.length);
  });
  it("ON: another surface's entries do not apply", () => {
    expect(resolveWidgets(reg(true), "finance_hub", ["hub_widget"], items, id).map(id)).toEqual(["a", "z", "b"]);
  });
  it("labels: fallback when OFF, language-aware when ON", () => {
    expect(registryLabel(reg(false), "data_hub", "b", "ar", "own")).toBe("own");
    expect(registryLabel(reg(true), "data_hub", "b", "ar", "own")).toBe("ب");
    expect(registryLabel(reg(true), "data_hub", "a", "ar", "own")).toBe("A");
    expect(registryLabel(reg(true), "data_hub", "nope", "en", "own")).toBe("own");
  });
});
