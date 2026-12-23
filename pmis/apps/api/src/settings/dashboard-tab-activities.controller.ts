import { Controller } from "@nestjs/common";
import { DashboardTabActivitiesService } from "../dashboard/dashboard-tab-activities.service";
import { VersionedSettingController } from "../platform/versioned-setting.controller";

/** The Project Status activities of the CW and TE dashboard tabs (contract tag `settings`, 0.15.1220). */
@Controller("settings/dashboard/tab-activities")
export class DashboardTabActivitiesController extends VersionedSettingController<Awaited<ReturnType<DashboardTabActivitiesService["get"]>>> {
  constructor(svc: DashboardTabActivitiesService) {
    super(svc);
  }
}
