import { useTranslation } from "react-i18next";

/**
 * Item 10: a small trend line next to a key number (the last weekly points of the overall progress, `GET /dashboard/sparklines`). Drawn as one SVG
 * polyline (no chart bundle for 8 tiny marks); the title is the text alternative; the number next to it stays the source. Fewer than two points draw nothing.
 */
export function Sparkline({ points, testid, width = 72, height = 22 }: { points: { date: string; actual_pct: number }[] | undefined; testid: string; width?: number; height?: number }) {
  const { t } = useTranslation();
  if (!points || points.length < 2) return null;
  const v = points.map((p) => p.actual_pct);
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const span = hi - lo || 1;
  const x = (i: number) => 1 + (i * (width - 2)) / (points.length - 1);
  const y = (n: number) => height - 2 - ((n - lo) / span) * (height - 4);
  const d = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)} ${y(p.actual_pct).toFixed(1)}`).join(" ");
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const label = t("dash.spark.label", { n: points.length, from: first.actual_pct.toFixed(1), to: last.actual_pct.toFixed(1) });
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} data-testid={testid} className="shrink-0 text-accent" style={{ direction: "ltr" }}>
      <title>{label}</title>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(points.length - 1)} cy={y(last.actual_pct)} r="2" fill="currentColor" />
    </svg>
  );
}
