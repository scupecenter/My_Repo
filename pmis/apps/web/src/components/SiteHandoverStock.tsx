import { useTranslation } from "react-i18next";
import { useHandoverClosing } from "@/api/handoverClose";

const TONE: Record<string, string> = { closed: "bg-doneBg text-doneInk", surplus: "bg-waitBg text-waitInk", shortfall: "bg-lateBg text-lateInk", no_usage: "bg-openBg text-openInk" };

/** Stock of a site at handover (contract 0.15.3640, G-16): issued, returned, used and the variance per item. Nothing while the switch is off or nothing was issued to the site. */
export function SiteHandoverStock({ siteId }: { siteId: string }) {
  const { t } = useTranslation();
  const q = useHandoverClosing(siteId);
  const items = q.data?.enabled ? q.data.items : [];
  if (items.length === 0) return null;
  return (
    <section className="my-3 rounded-lg border border-line p-3" data-testid="site-handover-stock" aria-label={t("handoverClose.site_title")}>
      <h2 className="mb-2 text-sm font-semibold">{t("handoverClose.site_title")}</h2>
      <ul className="space-y-1">
        {items.map((i) => (
          <li key={i.item_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid={`site-handover-stock-${i.item_code}`} data-state={i.state}>
            <b className="mono">{i.item_code}</b>
            <span>{i.item_name}</span>
            <span className="mono">{t("handoverClose.net")}: {i.net} {i.unit}</span>
            {i.used != null && <span className="mono">{t("handoverClose.used")}: {i.used}</span>}
            {i.variance != null && <span className="mono">{t("handoverClose.variance")}: {i.variance}</span>}
            <span className={`chip ${TONE[i.state] ?? ""}`}>{t(`handoverClose.state_${i.state}`)}</span>
          </li>))}
      </ul>
    </section>
  );
}
