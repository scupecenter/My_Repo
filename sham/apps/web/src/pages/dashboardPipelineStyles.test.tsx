import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { PipelineNode } from "@/api/types";
import { flowPulses, PIPE_STYLES, PipelineFlow, PipelineList, effectivePipeStyle } from "./dashboardPipelineStyles";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { language: "en" } }) }));

const nodes = [
  { code: "MS1", kind: "milestone", name_en: "Site acquired", name_ar: null, state: "done", progress: 1 },
  { code: "MS2", kind: "milestone", name_en: "Civil done", name_ar: null, state: "current", progress: 0.4 },
  { code: "G1", kind: "gate", name_en: "A gate", name_ar: null, state: "planned", progress: 0 },
] as unknown as PipelineNode[];

describe("pipeline styles (DB-M)", () => {
  it("offers Rings, Track, Flow, List and Funnel, and no Grid", () => {
    expect([...PIPE_STYLES]).toEqual(["A", "B", "flow", "list", "funnel"]);
  });
  it("starts on Rings on a system screen (or the setting), List on a phone, and a preview wins", () => {
    expect(effectivePipeStyle(null, "A", false)).toBe("A");
    expect(effectivePipeStyle(null, "B", false)).toBe("B");
    expect(effectivePipeStyle(null, "A", true)).toBe("list");
    expect(effectivePipeStyle("funnel", "A", true)).toBe("funnel");
  });
  it("List and Flow show the milestones only, with their percent, and select on click", () => {
    const onSelect = vi.fn();
    const { unmount } = render(<PipelineList nodes={nodes} onSelect={onSelect} />);
    expect(screen.getByTestId("pipe-node-MS2").textContent).toContain("40%");
    expect(screen.queryByTestId("pipe-node-G1")).toBeNull();
    fireEvent.click(screen.getByTestId("pipe-node-MS1"));
    expect(onSelect).toHaveBeenCalledWith("MS1");
    unmount();
    render(<PipelineFlow nodes={nodes} onSelect={onSelect} />);
    expect(screen.getByTestId("pipe-node-MS1").textContent).toContain("100%");
    fireEvent.click(screen.getByTestId("pipe-node-MS2"));
    expect(onSelect).toHaveBeenCalledWith("MS2");
  });
});

describe("Flow late threshold", () => {
  it("pulses strictly above 20%, never for unknown or invalid figures", () => {
    expect(flowPulses(0.2)).toBe(false);
    expect(flowPulses(0.20001)).toBe(true);
    expect(flowPulses(null)).toBe(false);
    expect(flowPulses(NaN)).toBe(false);
    expect(flowPulses(undefined)).toBe(false);
  });
  it("uses stage tokens, a connector, and explicit pulse metadata", () => {
    render(<PipelineFlow nodes={nodes} lateShare={(n) => n.code === 'MS2' ? 0.21 : 0.2} />);
    expect(screen.getByTestId('pipe-node-MS1').getAttribute('data-pulse')).toBe('false');
    expect(screen.getByTestId('pipe-node-MS2').getAttribute('data-pulse')).toBe('true');
    expect(screen.getByTestId('pipe-node-MS1').closest('li')?.getAttribute('style')).toContain('--ms-1');
    expect(document.querySelectorAll('.pipeline-flow-link')).toHaveLength(1);
  });
});
