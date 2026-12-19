import { useTranslation } from "react-i18next";
import {
  useSetForecastMethod,
  useForecastMethod,
} from "@/api/dashboardSettings";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { Select } from '@/components/Select';
import { useForecastMethod, useSetForecastMethod } from "@/api/dashboardSettings";
import { VersionedSelectSetting } from "./VersionedSelectSetting";

const METHODS = ["mean", "linear"] as const;
type Method = (typeof METHODS)[number];
const asMethod = (v: string | undefined): Method => (v === "linear" ? "linear" : "mean");

/**
 * Settings, Dashboard, forecast method (contract 0.15.474, phase 5): how the progress curve forecast takes the weekly pace from the saved snapshots, the mean weekly gain (default,
 * the former fixed behaviour) or a straight line fitted through the actual points (setting `dashboard.forecast_method`). Own save, reason and audit row. The forecast is drawn
 * from the saved snapshots when the card opens, so nothing stored is recomputed or rewritten.
 */
export function ForecastMethod() {
  const { t } = useTranslation();
  const q = useForecastMethod();
  const set = useSetForecastMethod();
  return (
    <VersionedSelectSetting
      prefix="forecast-method"
      i18nPrefix="forecastMethod"
      fieldLabelKey="forecastMethod.method"
      fieldTestidSuffix="method"
      loading={!q.data}
      queries={[q]}
      version={q.data?.version}
      value={asMethod(q.data?.method)}
      savedValue={(q.data?.method ?? "mean") as Method}
      options={METHODS}
      optionLabel={(d) => t(`forecastMethod.${d}`)}
      parse={asMethod}
      body={(method, reason) => ({ method, reason })}
      mutate={set.mutate}
      isPending={set.isPending}
      isError={set.isError}
      error={set.error}
    />
  );
}
