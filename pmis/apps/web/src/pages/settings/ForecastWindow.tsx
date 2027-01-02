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
    <fieldset
      className="space-y-2 rounded-md border border-line p-3"
      data-testid="forecast-window"
    >
      <legend className="px-1 text-sm font-semibold">
        {t("forecastWindow.title")}
      </legend>
      <p className="text-xs text-mute">{t("forecastWindow.note")}</p>
      <p className="mono text-xs text-mute" data-testid="forecast-window-version">
        {t("scopeMatch.version", { version: s.version })}
      </p>
      <label className="block text-sm">
        {t("forecastWindow.weeks")}
        <select
          className="input mt-1 w-48"
          data-testid="forecast-window-weeks"
          value={cur}
          onChange={(e) => setDraft(Number(e.target.value))}
        >
          {WEEKS.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </label>
      <UnsavedGuard
        scope="settings"
        dirty={draft !== null && changed}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate(
              { version: s.version, body: { weeks: cur, reason } },
              {
                onSuccess: () => {
                  setDraft(null);
                  res(true);
                },
                onError: () => res(false),
              },
            ),
          )
        }
      />
      <button
        className="btn btn-accent"
        data-testid="forecast-window-save" data-sui-save=""
        disabled={draft === null || !changed}
        onClick={() => setOpen(true)}
      >
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="forecast-window-dialog"
          title={t("forecastWindow.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
                  toast(t("settings.audited"));
                  setOpen(false);
            )
          }
        />
      )}
    </fieldset>
  );
}
