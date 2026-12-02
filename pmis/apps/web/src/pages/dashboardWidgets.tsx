import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, BookmarkPlus, Columns2, LayoutGrid, RotateCcw, Square, Trash2 } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { useTranslation } from "react-i18next";
import {
  useMyDashboardTemplates,
  useMyDashboardWidgetOps,
  type WidgetTab,
} from "@/api/dashboardWidgets";
import {
  CARD_SPANS,
  FULL_SPAN,
  compactWidths,
  effectiveLayout,
  effectiveSpan,
  presetWidths,
  snapSpan,
  stepSpan,
  moveRow,
  tabRows,
  templateLayouts,
  setSection,
  toLayout,
  type CardRow,
  type TabLayout,
} from "./dashboardLayout";

/**
 * Per-user dashboard widgets (contract 0.15.585, migration 0717). The caller arranges and hides the
 * cards of the tab in view and keeps named templates of the three tab layouts. Rows, moves and the stored shape are the F20 functions of
 * dashboardLayout.ts (no second layout model). Personal: it changes only what the caller sees; the data of every card is still the caller's own.
 */
const TABS: WidgetTab[] = ["pmo", "cw", "te"];

export function DashboardWidgets({
  tab,
  cards,
  personal,
  versions,
  global,
  draftWidths,
  onDraftWidths,
  onOpenChange,
}: {
  tab: WidgetTab;
  cards: { code: string; label: string }[];
  personal: Record<string, TabLayout> | undefined;
  versions: Record<string, number>;
  global: Record<string, TabLayout> | undefined;
  /** Card widths being edited (null = none); the dashboard shows them live and the resize handles change them. */
  draftWidths: Record<string, number> | null;
  onDraftWidths: (w: Record<string, number> | null) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<CardRow[] | null>(null);
  const [name, setName] = useState("");
  const ops = useMyDashboardWidgetOps();
  const tpls = useMyDashboardTemplates();
  const codes = cards.map((c) => c.code);
  const labelOf = Object.fromEntries(cards.map((c) => [c.code, c.label]));
  const base = effectiveLayout(tab, personal, global);
  const rows = draft ?? tabRows(base, codes);
  const mine = !!personal?.[tab];
  const err = ops.save.error ?? ops.saveTemplate.error ?? ops.applyTemplate.error;

  const set = (next: CardRow[]) => setDraft(next);
  const done = () => {
    setDraft(null);
    onDraftWidths(null);
  };
  const widths = draftWidths ?? base?.widths ?? {};
  const dirty = !!draft || !!draftWidths;
  const payload = () => ({ tab, ...toLayout(rows), version: versions[tab] ?? 0, ...(draftWidths ? { widths: compactWidths(draftWidths) } : {}) });
  // One width model: a card's own span wins; a half flag is the preset span 3. Choosing a span replaces the preset, choosing the preset replaces the span.
  const spanNow = (r: CardRow) => effectiveSpan(widths, r.half ? [r.code] : [], r.code);
  const setSpan = (code: string, span: number) => {
    onDraftWidths({ ...widths, [code]: span });
    set(rows.map((x) => (x.code === code ? { ...x, half: false } : x)));
  };
  const togglePreset = (r: CardRow) => {
    const narrower = spanNow(r) < FULL_SPAN;
    onDraftWidths(presetWidths(widths, r.code));
    set(rows.map((x) => (x.code === r.code ? { ...x, half: !narrower } : x)));
  };

  return (
    <div className="print:hidden" data-testid="dash-widgets">
      <UnsavedGuard scope="inline" dirty={dirty} label={t("dashWidgets.title")} onSave={() => new Promise<boolean>((res) => ops.save.mutate(payload(), { onSuccess: () => { done(); res(true); }, onError: () => res(false) }))} />
      <button
        type="button"
        className="btn"
        aria-expanded={open}
        title={t("dashWidgets.open_hint")}
        data-testid="dash-widgets-toggle"
        onClick={() => {
          onOpenChange(!open);
          setOpen((v) => !v);
        }}
      >
        <LayoutGrid size={16} aria-hidden />
        {t("dashWidgets.open")}
      </button>
      {open && (
        <section className="card mt-2 grid gap-4 p-4 md:grid-cols-2" aria-label={t("dashWidgets.title")} data-testid="dash-widgets-panel">
          <div>
            <h2 className="font-bold">{t("dashWidgets.title")}</h2>
            <p className="mb-2 text-sm text-mute" data-testid="dash-widgets-source">
              {mine ? t("dashWidgets.source_mine") : t("dashWidgets.source_global")}
            </p>
            <ol className="grid gap-1">
              {rows.map((r, i) => (
                <li key={r.code} className="flex items-center gap-2 rounded border border-line px-2 py-1" data-testid={`dw-row-${r.code}`}>
                  <label className="flex flex-1 items-center gap-2" title={t("dashWidgets.show_hint")}>
                    <input
                      type="checkbox"
                      data-testid={`dw-shown-${r.code}`}
                      checked={r.shown}
                      onChange={(e) => set(rows.map((x) => (x.code === r.code ? { ...x, shown: e.target.checked } : x)))}
                    />
                    <span className={r.shown ? "" : "text-mute line-through"}>{labelOf[r.code] ?? r.code}</span>
                  </label>
                  <select
                    className="input w-28 py-0 text-xs"
                    value={spanNow(r)}
                    title={t("dashWidgets.width_hint")}
                    aria-label={t("dashWidgets.width", { name: labelOf[r.code] ?? r.code })}
                    data-testid={`dw-span-${r.code}`}
                    onChange={(e) => setSpan(r.code, Number(e.target.value))}
                  >
                    {CARD_SPANS.map((n) => (
                      <option key={n} value={n}>
                        {t(`dashWidgets.span_${n}`)}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="btn btn-ghost p-1" disabled={i === 0} title={t("dashWidgets.up_hint")} aria-label={t("dashWidgets.up", { name: labelOf[r.code] ?? r.code })} data-testid={`dw-up-${r.code}`} onClick={() => set(moveRow(rows, i, -1))}>
                    <ArrowUp size={14} />
                  </button>
                  <button type="button" className="btn btn-ghost p-1" disabled={i === rows.length - 1} title={t("dashWidgets.down_hint")} aria-label={t("dashWidgets.down", { name: labelOf[r.code] ?? r.code })} data-testid={`dw-down-${r.code}`} onClick={() => set(moveRow(rows, i, 1))}>
                    <ArrowDown size={14} />
                  </button>
                  {spanNow(r) < FULL_SPAN && (
                    <>
                      <button type="button" className="btn btn-ghost p-1" disabled={i === 0} title={t("dashWidgets.left_hint")} aria-label={t("dashWidgets.left", { name: labelOf[r.code] ?? r.code })} data-testid={`dw-left-${r.code}`} onClick={() => set(moveRow(rows, i, -1))}>
                        <ArrowLeft size={14} className="rtl:hidden" />
                        <ArrowRight size={14} className="hidden rtl:block" />
                      </button>
                      <button type="button" className="btn btn-ghost p-1" disabled={i === rows.length - 1} title={t("dashWidgets.right_hint")} aria-label={t("dashWidgets.right", { name: labelOf[r.code] ?? r.code })} data-testid={`dw-right-${r.code}`} onClick={() => set(moveRow(rows, i, 1))}>
                        <ArrowRight size={14} className="rtl:hidden" />
                        <ArrowLeft size={14} className="hidden rtl:block" />
                      </button>
                    </>
                  )}
                  <button type="button" className="btn btn-ghost p-1" aria-pressed={spanNow(r) < FULL_SPAN} title={spanNow(r) < FULL_SPAN ? t("dashWidgets.width_full_hint") : t("dashWidgets.width_half_hint")} aria-label={t("dashWidgets.width", { name: labelOf[r.code] ?? r.code })} data-testid={`dw-width-${r.code}`} onClick={() => togglePreset(r)}>
                    {spanNow(r) < FULL_SPAN ? <Columns2 size={14} /> : <Square size={14} />}
                  </button>
                  <input
                    type="text"
                    className="input w-40"
                    maxLength={60}
                    value={r.section ?? ""}
                    placeholder={t("dashWidgets.section_placeholder")}
                    title={t("dashWidgets.section_hint")}
                    aria-label={t("dashWidgets.section", { name: labelOf[r.code] ?? r.code })}
                    data-testid={`dw-section-${r.code}`}
                    onChange={(e) => set(setSection(rows, r.code, e.target.value))}
                  />
                </li>
              ))}
            </ol>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-accent"
                disabled={!dirty || ops.save.isPending}
                title={t("dashWidgets.save_hint")}
                data-testid="dw-save"
                onClick={() => ops.save.mutate(payload(), { onSuccess: done })}
              >
                {t("dashWidgets.save")}
              </button>
              <button type="button" className="btn" disabled={!dirty} title={t("dashWidgets.discard_hint")} data-testid="dw-discard" onClick={done}>
                {t("dashWidgets.discard")}
              </button>
              <button type="button" className="btn" disabled={!mine || ops.reset.isPending} title={t("dashWidgets.reset_hint")} data-testid="dw-reset" onClick={() => ops.reset.mutate(tab, { onSuccess: done })}>
                <RotateCcw size={14} aria-hidden />
                {t("dashWidgets.reset")}
              </button>
            </div>
          </div>
          <div>
            <h3 className="font-bold">{t("dashWidgets.templates")}</h3>
            <p className="mb-2 text-sm text-mute">{t("dashWidgets.templates_note")}</p>
            <div className="flex gap-2">
              <input
                className="input flex-1"
                value={name}
                maxLength={80}
                placeholder={t("dashWidgets.template_name")}
                aria-label={t("dashWidgets.template_name")}
                data-testid="dw-template-name"
                onChange={(e) => setName(e.target.value)}
              />
              <button
                type="button"
                className="btn"
                disabled={!name.trim() || ops.saveTemplate.isPending}
                title={t("dashWidgets.template_save_hint")}
                data-testid="dw-template-save"
                onClick={() => ops.saveTemplate.mutate({ name: name.trim(), layouts: templateLayouts(TABS, personal, global, { tab, rows, widths }) }, { onSuccess: () => setName("") })}
              >
                <BookmarkPlus size={14} aria-hidden />
                {t("dashWidgets.template_save")}
              </button>
            </div>
            <ul className="mt-2 grid gap-1">
              {(tpls.data ?? []).length === 0 && <li className="text-sm text-mute" data-testid="dw-template-empty">{t("dashWidgets.no_templates")}</li>}
              {(tpls.data ?? []).map((tp) => (
                <li key={tp.id} className="flex items-center gap-2 rounded border border-line px-2 py-1" data-testid={`dw-template-${tp.id}`}>
                  <span className="flex-1 truncate">{tp.name}</span>
                  <button type="button" className="btn" title={t("dashWidgets.template_apply_hint")} data-testid={`dw-template-apply-${tp.id}`} onClick={() => ops.applyTemplate.mutate(tp.id, { onSuccess: done })}>
                    {t("dashWidgets.template_apply")}
                  </button>
                  <button type="button" className="btn btn-ghost p-1" title={t("dashWidgets.template_delete_hint")} aria-label={t("dashWidgets.template_delete", { name: tp.name })} data-testid={`dw-template-delete-${tp.id}`} onClick={() => ops.deleteTemplate.mutate(tp.id)}>
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
          {err && (
            <p role="alert" className="text-sm text-lateInk md:col-span-2" data-testid="dw-error">
              {err.status === 412 ? t("dashWidgets.stale") : err.message}
            </p>
          )}
        </section>
      )}
    </div>
  );
}

/**
 * Item 12: one dashboard card in the 6 column grid. While the customize panel is open a handle on the inline-end edge resizes it: drag (the width snaps to a
 * third, half, two thirds or full) or use the arrow keys on the handle. The handle only exists from the lg breakpoint up, where the grid has 6 columns.
 */
const SPAN_CLASS: Record<number, string> = { 2: "md:col-span-2", 3: "md:col-span-3", 4: "md:col-span-4", 6: "md:col-span-6" };
export function CardFrame({ code, label, span, editing, onSpan, children }: { code: string; label: string; span: number; editing: boolean; onSpan: (n: number) => void; children: ReactNode }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; w: number; sign: number } | null>(null);
  const down = (e: PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    start.current = { x: e.clientX, w: el.getBoundingClientRect().width, sign: getComputedStyle(el).direction === "rtl" ? -1 : 1 };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const s = start.current;
    const row = ref.current?.closest<HTMLElement>('[data-testid="dash-card-grid"]') ?? ref.current?.parentElement;
    if (!s || !row) return;
    onSpan(snapSpan(s.w + (e.clientX - s.x) * s.sign, row.clientWidth));
  };
  const up = () => {
    start.current = null;
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const rtl = ref.current ? getComputedStyle(ref.current).direction === "rtl" : false;
    const wider = rtl ? "ArrowLeft" : "ArrowRight";
    const narrower = rtl ? "ArrowRight" : "ArrowLeft";
    if (e.key === wider) onSpan(stepSpan(span, 1));
    else if (e.key === narrower) onSpan(stepSpan(span, -1));
    else if (e.key === "Home") onSpan(FULL_SPAN);
    else return;
    e.preventDefault();
  };
  return (
    <div ref={ref} className={`relative min-w-0 space-y-4 empty:hidden ${SPAN_CLASS[span] ?? SPAN_CLASS[FULL_SPAN]}`} data-testid={`dash-card-${code}`} data-span={span}>
      {children}
      {editing && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-valuemin={CARD_SPANS[0]}
          aria-valuemax={FULL_SPAN}
          aria-valuenow={span}
          aria-label={t("dashWidgets.resize", { name: label })}
          title={t("dashWidgets.resize_hint")}
          tabIndex={0}
          data-testid={`dash-resize-${code}`}
          className="absolute inset-y-0 end-0 z-10 hidden w-2 cursor-ew-resize rounded bg-accent/30 hover:bg-accent/60 focus-visible:bg-accent md:block print:hidden"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onKeyDown={key}
        />
      )}
    </div>
  );
}
