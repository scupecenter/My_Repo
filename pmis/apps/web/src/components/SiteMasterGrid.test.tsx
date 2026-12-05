import { setExtra } from "@/lib/uiExtras";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderApp } from "@/test/utils";
import type { SiteMasterMenuItem } from "@/api/siteMaster";
import { SiteMasterGrid } from "./SiteMasterGrid";

// A synthetic CW menu: identity, a phase gate, two groups in the PRE-CW band, and the status columns.
const cw: SiteMasterMenuItem = {
  key: "cw",
  name_en: "CW",
  name_ar: "الأعمال المدنية",
  frozen_ords: [1, 2, 3, 4],
  columns: [
    {
      ord: 1,
      letter: "A",
      group_top: "#",
      group_mid: null,
      header: "#",
      sections: ["design_acq"],
      is_phase_gate: false,
    },
    {
      ord: 2,
      letter: "B",
      group_top: "RF & DESIGN",
      group_mid: "Identification",
      header: "Site ID",
      sections: ["design_acq"],
      is_phase_gate: false,
    },
    {
      ord: 3,
      letter: "C",
      group_top: "RF & DESIGN",
      group_mid: "Identification",
      header: "Site Owner ID",
      sections: ["design_acq"],
      is_phase_gate: false,
    },
    {
      ord: 4,
      letter: "D",
      group_top: "RF & DESIGN",
      group_mid: "Identification",
      header: "Site Name",
      sections: ["design_acq"],
      is_phase_gate: false,
    },
    {
      ord: 23,
      letter: "W",
      group_top: "Phase Gate",
      group_mid: "Pre-CW Readiness",
      header: "Pre-CW Readiness",
      sections: ["cw"],
      is_phase_gate: true,
    },
    {
      ord: 33,
      letter: "AG",
      group_top: "PRE-CW",
      group_mid: "CW Procurement",
      header: "CW Delivery Model",
      sections: ["cw"],
      is_phase_gate: false,
    },
    {
      ord: 34,
      letter: "AH",
      group_top: "PRE-CW",
      group_mid: "CW Procurement",
      header: "PR Status",
      sections: ["cw"],
      is_phase_gate: false,
    },
    {
      ord: 180,
      letter: "FX",
      group_top: "Progress",
      group_mid: null,
      header: "Current Milestone",
      sections: ["status"],
      is_phase_gate: false,
    },
  ],
  bands: [
    { name: "#", is_phase_gate: false, groups: [{ name: null, ords: [1] }] },
    {
      name: "RF & DESIGN",
      is_phase_gate: false,
      groups: [{ name: "Identification", ords: [2, 3, 4] }],
    },
    {
      name: "Phase Gate",
      is_phase_gate: true,
      groups: [{ name: "Pre-CW Readiness", ords: [23] }],
    },
    {
      name: "PRE-CW",
      is_phase_gate: false,
      groups: [{ name: "CW Procurement", ords: [33, 34] }],
    },
    {
      name: "Progress",
      is_phase_gate: false,
      groups: [{ name: null, ords: [180] }],
    },
  ],
};

const rows = [
  { id: "a", site_code: "S-001", name: "Synthetic site one" },
  { id: "b", site_code: "S-002", name: "Synthetic site two" },
];

