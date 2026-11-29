import { useTranslation } from "react-i18next";
import { useHealthBands } from "@/api/dashboardSettings";

export type ScoreBand = "green" | "amber" | "red";

/** The band of a 0-100 score from the Settings bands (green from, amber from, red below). No score or no bands: no band. */
export function scoreBand(score: number | null | undefined, bands?: { green: number; amber: number } | null): ScoreBand | null {
  if (score === null || score === undefined || Number.isNaN(Number(score)) || !bands) return null;
  const n = Number(score);
  return n >= bands.green ? "green" : n >= bands.amber ? "amber" : "red";
}

/**
 * A 0-100 score with its plain label (good, watch, poor) and a one-line explanation. The sibling of IndexReading for scores that are not ratios.
 * The bands are the ones saved under Settings (dashboard health bands). `compact` keeps only the label, with the explanation as the tooltip.
 */
export function ScoreReading({
  score,
  bands,
  compact = false,
  testid,
  className = "",
}: {
  score: number | null | undefined;
  /** the bands already on screen; without them the Settings bands are read */
  bands?: { green: number; amber: number } | null;
  compact?: boolean;
  testid: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const st = useHealthBands().data;
  const band = scoreBand(score, bands ?? (st ? { green: st.green, amber: st.amber } : null));
  if (band === null) return null;
  const explain = t(`scoreReading.${band}.explain`);
  const label = t(`scoreReading.${band}.label`);
  if (compact) {
    return (
      <span className={`text-xs text-mute ${className}`} title={explain} data-testid={testid} data-band={band}>
        · {label}
      </span>
    );
  }
  return (
    <span className={`inline-flex flex-col gap-0.5 ${className}`} data-testid={testid} data-band={band}>
      <b data-testid={`${testid}-label`}>{label}</b>
      <span className="text-xs text-mute" data-testid={`${testid}-explain`}>{explain}</span>
    </span>
  );
}
