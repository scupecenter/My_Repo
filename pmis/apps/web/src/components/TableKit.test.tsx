import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import "@/i18n";
import { gxRow, HeaderMenu, StatusChip, textMeasure } from "./TableKit";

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

describe("HeaderMenu (DS-4 stage 3 menus)", () => {
  it("opens from its column trigger and runs the item after closing", async () => {
    const u = userEvent.setup();
    let picked = "";
    render(
      <HeaderMenu
        col="a"
        name="A"
        items={[
          { id: "hide", label: "Hide", testid: "col-menu-a-hide", onSelect: () => { picked = "hide"; } },
          { id: "lock", label: "Locked", testid: "col-menu-a-lock", disabled: true, onSelect: () => { picked = "lock"; } },
        ]}
      />,
    );
    await u.click(screen.getByTestId("col-menu-a"));
    const panel = screen.getByTestId("col-menu-panel-a");
    expect(panel).toBeInTheDocument();
    expect(panel.className).toContain("min-w-48");
    expect(screen.getByTestId("col-menu-a-lock")).toBeDisabled();
    await u.click(screen.getByTestId("col-menu-a-hide"));
    expect(picked).toBe("hide");
    expect(screen.queryByTestId("col-menu-panel-a")).toBeNull();
  });

  it("renders no trigger when the column has no items", () => {
    const { container } = render(<HeaderMenu col="b" name="B" items={[]} />);
    expect(container.firstChild).toBeNull();
    expect(screen.queryByTestId("col-menu-b")).toBeNull();
  });
});
