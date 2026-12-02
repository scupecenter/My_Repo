import { useTranslation } from "react-i18next";
import { useWarrantyPacCounters } from "@/api/warrantyPac";

const TONE: Record<string, string> = { active: "bg-doneBg text-doneInk", expiring: "bg-waitBg text-waitInk", expired: "bg-lateBg text-lateInk", closed: "bg-openBg text-openInk", no_months: "bg-waitBg text-waitInk" };

/** The warranty counters of a site (contract 0.15.3610, G-13): start on the PAC date, months, end, status, and where the dates came from. Nothing while the switch is off or the caller has no view. */
export function SiteWarranty({ siteId }: { siteId: string }) {
  const { t } = useTranslation();
  const q = useWarrantyPacCounters(siteId);
  const items = q.data?.enabled ? q.data.items : [];
  if (items.length === 0) return null;
  return (
    <section className="my-3 rounded-lg border border-line p-3" data-testid="site-warranty" aria-label={t("warrantyPac.site_title")}>
      <h2 className="mb-2 text-sm font-semibold">{t("warrantyPac.site_title")}</h2>
      <ul className="space-y-2">
        {items.map((i) => (
          <li key={`${i.kind}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid={`site-warranty-${i.kind}`} data-status={i.status}>
            <b>{i.kind}</b>
            <span className={`chip ${TONE[i.status] ?? ""}`}>{t(`warrantyPac.status_${i.status}`)}</span>
            {i.start_date && <span className="mono">{t("warrantyPac.start")}: {i.start_date}</span>}
            {i.months != null && <span className="mono">{t("warrantyPac.months", { count: i.months })}</span>}
            {i.end_date && <span className="mono">{t("warrantyPac.end")}: {i.end_date}</span>}
            {i.days_left != null && i.status !== "closed" && <span className="mono">{t("warrantyPac.days_left", { count: i.days_left })}</span>}
            <span className="text-xs text-mute">{i.source === "record" ? (i.differs ? t("warrantyPac.src_record_differs", { date: i.pac_date ?? "" }) : t("warrantyPac.src_record")) : t("warrantyPac.src_pac", { task: i.pac_task })}</span>
          </li>))}
      </ul>
    </section>
  );
}
