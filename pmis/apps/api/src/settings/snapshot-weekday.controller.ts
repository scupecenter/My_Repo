import { Controller } from "@nestjs/common";
import { SnapshotWeekdayService } from "../dashboard/snapshot-weekday.service";
import { VersionedSettingController } from "../platform/versioned-setting.controller";

/** The weekday of the weekly dashboard snapshot (contract tag `settings`, 0.15.430, settings review gap 3). */
@Controller("settings/dashboard/snapshot-schedule")
export class SnapshotWeekdayController extends VersionedSettingController<Awaited<ReturnType<SnapshotWeekdayService["get"]>>> {
  constructor(svc: SnapshotWeekdayService) {
    super(svc);
  }
}
