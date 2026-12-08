import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { gxRow, HeaderRow, StatusChip, textMeasure } from "./TableKit";

describe("gxRow (shared row look)", () => {
  it("alternates zebra by position and marks hover-free picked rows", () => {
    expect(gxRow(0)["data-zebra"]).toBe("0");
    expect(gxRow(1)["data-zebra"]).toBe("1");
    expect(gxRow(2)["data-picked"]).toBeUndefined();
    expect(gxRow(2, { picked: true })["data-picked"]).toBe("");
  });

  it("adds the current-row ring and the muted look only when asked", () => {
    expect(gxRow(0).className).toBe("gx-row");
    expect(gxRow(0, { current: true }).className).toContain("ring-accent");
    expect(gxRow(0, { muted: true }).className).toContain("opacity-60");
  });
});

describe("StatusChip", () => {
  it("renders its label with the test id and state attribute", () => {
    render(
      <StatusChip
        tone="bg-doneBg text-doneInk"
        testid="chip-1"
        stateAttr="done"
      >
        Done
      </StatusChip>,
    );
    const chip = screen.getByTestId("chip-1");
    expect(chip).toHaveTextContent("Done");
    expect(chip).toHaveAttribute("data-value", "done");
    expect(chip.className).toContain("chip");
    expect(chip.className).toContain("bg-doneBg");
  });

  it("keeps the chip a plain element when there is no full text to show", () => {
    render(<StatusChip tone="x">Plain</StatusChip>);
    expect(screen.getByText("Plain").tagName).toBe("SPAN");
    expect(screen.queryByTestId("tip")).toBeNull();
  });
});

describe("textMeasure", () => {
  it("falls back to a fixed estimate in jsdom (no canvas)", () => {
    const measure = textMeasure();
    expect(measure("abc")).toBeCloseTo(22.8, 5);
    expect(measure("")).toBe(0);
  });
});

describe("HeaderRow column order (R3-13)", () => {
  const cols = [{ id: "a", px: 100, pinned: true }, { id: "b", px: 100 }, { id: "c", px: 100 }];
  const api = (drop: (a: string, b: string) => void) => ({ cols, drop, resize: () => undefined, autoSize: () => undefined }) as never;
  it("drops a column on another to reorder, never moves a pinned one, and Alt + arrow moves one place", async () => {
    const { renderApp } = await import("@/test/utils");
    const { dragTo } = await import("@/test/dnd");
    const { fireEvent } = await import("@testing-library/react");
    const drop = vi.fn();
    renderApp(<HeaderRow api={api(drop)} label={(id) => id} colTestId={(id) => `h-${id}`} />);
    await dragTo(screen.getByTestId("h-c"), screen.getByTestId("h-b"));
    expect(drop).toHaveBeenCalledWith("c", "b");
    drop.mockClear();
    await dragTo(screen.getByTestId("h-a"), screen.getByTestId("h-b"));
    await dragTo(screen.getByTestId("h-b"), screen.getByTestId("h-a"));
    expect(drop).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByTestId("h-b"), { key: "ArrowRight", altKey: true });
    expect(drop).toHaveBeenCalledWith("b", "c");
  });
});
