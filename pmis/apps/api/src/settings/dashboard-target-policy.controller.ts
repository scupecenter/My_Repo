import { Controller } from "@nestjs/common";
import { DashboardTargetPolicyDto, DashboardTargetPolicyService } from "../dashboard/dashboard-target-policy.service";
import { VersionedSettingController } from "../platform/versioned-setting.controller";

/** Contract `settings` (0.15.367, migration 0524): GET and PUT /settings/dashboard-target-policy. */
@Controller("settings/dashboard-target-policy")
export class DashboardTargetPolicyController extends VersionedSettingController<DashboardTargetPolicyDto> {
  constructor(svc: DashboardTargetPolicyService) {
    super({ get: () => svc.get(), put: (auth, ifMatch, body) => svc.set(auth, ifMatch, body) });
  }
}
