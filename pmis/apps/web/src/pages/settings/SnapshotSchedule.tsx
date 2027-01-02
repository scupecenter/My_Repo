import { useTranslation } from "react-i18next";
import { useSetSnapshotSchedule, useSnapshotSchedule } from "@/api/dashboardSettings";
import { VersionedSelectSetting } from "./VersionedSelectSetting";

const DAYS = [0, 1, 2, 3, 4, 5, 6];

/**
 * Settings, Dashboard, weekly snapshot day (contract 0.15.430, settings review gap 3): the weekday on which the nightly job takes the weekly dashboard snapshot
 * (setting `dashboard.snapshot_weekday`; 0 = Sunday ... 6 = Saturday, Tripoli dates). The month-end snapshot has no setting. `dashboard.snapshot_every_days` is
 * not shown: it has been unused since migration 0046, so a field for it would change nothing. Own save, reason and audit row. A change applies from the next
 * snapshot and never moves a stored one.
 */
export function SnapshotSchedule() {
  const { t } = useTranslation();
  const q = useSnapshotSchedule();
  const set = useSetSnapshotSchedule();
  return (
    <VersionedSelectSetting
      prefix="snapshot-schedule"
      i18nPrefix="snapshotSchedule"
      fieldLabelKey="snapshotSchedule.weekday"
      fieldTestidSuffix="weekday"
      loading={!q.data}
      queries={[q]}
      version={q.data?.version}
      value={q.data?.weekday ?? 0}
      savedValue={q.data?.weekday ?? 0}
      options={DAYS}
      optionLabel={(d) => t(`weekday.${d}`)}
      parse={Number}
      body={(weekday, reason) => ({ weekday, reason })}
      mutate={set.mutate}
      isPending={set.isPending}
      isError={set.isError}
      error={set.error}
    />
    <fieldset
      className="space-y-2 rounded-md border border-line p-3"
      data-testid="snapshot-schedule"
    >
      <legend className="px-1 text-sm font-semibold">
        {t("snapshotSchedule.title")}
      </legend>
      <p className="text-xs text-mute">{t("snapshotSchedule.note")}</p>
      <p className="mono text-xs text-mute" data-testid="snapshot-schedule-version">
        {t("scopeMatch.version", { version: s.version })}
      </p>
      <label className="block text-sm">
        {t("snapshotSchedule.weekday")}
        <select
          className="input mt-1 w-48"
          data-testid="snapshot-schedule-weekday"
          value={cur}
          onChange={(e) => setDraft(Number(e.target.value))}
        >
          {DAYS.map((d) => (
            <option key={d} value={d}>
              {t(`weekday.${d}`)}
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
              { version: s.version, body: { weekday: cur, reason } },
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
        data-testid="snapshot-schedule-save" data-sui-save=""
        disabled={draft === null || !changed}
        onClick={() => setOpen(true)}
      >
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="snapshot-schedule-dialog"
          title={t("snapshotSchedule.title")}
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
