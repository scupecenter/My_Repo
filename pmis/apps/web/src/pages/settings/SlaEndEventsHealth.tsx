import { useTranslation } from "react-i18next";
import { useSlaEndEventsHealth } from "@/api/settings";

/** Gap 30: one line per SLA end event, saying whether it still resolves to a live field. Read only; a problem is shown in red with what it means. */
export function SlaEndEventsHealth() {
  const { t } = useTranslation();
  const q = useSlaEndEventsHealth();
  if (!q.data) return null;
  const bad = q.data.items.filter((x) => x.state !== "ok");
  return (
    <section className="card space-y-2 p-4" data-testid="sla-end-health">
      <div>
        <h2 className="font-bold">{t("slaEnd.title")}</h2>
        <p className="text-sm text-mute">{bad.length === 0 ? t("slaEnd.all_ok") : t("slaEnd.some_bad", { count: bad.length })}</p>
      </div>
      <ul className="divide-y divide-line text-sm">
        {q.data.items.map((x) => (
          <li key={x.ref} className="flex flex-wrap items-center justify-between gap-2 py-1" data-testid={`sla-end-${x.ref}`}>
            <span dir="ltr" className="font-mono">{x.ref}</span>
            <span className="text-mute">{t("slaEnd.used", { rules: x.rules, rows: x.rule_set_rows })}</span>
            <span data-testid={`sla-end-state-${x.ref}`} className={x.state === "ok" ? "text-mute" : "font-semibold text-lateInk"}>{t(`slaEnd.state_${x.state}`)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
