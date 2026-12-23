import { Controller } from "@nestjs/common";
import { DashboardSiteComplexityService } from "../dashboard/dashboard-site-complexity.service";
import { VersionedSettingController } from "../platform/versioned-setting.controller";

/** The Settings switch of the site-complexity weighting (contract tag `settings`, 0.15.4682). */
@Controller("settings/dashboard/site-complexity-weighting")
export class DashboardSiteComplexityController extends VersionedSettingController<Awaited<ReturnType<DashboardSiteComplexityService["get"]>>> {
  constructor(svc: DashboardSiteComplexityService) {
    super(svc);
  }
}
