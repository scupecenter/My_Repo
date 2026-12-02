import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useDelayRiskList } from "@/api/delayRisk";
import { DelayRiskChip } from "@/components/DelayRiskChip";
import { RAG_CLASS } from "@/lib/progressRag";
import { Card } from "./dashboardBits";

/** N-137: the delay risk card of the dashboard: the sites per band and the ten highest. Not drawn while the switch is off. */
export function DelayRiskCard() {
  const { t } = useTranslation();
  const q = useDelayRiskList({ limit: 10 });
  const d = q.data;
  if (!d || !d.enabled) return null;
  return (
    <Card title={t("delayRisk.card_title")} testid="dash-delay-risk">
      <ul className="mb-3 flex flex-wrap gap-2" data-testid="dash-delay-risk-summary">
        {(["red", "amber", "green"] as const).map((b) => (
          <li key={b} className={`rounded-md px-3 py-1 text-sm ${RAG_CLASS[b]}`} data-testid={`dash-delay-risk-${b}`}>
            <span className="mono font-bold">{d.summary[b]}</span> {t(`delayRisk.band.${b}`)}
          </li>
        ))}
      </ul>
      {d.items.length === 0 ? (
        <p className="text-mute">{t("delayRisk.empty")}</p>
      ) : (
        <ol className="space-y-1 text-sm" data-testid="dash-delay-risk-top">
          {d.items.map((r) => (
            <li key={r.site_id} className="flex items-center justify-between gap-3">
              <Link className="mono truncate underline-offset-2 hover:underline" to={`/sites/${r.site_id}`}>
                {r.site_code}
              </Link>
              <DelayRiskChip risk={r} testid={`dash-delay-risk-chip-${r.site_code}`} />
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
