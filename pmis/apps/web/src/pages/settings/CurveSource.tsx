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
    <fieldset
      className="space-y-2 rounded-md border border-line p-3"
      data-testid="curve-source"
    >
      <legend className="px-1 text-sm font-semibold">
        {t("curveSource.title")}
      </legend>
      <p className="text-xs text-mute">{t("curveSource.note")}</p>
      <p className="mono text-xs text-mute" data-testid="curve-source-version">
        {t("scopeMatch.version", { version: s.version })}
      </p>
      <label className="block text-sm">
        {t("curveSource.source")}
        <select
          className="input mt-1 w-48"
          data-testid="curve-source-source"
          value={cur}
          onChange={(e) => setDraft(asSrc(e.target.value))}
        >
          {SOURCES.map((d) => (
            <option key={d} value={d}>
              {t(`curveSource.${d}`)}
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
              { version: s.version, body: { source: cur, reason } },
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
        data-testid="curve-source-save" data-sui-save=""
        disabled={draft === null || !changed}
        onClick={() => setOpen(true)}
      >
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="curve-source-dialog"
          title={t("curveSource.title")}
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
