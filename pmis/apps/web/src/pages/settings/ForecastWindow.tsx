import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useSetForecastWindow,
  useForecastWindow,
} from "@/api/dashboardSettings";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { Select } from '@/components/Select';
import { useForecastWindow, useSetForecastWindow } from "@/api/dashboardSettings";
import { VersionedSelectSetting } from "./VersionedSelectSetting";

const WEEKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

/**
 * Settings, Dashboard, forecast window (contract 0.15.431, settings review gap 4): how many of the last real weeks the progress curve forecast averages the weekly gain over
 * (setting `dashboard.forecast_window_weeks`, 2 to 12, default 4, the value that was fixed in the web code). Own save, reason and audit row. The forecast is drawn from the
 * saved snapshots when the card opens, so nothing stored is recomputed or rewritten.
 */
export function ForecastWindow() {
  const q = useForecastWindow();
  const set = useSetForecastWindow();
  return (
    <VersionedSelectSetting
      prefix="forecast-window"
      i18nPrefix="forecastWindow"
      fieldLabelKey="forecastWindow.weeks"
      fieldTestidSuffix="weeks"
      loading={!q.data}
      queries={[q]}
      version={q.data?.version}
      value={q.data?.weeks ?? WEEKS[0]!}
      savedValue={q.data?.weeks ?? WEEKS[0]!}
      options={WEEKS}
      optionLabel={(d) => String(d)}
      parse={Number}
      body={(weeks, reason) => ({ weeks, reason })}
      mutate={set.mutate}
      isPending={set.isPending}
      isError={set.isError}
      error={set.error}
    />
  );
}
