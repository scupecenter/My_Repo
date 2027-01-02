import { useTranslation } from "react-i18next";

/** FINAL-D5: the dashboard's loading shape. Grey blocks where the header, the tabs, the key numbers and the first cards will be, so the page does not jump when the data arrives. Motion stops for people who ask for less. */
export function DashboardSkeleton() {
  const { t } = useTranslation();
  const block = (h: string, w = "w-full") => <div className={`${h} ${w} rounded bg-card2 motion-safe:animate-pulse`} aria-hidden />;
  return (
    <div className="space-y-4" data-testid="dash-skeleton" data-surface="executive" role="status" aria-busy="true" aria-label={t("common.loading")}>
      <div className="space-y-2">{block("h-8", "w-56")}{block("h-4", "w-96 max-w-full")}</div>
      <div className="flex gap-2">{block("h-9", "w-28")}{block("h-9", "w-28")}{block("h-9", "w-28")}</div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i}>{block("h-24")}</div>)}
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {[0, 1].map((i) => <div key={i}>{block("h-56")}</div>)}
      </div>
      <span className="sr-only">{t("common.loading")}</span>
    </div>
  );
}
