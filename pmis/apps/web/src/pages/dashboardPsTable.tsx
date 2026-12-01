import { useState } from "react";
import { useTranslation } from "react-i18next";
import { na } from "@/lib/dashFormat";
import type { Dashboard } from "@/api/dashboard";
import { Card, pct } from "./dashboardBits";
import { StandardTable } from "@/components/StandardTable";

type PsRow = { kind: "head" | "item"; id: string; code: string; name_en: string; name_ar?: string | null; measured?: boolean; progress_pct?: number | null; weight: number; counts: string; reason?: string | null; a: Activity };
type Activity = NonNullable<Dashboard["headline"]["project_status"]>["activities"][number];

/**
 * Compact detail table under the progress and weight cards (contract 0.15.366): the main weight headings (A1..A8) with progress,
 * weight and counts; the items of each heading are hidden until its button opens them (or expand all). Read only; the data is the
 * activities[].items[] that GET /dashboard and GET /project-status already return. Ordered and hidden from Settings > Dashboard.
 */
export function PsDetailTable({ activities }: { activities: Activity[] | undefined }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === "ar";
  const rows = activities ?? [];
  const [open, setOpen] = useState<Set<string>>(new Set());
  const name = (x: { name_en: string; name_ar?: string | null }) => (ar && x.name_ar ? x.name_ar : x.name_en);
  const withItems = rows.filter((a) => (a.items ?? []).length > 0).map((a) => a.code);
  const toggle = (code: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(code)) n.delete(code);
      else n.add(code);
      return n;
    });
  const itemTotal = rows.reduce((n, a) => n + (a.items ?? []).length, 0);
  const flat: PsRow[] = rows.flatMap((a) => {
    const items = a.items ?? [];
    const sum = (k: "done" | "applicable") => items.reduce((n, i) => n + (i[k] ?? 0), 0);
    const head: PsRow = { kind: "head", id: `h-${a.code}`, code: a.code, name_en: a.name_en, name_ar: a.name_ar, measured: a.measured, progress_pct: a.progress_pct, weight: a.weight, counts: items.length > 0 ? `${sum("done")} / ${sum("applicable")}` : na(), a };
    if (!open.has(a.code)) return [head];
    return [head, ...items.map((i): PsRow => ({ kind: "item", id: `i-${a.code}-${i.code}`, code: i.code, name_en: i.name_en, name_ar: i.name_ar, measured: i.measured, progress_pct: i.progress_pct, weight: i.weight, counts: i.applicable !== undefined ? `${i.done ?? 0} / ${i.applicable}` : na(), reason: i.reason, a }))];
  });
  return (
    <Card
      title={t("dash.pst.title")}
      testid="dash-ps-table"
      className="print:break-inside-avoid"
      aside={
        <span className="flex gap-2 print:hidden">
          <button type="button" className="btn !px-2 !py-0.5 text-xs" data-testid="dash-pst-expand" title={t("dash.pst.expand_hint")}
            onClick={() => setOpen(new Set(withItems))}>{t("dash.pst.expand")}</button>
          <button type="button" className="btn !px-2 !py-0.5 text-xs" data-testid="dash-pst-collapse" title={t("dash.pst.collapse_hint")}
            onClick={() => setOpen(new Set())}>{t("dash.pst.collapse")}</button>
        </span>
      }
    >
      <p className="-mt-2 mb-2 text-xs text-mute">{t("dash.pst.hint", { a: rows.length, n: itemTotal })}</p>
      <StandardTable<PsRow> screen="dash-pst" testid="dash-pst-table" ariaLabel={t("dash.pst.title")} search={false} export={false} exportName="dash-pst" noun="items"
        cols={[
          { id: "name", label: t("dash.pst.col_name"), w: 320, pinned: true, text: (r) => `${r.code} ${name(r)}`, cell: (r) => {
            if (r.kind === "item") return <span className="ps-5 text-mute"><span className="tnum">{r.code}</span> {name(r)}</span>;
            const a = r.a;
            const items = a.items ?? [];
            const isOpen = open.has(a.code);
            return items.length > 0 ? (
              <button type="button" className="inline-flex items-start gap-1 text-start font-semibold" aria-expanded={isOpen}
                data-testid={`dash-pst-toggle-${a.code}`}
                title={t(isOpen ? "dash.pst.close_row" : "dash.pst.open_row", { n: items.length })}
                onClick={() => toggle(a.code)}>
                <span aria-hidden="true" className={`inline-block transition-transform rtl:-scale-x-100 ${isOpen ? "rotate-90 rtl:-rotate-90" : ""}`}>▸</span>
                <span><span className="tnum text-mute">{a.code}</span> {name(a)}{" "}
                <span className="text-xs font-normal text-mute">({items.length})</span></span>
              </button>
            ) : (
              <span className="inline-flex items-start gap-1 font-semibold"><span aria-hidden="true" className="invisible">▸</span><span><span className="tnum text-mute">{a.code}</span> {name(a)}</span></span>
            );
          } },
          { id: "progress", label: t("dash.pst.col_progress"), w: 110, text: (r) => (r.measured ? String(r.progress_pct) : ""), cell: (r) => (
            <span className="tnum">{r.kind === "item" ? (r.measured ? pct(r.progress_pct) : na()) : r.measured ? pct(r.progress_pct) : <span className="text-xs font-normal text-mute">{t("dash.ps.no_data")}</span>}</span>
          ) },
          { id: "weight", label: t("dash.pst.col_weight"), w: 90, text: (r) => `${r.weight}%`, cell: (r) => <span className="tnum">{r.weight}%</span> },
          { id: "sites", label: t("dash.pst.col_sites"), w: 120, text: (r) => r.counts, cell: (r) => <span className="tnum">{r.counts === na() ? na() : <bdi dir="ltr">{r.counts}</bdi>}</span> },
        ]}
        rows={flat} rowId={(r) => r.id} rowTestId={(r) => (r.kind === "item" ? `dash-pst-item-${r.code}` : `dash-pst-row-${r.code}`)}
        rowClass={(r) => (r.kind === "item" ? "text-mute" : "font-semibold")}
        rowAttrs={(r) => ({ title: r.kind === "item" && r.reason ? t(`dash.pst.reason_${r.reason}`) : undefined })} />
    </Card>
  );
}
