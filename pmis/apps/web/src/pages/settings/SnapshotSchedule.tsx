import { useTranslation } from "react-i18next";
import {
  useSetSnapshotSchedule,
  useSnapshotSchedule,
} from "@/api/dashboardSettings";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { Select } from '@/components/Select';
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
  );
}
