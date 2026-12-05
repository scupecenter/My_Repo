import { useTranslation } from "react-i18next";
import type { DelayRiskSite } from "@/api/delayRisk";
import { RAG_TONE, type RagTone } from "@/lib/rag";
import { Tip } from "./Tip";

/**
 * The delay risk score of a site as a coloured chip (N-137). The server sends the band; the colour comes from the unified RAG engine (lib/rag RAG_TONE). The tip lists the four parts so every point can be traced.
 */
export function riskTip(
  t: (k: string, o?: Record<string, unknown>) => string,
  r: DelayRiskSite,
): string {
  return r.parts
    .filter((p) => p.points > 0)
    .map((p) => t("delayRisk.part", { rule: t(`delayRisk.rule.${p.code}`), count: p.count, days: p.threshold_days, points: p.points }))
    .join("\n") || t("delayRisk.none");
}

export function DelayRiskChip({ risk, testid }: { risk: DelayRiskSite | undefined; testid?: string }) {
  const { t } = useTranslation();
  if (!risk) return <span className="text-mute">-</span>;
  const tone = risk.band as RagTone;
  return (
    <Tip text={riskTip(t, risk)}>
      <span
        data-testid={testid}
        data-band={risk.band}
        className={`inline-flex min-w-9 items-center justify-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${RAG_TONE[tone]}`}
      >
        <span className="mono">{risk.score}</span>
        <span className="sr-only">{t(`delayRisk.band.${risk.band}`)}</span>
      </span>
    </Tip>
  );
}
