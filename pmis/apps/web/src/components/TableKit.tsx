import * as Popover from "@radix-ui/react-popover";
import {
  ArrowLeft,
  ArrowRight,
  Columns3,
  Ellipsis,
  Minus,
  Pin,
  Plus,
  RotateCcw,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type PointerEvent as RPointerEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { useSession } from "@/api/hooks";
import { useTableDisplayDefaults } from "@/api/display";
import {
  defaultHidden,
  dropCol,
  fitWidth,
  type FitSample,
  loadPrefs,
  moveCol,
  pinOffsets,
  reconcile,
  resizeCol,
  storePrefs,
  toggleCol,
  visibleCols,
  type ColDef,
  type Density,
  type Display,
  type DisplayOpts,
  type Prefs,
  cleanDisplay,
  cleanFrozen,
  FROZEN_MAX,
  isDensity,
  withFrozen,
} from "@/lib/tablePrefs";
import { cleanRules, type FormatRule } from "@/lib/condFormat";
import { Tip } from "./Tip";
import { KIND_TONE, type StateKind } from "@/lib/stateKind";

export const SEL_W = 36;
export const HEADER_H = 37;

/** Per-user, per-screen column prefs (order, hidden, width, density) in localStorage. Hiding or moving a column never touches a field, a permission or the Master export (plan G11). */
export function useTablePrefs(screen: string, defs: ColDef[]) {
  const user = useSession().data?.user?.id ?? "anon";
  const sig = `${screen}|${user}|${defs.map((d) => d.id + (d.forbidden ? "!" : "")).join(",")}`;
  const base = useMemo(() => loadPrefs(screen, user, defs), [sig]); // eslint-disable-line react-hooks/exhaustive-deps -- saved prefs loaded per sig, the identity of screen/user/defs
  const [own, setOwn] = useState<{ sig: string; p: Prefs } | null>(null);
  const prefs = own?.sig === sig ? own.p : base;
  // Display > "Freeze the first columns" off: the identity columns lose their pin for this person, on this screen
  // AGR-FROZEN-COLS-SITEHUB: the extra columns the person froze are pinned too, after the identity columns (none by default: defs stay as given)
  const eff = useMemo(() => (prefs.unpinned ? defs.map((d) => (d.pinned ? { ...d, pinned: false } : d)) : withFrozen(defs, prefs)), [prefs.unpinned, prefs.frozen, defs]); // eslint-disable-line react-hooks/exhaustive-deps
  // W8 item 4: the user's own density and Display options win; unset ones follow Settings > Display
  const defaults = useTableDisplayDefaults();
  const density: Density = prefs.density ?? defaults.density;
  const display: Display = { ...defaults, ...prefs.display, density };
  // Auto-fit widths (measured from the header and the loaded rows). They only fill in where the user has not dragged a width, and are never stored.
  const [auto, setAutoRaw] = useState<{ sig: string; m: Record<string, number> }>({ sig, m: {} });
  const autoNow = auto.sig === sig ? auto.m : NO_AUTO;
  const set = (fn: (p: Prefs) => Prefs) => {
    const n = reconcile(fn(prefs), defs);
    setOwn({ sig, p: n });
    storePrefs(screen, user, n);
  };
  return {
    /** the storage key of this table's column prefs: a saved view stamps it so its columns only apply to this table */
    screen,
    prefs,
    defs: eff,
    cols: visibleCols(prefs, eff, autoNow),
    density,
    /** W8 item 4: text size, alignment, density, wrap and zebra rows, as the table draws them now */
    display,
    /** Raises the auto width of the given columns (never lowers it, so rows loading later do not make the grid jump). */
    setAuto: (m: Record<string, number>) =>
      setAutoRaw((a) => {
        const cur = a.sig === sig ? a.m : {};
        const next = { ...cur };
        let changed = a.sig !== sig;
        for (const [id, px] of Object.entries(m)) if (!(next[id] >= px)) { next[id] = px; changed = true; }
        return changed ? { sig, m: next } : a;
      }),
    /** Back to the auto width of one column (double click on its edge). */
    autoSize: (id: string) => set((p) => ({ ...p, width: Object.fromEntries(Object.entries(p.width).filter(([k]) => k !== id)) })),
    menuCols: prefs.order
      .map((id) => eff.find((d) => d.id === id))
      .filter((d): d is ColDef => !!d && !d.forbidden),
    move: (id: string, d: -1 | 1) => set((p) => moveCol(p, p.unpinned ? eff : defs, id, d)),
    drop: (id: string, onto: string) => set((p) => dropCol(p, p.unpinned ? eff : defs, id, onto)),
    toggle: (id: string) => set((p) => toggleCol(p, p.unpinned ? eff : defs, id)),
    /** Column chooser: every column shown, or only the pinned ones (TA-1) */
    showAll: () => set((p) => ({ ...p, hidden: [] })),
    hideAll: () => set((p) => ({ ...p, hidden: eff.filter((d) => !d.pinned && !d.forbidden).map((d) => d.id) })),
    /** AGR-FROZEN-COLS-SITEHUB: the extra frozen column ids, and the switch of one column (ignored for an identity column, and at FROZEN_MAX) */
    frozenExtra: cleanFrozen(prefs.frozen, defs) ?? [],
    toggleFrozen: (id: string) => set((p) => {
      const cur = cleanFrozen(p.frozen, defs) ?? [];
      const rest: Prefs = { ...p }; delete rest.frozen;
      if (cur.includes(id)) { const n = cur.filter((x) => x !== id); return n.length ? { ...rest, frozen: n } : rest; }
      if (cur.length >= FROZEN_MAX || !cleanFrozen([id], defs)) return p;
      return { ...rest, frozen: [...cur, id] };
    }),
    /** Display > Freeze the first columns */
    setPinned: (on: boolean) => set((p) => { const rest: Prefs = { ...p }; delete rest.unpinned; return on ? rest : { ...rest, unpinned: true }; }),
    resize: (id: string, px: number) => set((p) => resizeCol(p, defs, id, px)),
    setDensity: (d: Density) => set((p) => ({ ...p, density: d })),
    setDisplay: (d: Partial<DisplayOpts>) => set((p) => ({ ...p, display: { ...p.display, ...d } })),
    /** Back to the defaults of Settings > Display (the columns keep their order and widths) */
    resetDisplay: () => set((p) => ({ order: p.order, hidden: p.hidden, width: p.width, ...(p.unpinned ? { unpinned: true } : {}), ...(p.frozen ? { frozen: p.frozen } : {}), ...(p.rules ? { rules: p.rules } : {}) })),
    /** the person's conditional formatting rules (Layout panel); an empty list removes them */
    rules: prefs.rules,
    setRules: (rules: FormatRule[]) => set((p) => { const rest: Prefs = { ...p }; delete rest.rules; return rules.length ? { ...rest, rules } : rest; }),
    reset: () =>
      set((p) => ({ order: [], hidden: [], width: {}, ...(p.rules ? { rules: p.rules } : {}) })),
    /** Applies the columns of a saved view (P10): unknown or forbidden columns are dropped by reconcile. */
    apply: (c: Partial<Prefs>) =>
      set(() => ({
        order: c.order ?? [],
        hidden: c.hidden ?? defaultHidden(defs),
        width: c.width ?? {},
        ...(isDensity(c.density) ? { density: c.density } : {}),
        ...(cleanDisplay(c.display) ? { display: cleanDisplay(c.display) } : {}),
        ...(cleanRules(c.rules) ? { rules: cleanRules(c.rules) } : {}),
        ...(prefs.frozen ? { frozen: prefs.frozen } : {}),
      })),
  };
}
export type TableApi = ReturnType<typeof useTablePrefs>;
const NO_AUTO: Record<string, number> = {};

type Measure = (text: string) => number;
let measureCache: Measure | null = null;
/** Pixel width of a text in the grid font. Uses a canvas when there is one (not in jsdom); otherwise an estimate of 7.6px a character. */
export function textMeasure(): Measure {
  if (measureCache) return measureCache;
  const estimate: Measure = (t) => t.length * 7.6;
  try {
    if (typeof document === "undefined" || /jsdom/i.test(navigator.userAgent)) return estimate;
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return estimate;
    const cs = getComputedStyle(document.body);
    ctx.font = `600 ${cs.fontSize || "14px"} ${cs.fontFamily || "sans-serif"}`;
    return (measureCache = (t) => ctx.measureText(t).width);
  } catch {
    return estimate;
  }
}

/**
 * Sizes the columns of a grid to their content: header text and a sample of the loaded rows, inside each column's min and max.
 * `text` returns the text a cell shows (or [text, extraPx] for a chip), or null for cells that cannot be measured (a chart, a rail); a column with no measurable cell keeps its default width.
 * Widths the user dragged are stored and always win over these.
 */
export function useAutoFit<R>(
  api: TableApi,
  label: (id: string) => string,
  rows: R[],
  text: (id: string, row: R) => FitSample | null | undefined,
  lang: string,
) {
  const [fontTick, setFontTick] = useState(0);
  useEffect(() => {
    let live = true;
    // Cairo loads after the first paint: measure again once the fonts are ready
    void (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts?.ready.then(() => { if (live) { measureCache = null; setFontTick((n) => n + 1); } });
    return () => { live = false; };
  }, []);
  const ids = api.cols.map((c) => c.id).join(",");
  const { setAuto } = api;
  useEffect(() => {
    if (!rows.length) return;
    const measure = textMeasure();
    const out: Record<string, number> = {};
    for (const c of api.cols) {
      const samples: FitSample[] = [];
      for (const r of rows.slice(0, 120)) { const t = text(c.id, r); if (t !== null && t !== undefined && t !== "") samples.push(t); }
      if (samples.length) out[c.id] = fitWidth(c, label(c.id), samples, measure);
    }
    setAuto(out);
  }, [rows.length, ids, lang, fontTick]); // eslint-disable-line react-hooks/exhaustive-deps -- measure keyed by rows.length/ids/lang/fontTick; the measurer identity must not retrigger it
}

export const tracks = (cols: { px: number }[], sel: boolean) =>
  `${sel ? `${SEL_W}px ` : ""}${cols.map((c) => `${c.px}px`).join(" ")}`;
export const totalWidth = (cols: { px: number }[], sel: boolean) =>
  cols.reduce((n, c) => n + c.px, sel ? SEL_W : 0);
/** Frozen columns (identity columns): sticky at the inline start, one after the other, so they stay in view when the table scrolls sideways (RTL too). Pass `cols` so the second frozen column sits after the first; the last one gets the edge line. */
export const pin = (
  c: { id?: string; pinned?: boolean },
  sel: boolean,
  cols?: { id: string; px: number; pinned?: boolean }[],
): { className: string; style?: CSSProperties } => {
  if (!c.pinned) return { className: "" };
  const base = sel ? SEL_W : 0;
  const frozen = cols?.filter((x) => x.pinned) ?? [];
  const at = cols && c.id !== undefined ? pinOffsets(cols, base)[c.id] : undefined;
  const last = !frozen.length || frozen[frozen.length - 1].id === c.id;
  return {
    className: `sticky z-10 bg-inherit${last ? " gx-frozen-end" : ""}`,
    style: { insetInlineStart: at ?? base },
  };
};

/** Row look shared by every grid: zebra (by position in the list), hover and picked come from the `.gx-row` styles in index.css. */
export const gxRow = (
  i: number,
  o: { picked?: boolean; current?: boolean; muted?: boolean } = {},
) => ({
  className: `gx-row${o.current ? " ring-2 ring-inset ring-accent" : ""}${o.muted ? " opacity-60" : ""}`,
  "data-zebra": i % 2 ? "1" : "0",
  "data-picked": o.picked ? "" : undefined,
});

/** Status chip: readable size and tone, never wraps, and shows its full text in a tooltip when the column is narrower than the text. */
export function StatusChip({
  tone,
  children,
  testid,
  text,
  stateAttr,
}: {
  tone: string;
  children: ReactNode;
  testid?: string;
  text?: string;
  stateAttr?: string;
}) {
  return (
    <Tip text={text}>
      <span className={`chip ${tone}`} data-testid={testid} data-value={stateAttr}>
        {children}
      </span>
    </Tip>
  );
}

/** A state chip: the colour comes from the state's kind (lib/stateKind), the shape and tooltip from StatusChip. */
export function StateChip({ kind, tone, children, testid, text, stateAttr }: { kind?: StateKind; tone?: string; children: ReactNode; testid?: string; text?: string; stateAttr?: string }) {
  return <StatusChip tone={tone ?? (kind ? KIND_TONE[kind] : "bg-lockBg text-lockInk")} testid={testid} text={text} stateAttr={stateAttr}>{children}</StatusChip>;
}

export function SelectBox({
  checked,
  indeterminate,
  onChange,
  label,
  testid,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: () => void;
  label: string;
  testid: string;
}) {
  return (
    <input
      type="checkbox"
      className="size-4 accent-[var(--accent)]"
      aria-label={label}
      data-testid={testid}
      checked={checked}
      ref={(el) => {
        if (el) el.indeterminate = !!indeterminate && !checked;
      }}
      onChange={onChange}
      onClick={(e) => e.stopPropagation()}
    />
  );
}

type SelectProps = {
  checked: boolean;
  indeterminate: boolean;
  onChange: () => void;
  label: string;
  testid: string;
};
export type HeaderMenuItem = {
  id: string;
  label: string;
  testid: string;
  onSelect: () => void;
  disabled?: boolean;
};

function HeaderMenu({ col, name, items }: { col: string; name: string; items: HeaderMenuItem[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          data-testid={`col-menu-${col}`}
          aria-label={t("regcols.grid_menu", { col: name })}
          className="absolute end-2 top-1/2 -translate-y-1/2 rounded p-0.5 hover:bg-hover"
        >
          <Ellipsis size={14} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={4}
          role="menu"
          className="card z-50 min-w-48 p-1 pop"
          data-testid={`col-menu-panel-${col}`}
        >
          {items.map((i) => (
            <button
              key={i.id}
              type="button"
              role="menuitem"
              disabled={i.disabled}
              data-testid={i.testid}
              className="flex w-full items-center rounded px-2 py-1.5 text-start text-sm hover:bg-hover disabled:opacity-50"
              onClick={() => {
                setOpen(false);
                i.onSelect();
              }}
            >
              {i.label}
            </button>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function HeaderRow({
  api,
  label,
  select,
  testid,
  colMenu,
  hint,
  plain,
  colTestId,
  sort,
  sortState,
  onSort,
  sortable,
}: {
  api: TableApi;
  /** The column the rows are currently sorted by, where the screen sorts: announced with aria-sort on that column header only. */
  sort?: { id: string; dir: "asc" | "desc" } | null;
  /** Engine sorting (TanStack SortingState): every sorted column, in priority order. Announced with aria-sort; the arrow shows direction and, for a multi-sort, its rank. */
  sortState?: { id: string; desc: boolean }[];
  /** Click on a sortable header sorts by it; Shift-click adds it as the next level (multi-sort). */
  onSort?: (id: string, multi: boolean) => void;
  sortable?: (id: string) => boolean;
  /** a test id for the header cell of a column (a screen that keeps its own header ids) */
  colTestId?: (id: string) => string | undefined;
  label: (id: string) => string;
  /** A tooltip for a column header (for example the group of a Master column). */
  hint?: (id: string) => string | undefined;
  select?: SelectProps;
  testid?: string;
  /** Items of the menu in a column header (add before or after, rename, hide); a column with no items has no menu. */
  colMenu?: (id: string) => HeaderMenuItem[];
  /** The header heads a plain list (role=list/listitem rows), not a grid:
   * render presentation roles so no row/columnheader sits outside a grid
   * (axe aria-required-parent). Sort/resize controls keep their labels. */
  plain?: boolean;
}) {
  const { t } = useTranslation();
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const sel = !!select;
  const start = (e: RPointerEvent, id: string, w0: number) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX,
      dir = document.documentElement.dir === "rtl" ? -1 : 1;
    const mv = (ev: PointerEvent) =>
      api.resize(id, w0 + dir * (ev.clientX - x0));
    const up = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  };
  return (
    <div
      role={plain ? "presentation" : "row"}
      data-testid={testid}
      className="gx-head sticky top-0 z-20 grid items-center border-b border-line text-sm font-semibold"
      style={{
        gridTemplateColumns: tracks(api.cols, sel),
        minWidth: totalWidth(api.cols, sel),
        height: HEADER_H,
      }}
    >
      {select && (
        <div
          role={plain ? "presentation" : "columnheader"}
          className="sticky start-0 z-10 flex justify-center bg-inherit"
        >
          <SelectBox {...select} />
        </div>
      )}
      {api.cols.map((c) => {
        const p = pin(c, sel, api.cols);
        const rank = sortState?.findIndex((x) => x.id === c.id) ?? -1;
        const sorted = rank >= 0 ? sortState![rank] : undefined;
        const canSort = !!onSort && (sortable ? sortable(c.id) : true);
        return (
          <div
            key={c.id}
            role={plain ? "presentation" : "columnheader"}
            aria-sort={plain ? undefined : sorted ? (sorted.desc ? "descending" : "ascending") : sort?.id === c.id ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
            tabIndex={-1}
            data-col={c.id}
            data-testid={colTestId?.(c.id)}
            draggable={!c.pinned}
            title={hint?.(c.id)}
            onDragStart={(e) => {
              setDrag(c.id);
              e.dataTransfer.setData("text/plain", c.id);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => {
              if (drag && !c.pinned && drag !== c.id) {
                e.preventDefault();
                setOver(c.id);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (drag) api.drop(drag, c.id);
              setDrag(null);
              setOver(null);
            }}
            onDragEnd={() => {
              setDrag(null);
              setOver(null);
            }}
            className={`relative truncate py-2 ps-2 ${colMenu ? "pe-7" : "pe-2"} ${over === c.id ? "bg-accentSoft" : "bg-inherit"} ${p.className}`}
            style={p.style}
          >
            {canSort ? (
              <button
                type="button"
                data-testid={`col-sort-${c.id}`}
                aria-label={t("table.sort_by", { col: label(c.id) })}
                title={t("table.sort_hint")}
                className="flex max-w-full items-center gap-1 text-start font-semibold hover:text-accentText focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent"
                onClick={(e) => { e.stopPropagation(); onSort!(c.id, e.shiftKey); }}
                onDragStart={(e) => e.preventDefault()}
              >
                <span className="block truncate">{label(c.id)}</span>
                {sorted && <span aria-hidden data-testid={`col-sort-dir-${c.id}`} className="shrink-0 text-xs">{sorted.desc ? "↓" : "↑"}{sortState!.length > 1 ? rank + 1 : ""}</span>}
              </button>
            ) : (
              <Trunc text={label(c.id)} />
            )}
            {colMenu && (
              <HeaderMenu col={c.id} name={label(c.id)} items={colMenu(c.id)} />
            )}
            <span
              role="slider"
              aria-orientation="horizontal"
              tabIndex={0}
              aria-label={t("table.resize", { col: label(c.id) })}
              aria-valuenow={c.px}
              data-testid={`col-resize-${c.id}`}
              className="absolute inset-y-0 end-0 w-1.5 cursor-col-resize hover:bg-accent focus-visible:bg-accent"
              onPointerDown={(e) => start(e, c.id, c.px)}
              onDoubleClick={() => api.autoSize(c.id)}
              title={t("table.fit_hint")}
              onKeyDown={(e) => {
                // keyboard alternative to the drag; the arrow that grows the column follows the reading direction
                const flip = document.documentElement.dir === "rtl" ? -1 : 1;
                if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                  e.preventDefault();
                  e.stopPropagation();
                  api.resize(
                    c.id,
                    c.px + (e.key === "ArrowRight" ? 16 : -16) * flip,
                  );
                }
              }}
            />
          </div>
        );
      })}
    </div>
  );
}

/** Column show/hide, reorder and width (menu alternative to dragging), density and reset. Pinned columns cannot be hidden or moved. */
export function ColumnMenu({
  api,
  label,
  density = true,
  freeze = true,
}: {
  api: TableApi;
  label: (id: string) => string;
  /** false on a table that draws no sticky columns (its own markup), so no freeze switch is offered */
  freeze?: boolean;
  /** P4: false on a screen with the Layout panel, where Display > Density is the one place for it */
  density?: boolean;
}) {
  const { t } = useTranslation();
  const ico = "btn px-1.5 py-1";
  const [find, setFind] = useState("");
  const [drag, setDrag] = useState<string | null>(null);
  const q = find.trim().toLowerCase();
  const shownCount = api.menuCols.filter((d) => d.pinned || !api.prefs.hidden.includes(d.id)).length;
  return (
    <Popover.Root onOpenChange={(o) => { if (!o) setFind(""); }}>
      <Tip text={t("table.columns")}>
        <Popover.Trigger asChild>
          <button
            type="button"
            className="btn"
            data-testid="cols-menu"
            aria-label={t("table.columns")}
          >
            <Columns3 size={16} />
          </button>
        </Popover.Trigger>
      </Tip>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={6}
          className="card z-50 w-80 p-3 text-sm pop"
          data-testid="cols-panel"
        >
          <div className="mb-2 flex items-center gap-2">
            <input
              type="search"
              className="input min-w-0 flex-1"
              placeholder={t("table.cols_search")}
              aria-label={t("table.cols_search")}
              data-testid="cols-search"
              value={find}
              onChange={(e) => setFind(e.target.value)}
            />
            <button type="button" className="btn" data-testid="cols-all" onClick={api.showAll}>{t("table.cols_all")}</button>
            <button type="button" className="btn" data-testid="cols-none" onClick={api.hideAll}>{t("table.cols_none")}</button>
          </div>
          <p className="mb-1 text-xs text-mute" data-testid="cols-count">{t("table.cols_count", { shown: shownCount, total: api.menuCols.length })}</p>
          <ul className="max-h-72 space-y-1 overflow-y-auto overscroll-contain">
            {api.menuCols.map((d, i) => {
              if (q && !label(d.id).toLowerCase().includes(q)) return null;
              const shown = d.pinned || !api.prefs.hidden.includes(d.id),
                px = api.prefs.width[d.id] ?? d.w;
              return (
                <li
                  key={d.id}
                  className="flex items-center gap-1"
                  draggable={!d.pinned}
                  data-testid={`col-row-${d.id}`}
                  onDragStart={() => setDrag(d.id)}
                  onDragOver={(e) => { if (drag && !d.pinned) e.preventDefault(); }}
                  onDrop={(e) => { e.preventDefault(); if (drag && drag !== d.id && !d.pinned) api.drop(drag, d.id); setDrag(null); }}
                >
                  <label className="flex flex-1 items-center gap-2 truncate">
                    <input
                      type="checkbox"
                      checked={shown}
                      disabled={d.pinned}
                      data-testid={`col-toggle-${d.id}`}
                      onChange={() => api.toggle(d.id)}
                    />
                    {label(d.id)}
                  </label>
                  {freeze && (!d.pinned || api.frozenExtra.includes(d.id)) && !api.prefs.unpinned && (
                    <button
                      type="button"
                      className={`${ico}${api.frozenExtra.includes(d.id) ? " bg-accentSoft" : ""}`}
                      aria-label={t(api.frozenExtra.includes(d.id) ? "table.unfreeze" : "table.freeze", { col: label(d.id) })}
                      aria-pressed={api.frozenExtra.includes(d.id)}
                      data-testid={`col-freeze-${d.id}`}
                      disabled={!api.frozenExtra.includes(d.id) && api.frozenExtra.length >= FROZEN_MAX}
                      onClick={() => api.toggleFrozen(d.id)}
                    >
                      <Pin size={12} />
                    </button>
                  )}
                  {!d.pinned && (
                    <>
                      <button
                        type="button"
                        className={ico}
                        aria-label={t("table.move_earlier", {
                          col: label(d.id),
                        })}
                        data-testid={`col-earlier-${d.id}`}
                        disabled={i === 0 || api.menuCols[i - 1]?.pinned}
                        onClick={() => api.move(d.id, -1)}
                      >
                        <ArrowLeft size={12} className="rtl:rotate-180" />
                      </button>
                      <button
                        type="button"
                        className={ico}
                        aria-label={t("table.move_later", { col: label(d.id) })}
                        data-testid={`col-later-${d.id}`}
                        disabled={i === api.menuCols.length - 1}
                        onClick={() => api.move(d.id, 1)}
                      >
                        <ArrowRight size={12} className="rtl:rotate-180" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className={ico}
                    aria-label={t("table.narrower", { col: label(d.id) })}
                    data-testid={`col-narrower-${d.id}`}
                    onClick={() => api.resize(d.id, px - 16)}
                  >
                    <Minus size={12} />
                  </button>
                  <button
                    type="button"
                    className={ico}
                    aria-label={t("table.wider", { col: label(d.id) })}
                    data-testid={`col-wider-${d.id}`}
                    onClick={() => api.resize(d.id, px + 16)}
                  >
                    <Plus size={12} />
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex items-center gap-2 border-t border-line pt-3">
            {density && (
              <div className="flex items-center gap-2" role="radiogroup" aria-label={t("table.density")}>
                {(["comfortable", "normal", "compact"] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    role="radio"
                    aria-checked={api.density === d}
                    data-testid={`density-${d}`}
                    className={`btn ${api.density === d ? "bg-accentSoft text-accentText" : ""}`}
                    onClick={() => api.setDensity(d)}
                  >
                    {t(`table.${d}`)}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              className="btn ms-auto"
              data-testid="cols-reset"
              onClick={api.reset}
            >
              <RotateCcw size={14} />
              {t("table.reset")}
            </button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Truncated text with its full value in a tooltip (plan G5). Empty values are shown as "empty", never as N/A. */
export function Trunc({
  text,
  className = "",
}: {
  text?: string | number | null;
  className?: string;
}) {
  if (text === null || text === undefined || text === "") return <Empty />;
  const s = String(text);
  return (
    <Tip text={s}>
      <span className={`block truncate ${className}`}>{s}</span>
    </Tip>
  );
}
/** Plan G10: three different "no value" looks. Empty = nothing entered; N/A = does not apply (a state, not a gap). */
export function Empty() {
  const { t } = useTranslation();
  return (
    <span
      className="text-mute"
      data-value="empty"
      aria-label={t("table.empty")}
    >
      —
    </span>
  );
}
export function NotApplicable() {
  const { t } = useTranslation();
  return (
    <span className="chip bg-lockBg text-lockInk" data-value="na">
      {t("table.na")}
    </span>
  );
}

/** Contextual bar for the selected rows. States plainly how many rows are loaded versus how many match, so "visible" is never read as "all matching" (plan G7). */
export function BulkBar({
  count,
  loaded,
  total,
  onClear,
  onSelectAll,
  selectAllBusy,
  children,
  testid,
}: {
  count: number;
  loaded: number;
  total: number;
  onClear: () => void;
  /** N-059: take every row of the filters (not only the loaded ones); offered when every loaded row is picked and more match */
  onSelectAll?: () => void;
  selectAllBusy?: boolean;
  children?: ReactNode;
  testid: string;
}) {
  const { t } = useTranslation();
  if (!count) return null;
  return (
    <div
      role="region"
      aria-live="polite"
      aria-label={t("table.bulk")}
      data-testid={testid}
      className="card sticky bottom-2 z-30 mt-2 flex flex-wrap items-center gap-2 border-accent px-3 py-2 text-sm shadow-lg"
    >
      <b data-testid={`${testid}-count`}>{t("table.selected", { count })}</b>
      <span className="text-mute" data-testid={`${testid}-scope`}>
        {t("table.scope", { loaded, total })}
      </span>
      {onSelectAll && count >= loaded && total > count && (
        <button
          type="button"
          className="btn"
          data-testid={`${testid}-select-all`}
          disabled={selectAllBusy}
          onClick={onSelectAll}
        >
          {t("table.select_all_matching", { total })}
        </button>
      )}
      <span className="ms-auto flex flex-wrap items-center gap-2">
        {children}
        <button
          type="button"
          className="btn"
          data-testid={`${testid}-clear`}
          onClick={onClear}
        >
          <X size={14} />
          {t("table.clear_selection")}
        </button>
      </span>
    </div>
  );
}

export type Chip = { key: string; label: string; onRemove: () => void };
/** Active-filter chips: remove one, or clear all (plan F2). */
export function ActiveChips({
  chips,
  onClear,
}: {
  chips: Chip[];
  onClear: () => void;
}) {
  const { t } = useTranslation();
  if (!chips.length) return null;
  return (
    <div
      className="mb-3 flex flex-wrap items-center gap-2"
      data-testid="active-chips"
      aria-label={t("table.active_filters", { count: chips.length })}
    >
      {chips.map((c) => (
        <span
          key={c.key}
          className="chip gap-1 bg-accentSoft text-accentText"
          data-testid={`chip-${c.key}`}
        >
          {c.label}
          <button
            type="button"
            aria-label={t("table.remove_filter", { label: c.label })}
            data-testid={`chip-remove-${c.key}`}
            onClick={c.onRemove}
          >
            <X size={12} />
          </button>
        </span>
      ))}
      <button
        type="button"
        className="btn px-2 py-0.5 text-xs"
        data-testid="chips-clear"
        onClick={onClear}
      >
        {t("states.clear_filters")}
      </button>
    </div>
  );
}

export function QuickFilter({
  on,
  onClick,
  children,
  testid,
}: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
  testid: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      data-testid={testid}
      onClick={onClick}
      className={`btn px-2 py-1 text-xs ${on ? "border-accent bg-accentSoft text-accentText" : ""}`}
    >
      {children}
    </button>
  );
}

/** Row-height class for the two densities of non-virtualised lists. */
export const rowPad = (d: Density) => (d === "compact" ? "py-1" : d === "normal" ? "py-2" : "py-3");
