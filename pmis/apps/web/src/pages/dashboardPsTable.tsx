import { useState } from "react";
import { useTranslation } from "react-i18next";
import { na } from "@/lib/dashFormat";
import type { Dashboard } from "@/api/dashboard";
import { StandardTable, type StdCol } from "@/components/StandardTable";
import { Card, pct } from "./dashboardBits";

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
  const sites = (a: Activity) => {
    const items = a.items ?? [];
    if (items.length === 0) return na();
    const sum = (k: "done" | "applicable") => items.reduce((n, i) => n + (i[k] ?? 0), 0);
    return `${sum("done")} / ${sum("applicable")}`;
  };
  const cols: StdCol<Activity>[] = [
    { id: "name", label: t("dash.pst.col_name"), w: 320, card: "title", text: (a) => `${a.code} ${name(a)}`,
      cell: (a) => {
        const items = a.items ?? [];
        const isOpen = open.has(a.code);
        return items.length > 0 ? (
          <button type="button" className="inline-flex items-start gap-1 text-start" aria-expanded={isOpen}
            data-testid={`dash-pst-toggle-${a.code}`}
            title={t(isOpen ? "dash.pst.close_row" : "dash.pst.open_row", { n: items.length })}
            onClick={() => toggle(a.code)}>
            <span aria-hidden="true" className={`inline-block transition-transform rtl:-scale-x-100 ${isOpen ? "rotate-90 rtl:-rotate-90" : ""}`}>▸</span>
            <span><span className="tnum text-mute">{a.code}</span> {name(a)}{" "}
            <span className="text-xs font-normal text-mute">({items.length})</span></span>
          </button>
        ) : (
          <span className="inline-flex items-start gap-1"><span aria-hidden="true" className="invisible">▸</span><span><span className="tnum text-mute">{a.code}</span> {name(a)}</span></span>
        );
      } },
    { id: "progress", label: t("dash.pst.col_progress"), w: 90, text: (a) => (a.measured ? pct(a.progress_pct) : ""),
      cell: (a) => <span className="tnum">{a.measured ? pct(a.progress_pct) : <span className="text-xs font-normal text-mute">{t("dash.ps.no_data")}</span>}</span> },
    { id: "weight", label: t("dash.pst.col_weight"), w: 70, text: (a) => `${a.weight}%`, cell: (a) => <span className="tnum">{a.weight}%</span> },
    { id: "sites", label: t("dash.pst.col_sites"), w: 90, text: sites, cell: (a) => <span className="tnum">{sites(a) === na() ? na() : <bdi dir="ltr">{sites(a)}</bdi>}</span> },
  ];
  const hints: Record<string, string> = { progress: t("dash.pst.progress_hint"), weight: t("dash.pst.weight_hint"), sites: t("dash.pst.sites_hint") };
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
      <StandardTable screen="dash-ps-detail" testid="dash-pst-table" ariaLabel={t("dash.pst.title")} cols={cols} rows={rows}
        rowId={(a) => a.code} rowTestId={(a) => `dash-pst-row-${a.code}`} headHint={(id) => hints[id]}
        noun="items" exportName="project-status-detail"
        rowExpand={(a) => {
          const items = a.items ?? [];
          if (!open.has(a.code) || items.length === 0) return null;
          return (
            <div className="border-b border-line py-1" data-testid={`dash-pst-items-${a.code}`}>
              {items.map((i) => (
                <div key={i.code} className="flex items-baseline gap-3 py-0.5 ps-5 pe-2 text-sm text-mute" data-testid={`dash-pst-item-${i.code}`}
                  title={i.reason ? t(`dash.pst.reason_${i.reason}`) : undefined}>
                  <span className="min-w-0 flex-1 truncate"><span className="tnum">{i.code}</span> {name(i)}</span>
                  <span className="tnum">{i.measured ? pct(i.progress_pct) : na()}</span>
                  <span className="tnum">{i.weight}%</span>
                  <span className="tnum">{i.applicable !== undefined ? <bdi dir="ltr">{`${i.done ?? 0} / ${i.applicable}`}</bdi> : na()}</span>
                </div>
              ))}
            </div>
          );
        }} />
    </Card>
  );
}
