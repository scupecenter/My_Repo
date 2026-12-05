import { useTranslation } from "react-i18next";
import { useHealthBands, useIndexTexts } from "@/api/dashboardSettings";

export type ScoreBand = "green" | "amber" | "red";

/** The text of a band: the wording saved in Settings (dashboard.index_texts, key score.<band>.label or .explain) when there is one, else the built-in text. */
export function scoreText(band: ScoreBand, part: "label" | "explain", typed: Record<string, string> | undefined, builtIn: string): string {
  const v = typed?.[`score.${band}.${part}`];
  return v && v.trim() ? v.trim() : builtIn;
}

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
  const { t, i18n } = useTranslation();
  const st = useHealthBands().data;
  const it = useIndexTexts().data;
  const typed = it ? (i18n.language?.startsWith("ar") ? it.texts_ar : it.texts_en) : undefined;
  const band = scoreBand(score, bands ?? (st ? { green: st.green, amber: st.amber } : null));
  if (band === null) return null;
  const explain = scoreText(band, "explain", typed, t(`scoreReading.${band}.explain`));
  const label = scoreText(band, "label", typed, t(`scoreReading.${band}.label`));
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
