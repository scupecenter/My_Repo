import { useTranslation } from "react-i18next";
import { useCurveSource, useSetCurveSource } from "@/api/dashboardSettings";
import { VersionedSelectSetting } from "./VersionedSelectSetting";

const SOURCES = ["snapshots", "tasks", "tasks_reports"] as const;
type Src = (typeof SOURCES)[number];
const asSrc = (v: string | undefined): Src => (v === "tasks" || v === "tasks_reports" ? v : "snapshots");

/** Settings, Dashboard, curve source (contract 0.15.1190): where the progress curve (planned vs actual, velocity and forecast) reads its figures: the frozen weekly snapshots (default), task data, or task data plus the Site Daily Reports (setting `dashboard.curve_source`). Typed values stay only as an override in Project Status. Own save, reason and audit row. */
export function CurveSource() {
  const { t } = useTranslation();
  const q = useCurveSource();
  const set = useSetCurveSource();
  return (
    <VersionedSelectSetting
      prefix="curve-source"
      i18nPrefix="curveSource"
      fieldLabelKey="curveSource.source"
      fieldTestidSuffix="source"
      loading={!q.data}
      queries={[q]}
      version={q.data?.version}
      value={asSrc(q.data?.source)}
      savedValue={asSrc(q.data?.source)}
      options={SOURCES}
      optionLabel={(d) => t(`curveSource.${d}`)}
      parse={asSrc}
      body={(source, reason) => ({ source, reason })}
      mutate={set.mutate}
      isPending={set.isPending}
      isError={set.isError}
      error={set.error}
    />
  );
}