describe("Site Master grid", () => {
  it("draws the three header rows with the phase gate band highlighted", () => {
    renderApp(<SiteMasterGrid menu={cw} rows={rows} />);
    expect(screen.getByTestId("site-master-grid-band-row")).toBeTruthy();
    expect(screen.getByTestId("site-master-grid-group-row")).toBeTruthy();
    expect(screen.getByTestId("site-master-grid-field-row")).toBeTruthy();
    expect(
      screen.getByTestId("site-master-grid-band-2").getAttribute("data-gate"),
    ).toBe("true");
    expect(
      screen.getByTestId("site-master-grid-band-3").getAttribute("data-gate"),
    ).toBe("false");
    expect(screen.getByTestId("site-master-grid-field-AG").textContent).toContain(
      "CW Delivery Model",
    );
  });

  it("shows one row per site and a totals row with the count of visible rows", () => {
    renderApp(<SiteMasterGrid menu={cw} rows={rows} />);
    expect(screen.getByTestId("site-master-grid-row-S-001")).toBeTruthy();
    expect(screen.getByTestId("site-master-grid-row-S-002")).toBeTruthy();
    expect(screen.getByTestId("site-master-grid-totals").textContent).toContain(
      "2 of 2 sites",
    );
  });

  it("collapses a phase band to one column and expands it again", () => {
    renderApp(<SiteMasterGrid menu={cw} rows={rows} />);
    const band = screen.getByTestId("site-master-grid-band-3");
    const button = band.querySelector("button")!;
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("site-master-grid-field-AG")).toBeTruthy();
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("site-master-grid-field-AG")).toBeNull();
    expect(screen.queryByTestId("site-master-grid-field-AH")).toBeNull();
    fireEvent.click(button);
    expect(screen.getByTestId("site-master-grid-field-AG")).toBeTruthy();
  });

  it("freezes and unfreezes a column", () => {
    renderApp(<SiteMasterGrid menu={cw} rows={rows} />);
    const field = screen.getByTestId("site-master-grid-field-AG");
    expect(field.style.position).toBe("");
    fireEvent.click(screen.getByTestId("site-master-grid-freeze-AG"));
    expect(screen.getByTestId("site-master-grid-field-AG").style.position).toBe(
      "sticky",
    );
    expect(
      screen.getByTestId("site-master-grid-freeze-AG").getAttribute("aria-pressed"),
    ).toBe("true");
    fireEvent.click(screen.getByTestId("site-master-grid-freeze-AG"));
    expect(screen.getByTestId("site-master-grid-field-AG").style.position).toBe("");
  });

  it("keeps the identity columns frozen by default", () => {
    renderApp(<SiteMasterGrid menu={cw} rows={rows} />);
    expect(screen.getByTestId("site-master-grid-field-B").style.position).toBe(
      "sticky",
    );
    expect(screen.getByTestId("site-master-grid-field-D").style.position).toBe(
      "sticky",
    );
    expect(screen.getByTestId("site-master-grid-row-S-001").textContent).toContain(
      "Synthetic site one",
    );
  });

  it("draws the Master values, the status pill and the filtered count of the footer", () => {
    const valued = [
      { id: "c", site_code: "S-003", row_no: 7, values: { "1": "7", "2": "S-003", "4": "Synthetic site three", "5": "Zawia", "182": "on_hold" } },
    ];
    const withStatus: SiteMasterMenuItem = {
      ...cw,
      columns: [
        ...cw.columns,
        { ord: 182, letter: "FZ", group_top: "Progress", group_mid: null, header: "Overall Status", sections: ["status"], is_phase_gate: false },
      ],
      bands: [...cw.bands, { name: "Progress", is_phase_gate: false, groups: [{ name: null, ords: [182] }] }],
    };
    renderApp(<SiteMasterGrid menu={withStatus} rows={valued} total={9} filtered={1} />);
    expect(screen.getByTestId("site-master-grid-status").textContent).toBe("on hold");
    expect(screen.getByTestId("site-master-grid-totals").textContent).toContain("1 of 9 sites");
  });

  it("edits a task-backed cell on double-click and saves on Enter; a read-only cell does not open", () => {
    const onEditCell = vi.fn();
    const rows = [
      {
        id: "c",
        site_code: "S-003",
        values: { "3": "2026-03-10", "4": "Synthetic site three" },
        cells: {
          "3": { task_id: "t-1", version: 2, editable: true, field: "actual_date" as const },
          "4": { task_id: "t-1", version: 2, editable: false },
        },
      },
    ];
    renderApp(<SiteMasterGrid menu={cw} rows={rows} onEditCell={onEditCell} />);
    fireEvent.doubleClick(screen.getByTestId("site-master-grid-cell-S-003-3"));
    const input = screen.getByTestId("site-master-grid-input-S-003-3") as HTMLInputElement;
    expect(input.placeholder).toBe("YYYY-MM-DD"); // the shared date field (typed ISO), not the browser date control
    fireEvent.change(input, { target: { value: "2026-04-01" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onEditCell).toHaveBeenCalledWith(
      expect.objectContaining({ ord: 3, value: "2026-04-01", target: expect.objectContaining({ task_id: "t-1", version: 2 }) }),
    );
    fireEvent.doubleClick(screen.getByTestId("site-master-grid-cell-S-003-4"));
    expect(screen.queryByTestId("site-master-grid-input-S-003-4")).toBeNull();
  });

  it("sorts and filters from the header menu, and hides a column until it is shown again", () => {
    const rows = [
      { id: "a", site_code: "S-A", values: { "3": "2026-03-10", "4": "Synthetic A" } },
      { id: "b", site_code: "S-B", values: { "3": "2026-01-02", "4": "Synthetic B" } },
      { id: "c", site_code: "S-C", values: { "3": null, "4": "Synthetic C" } },
    ];
    renderApp(<SiteMasterGrid menu={cw} rows={rows} />);
    const order = () =>
      Array.from(document.querySelectorAll("tbody tr")).map((tr) => tr.getAttribute("data-testid"));
    fireEvent.click(screen.getByTestId("site-master-grid-menu-C"));
    fireEvent.click(screen.getByTestId("site-master-grid-sort-asc-C"));
    expect(order()).toEqual(["site-master-grid-row-S-B", "site-master-grid-row-S-A", "site-master-grid-row-S-C"]);
    fireEvent.click(screen.getByTestId("site-master-grid-menu-C"));
    // the checklist is sorted: blank, 2026-01-02, 2026-03-10; untick 2026-01-02 (index 1)
    fireEvent.click(screen.getAllByTestId("site-master-grid-filter-value-C")[1]!);
    expect(order()).toEqual(["site-master-grid-row-S-A", "site-master-grid-row-S-C"]);
    fireEvent.click(screen.getByTestId("site-master-grid-hide-C"));
    expect(screen.queryByTestId("site-master-grid-field-C")).toBeNull();
    fireEvent.click(screen.getByTestId("site-master-grid-show-hidden"));
    expect(screen.getByTestId("site-master-grid-field-C")).toBeInTheDocument();
  });

  it("with the switch table_options off, the column menu has no then-sort and rows are not pinnable", () => {
    const rows = [{ id: "a", site_code: "S-A", values: { "3": "2026-03-10", "4": "Synthetic A" } }];
    setExtra("table_options", false);
    try {
      renderApp(<SiteMasterGrid menu={cw} rows={rows} />);
      fireEvent.click(screen.getByTestId("site-master-grid-menu-C"));
      expect(screen.getByTestId("site-master-grid-sort-asc-C")).toBeInTheDocument();
      expect(screen.queryByTestId("site-master-grid-then-asc-C")).toBeNull();
      expect(screen.queryByTestId("site-master-grid-then-desc-C")).toBeNull();
      expect(screen.getByTestId("site-master-grid-row-S-A")).not.toHaveAttribute("data-pinnable");
    } finally {
      setExtra("table_options", true);
    }
  });

  it("selects a rectangle of cells and sums its numbers in the footer", () => {
    const rows = [
      { id: "a", site_code: "S-A", values: { "3": "1,200", "4": "Synthetic A" } },
      { id: "b", site_code: "S-B", values: { "3": "300", "4": "Synthetic B" } },
    ];
    renderApp(<SiteMasterGrid menu={cw} rows={rows} />);
    const cell = (site: string, ord: number) =>
      document.querySelector(`tbody tr[data-testid="site-master-grid-row-${site}"] td[data-ord="${ord}"]`)!;
    fireEvent.mouseDown(cell("S-A", 3), { button: 0 });
    fireEvent.mouseDown(cell("S-B", 3), { button: 0, shiftKey: true });
    expect(cell("S-B", 3).getAttribute("data-selected")).toBe("true");
    expect(screen.getByTestId("site-master-grid-selection").textContent).toContain("2 cells selected, 2 numeric");
    expect(screen.getByTestId("site-master-grid-selection").textContent).toContain("1,500");
  });

  describe("range copy, paste and fill down (N-054)", () => {
    const rrows = [
      { id: "a", site_code: "S-A", values: { "3": "10", "4": "Name A" }, cells: { "3": { task_id: "t1", version: 1, editable: true, field: "actual_date" as const }, "4": { task_id: "t1", version: 1, editable: false } } },
      { id: "b", site_code: "S-B", values: { "3": "20", "4": "Name B" }, cells: { "3": { task_id: "t2", version: 1, editable: true, field: "actual_date" as const }, "4": { task_id: "t2", version: 1, editable: false } } },
      { id: "c", site_code: "S-C", values: { "3": "30", "4": "Name C" }, cells: { "3": { task_id: "t3", version: 1, editable: true, field: "actual_date" as const }, "4": { task_id: "t3", version: 1, editable: false } } },
    ];
    const cell = (site: string, ord: number) => document.querySelector(`tbody tr[data-testid="site-master-grid-row-${site}"] td[data-ord="${ord}"]`)!;
    const clip = (text: string) => ({ clipboardData: { getData: () => text, setData: vi.fn() } });

    it("copies the selected range as tab and line separated text", () => {
      renderApp(<SiteMasterGrid menu={cw} rows={rrows} rangeEdit />);
      fireEvent.mouseDown(cell("S-A", 3), { button: 0 });
      fireEvent.mouseDown(cell("S-B", 4), { button: 0, shiftKey: true });
      const data = clip("");
      fireEvent.copy(screen.getByTestId("site-master-grid-scroll"), data);
      expect(data.clipboardData.setData).toHaveBeenCalledWith("text/plain", "10\tName A\n20\tName B");
    });

    it("pastes a block from the top left cell, saves each editable cell and skips the read-only ones", () => {
      const onEditCell = vi.fn();
      renderApp(<SiteMasterGrid menu={cw} rows={rrows} rangeEdit onEditCell={onEditCell} />);
      fireEvent.mouseDown(cell("S-A", 3), { button: 0 });
      fireEvent.paste(screen.getByTestId("site-master-grid-scroll"), clip("1\tx\r\n2\ty\r\n"));
      expect(onEditCell).toHaveBeenCalledTimes(2);
      expect(onEditCell).toHaveBeenCalledWith(expect.objectContaining({ ord: 3, value: "1", target: expect.objectContaining({ task_id: "t1" }) }));
      expect(onEditCell).toHaveBeenCalledWith(expect.objectContaining({ ord: 3, value: "2", target: expect.objectContaining({ task_id: "t2" }) }));
      expect(screen.getByTestId("site-master-grid-range-note").textContent).toContain("2 cells saved, 2 skipped");
    });

    it("fills one pasted value into the whole range, and fills down with the button and Ctrl+D", () => {
      const onEditCell = vi.fn();
      renderApp(<SiteMasterGrid menu={cw} rows={rrows} rangeEdit onEditCell={onEditCell} />);
      fireEvent.mouseDown(cell("S-A", 3), { button: 0 });
      fireEvent.mouseDown(cell("S-C", 3), { button: 0, shiftKey: true });
      fireEvent.paste(screen.getByTestId("site-master-grid-scroll"), clip("7"));
      expect(onEditCell).toHaveBeenCalledTimes(3);
      onEditCell.mockClear();
      fireEvent.click(screen.getByTestId("site-master-grid-fill-down"));
      expect(onEditCell.mock.calls.map((c) => [c[0].row.site_code, c[0].value])).toEqual([["S-B", "10"], ["S-C", "10"]]);
      onEditCell.mockClear();
      fireEvent.keyDown(screen.getByTestId("site-master-grid-scroll"), { key: "d", ctrlKey: true });
      expect(onEditCell).toHaveBeenCalledTimes(2);
    });

    it("does nothing when the option is off", () => {
      const onEditCell = vi.fn();
      renderApp(<SiteMasterGrid menu={cw} rows={rrows} rangeEdit={false} onEditCell={onEditCell} />);
      fireEvent.mouseDown(cell("S-A", 3), { button: 0 });
      fireEvent.paste(screen.getByTestId("site-master-grid-scroll"), clip("9"));
      expect(onEditCell).not.toHaveBeenCalled();
      expect(screen.queryByTestId("site-master-grid-fill-down")).toBeNull();
    });
  });

  it("resizes a column by dragging its edge and fits it to the text on double-click", () => {
    renderApp(<SiteMasterGrid menu={cw} rows={[{ id: "a", site_code: "S-A", values: { "3": "x" } }]} />);
    const handle = screen.getByTestId("site-master-grid-resize-C");
    fireEvent.pointerDown(handle, { clientX: 100 });
    fireEvent.pointerMove(window, { clientX: 160 });
    fireEvent.pointerUp(window);
    expect(screen.getByTestId("site-master-grid-field-C").style.width).toBe("180px");
    fireEvent.doubleClick(handle);
    expect(screen.getByTestId("site-master-grid-field-C").style.width).toBe(
      `${Math.max(40, "Site Owner ID".length * 7 + 24)}px`,
    );
  });

  describe("keyboard and paste (R2-14)", () => {
    const kbRows = [
      { id: "c", site_code: "S-003", values: { "3": "2026-03-10", "4": "Name three" }, cells: { "3": { task_id: "t-1", version: 1, editable: true, field: "actual_date" as const }, "4": { task_id: "t-1", version: 1, editable: false } } },
      { id: "d", site_code: "S-004", values: { "3": "2026-03-11", "4": "Name four" }, cells: { "3": { task_id: "t-2", version: 1, editable: true, field: "actual_date" as const }, "4": { task_id: "t-2", version: 1, editable: false } } },
    ];
    const clip = (text: string) => ({ clipboardData: { getData: () => text, setData: vi.fn() } });
    const pick = (code: string, ord: number) => fireEvent.mouseDown(screen.getByTestId(`site-master-grid-cell-${code}-${ord}`));

    it("pastes a block from the selected cell through the cell save, skipping read-only cells", () => {
      const onEditCell = vi.fn();
      renderApp(<SiteMasterGrid menu={cw} rows={kbRows} onEditCell={onEditCell} />);
      pick("S-003", 3);
      fireEvent.paste(screen.getByTestId("site-master-grid-scroll"), clip("2026-05-01\tnew name\n2026-05-02\tnew name 2\n"));
      expect(onEditCell).toHaveBeenCalledTimes(2);
      expect(onEditCell).toHaveBeenCalledWith(expect.objectContaining({ ord: 3, value: "2026-05-01", target: expect.objectContaining({ task_id: "t-1" }) }));
      expect(onEditCell).toHaveBeenCalledWith(expect.objectContaining({ ord: 3, value: "2026-05-02", target: expect.objectContaining({ task_id: "t-2" }) }));
      expect(screen.getByTestId("site-master-grid-notice").textContent).toBe("Pasted 2 cells, 2 read-only skipped");
    });

    it("fills one pasted value over the selection, fills down with Ctrl+D, copies the selection, and moves with the arrows", () => {
      const onEditCell = vi.fn();
      renderApp(<SiteMasterGrid menu={cw} rows={kbRows} onEditCell={onEditCell} />);
      const box = screen.getByTestId("site-master-grid-scroll");
      pick("S-003", 3);
      fireEvent.mouseDown(screen.getByTestId("site-master-grid-cell-S-004-3"), { shiftKey: true });
      fireEvent.paste(box, clip("2026-06-01"));
      expect(onEditCell).toHaveBeenCalledTimes(2);
      onEditCell.mockClear();
      fireEvent.keyDown(box, { key: "d", ctrlKey: true });
      expect(onEditCell).toHaveBeenCalledTimes(1);
      expect(onEditCell).toHaveBeenCalledWith(expect.objectContaining({ value: "2026-03-10", target: expect.objectContaining({ task_id: "t-2" }) }));
      const c = clip("");
      fireEvent.copy(box, c);
      expect(c.clipboardData.setData).toHaveBeenCalledWith("text/plain", "2026-03-10\n2026-03-11");
      fireEvent.keyDown(box, { key: "ArrowDown" });
      expect(screen.getByTestId("site-master-grid-cell-S-004-3").getAttribute("data-selected")).toBe("true");
      expect(screen.getByTestId("site-master-grid-cell-S-003-3").getAttribute("data-selected")).toBeNull();
      fireEvent.keyDown(box, { key: "Enter" });
      expect(screen.getByTestId("site-master-grid-input-S-004-3")).toBeTruthy();
    });
  });
});
