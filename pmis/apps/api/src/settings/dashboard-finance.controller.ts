import { Controller } from "@nestjs/common";
import { DashboardFinanceReadersDto, DashboardFinanceService } from "../dashboard/dashboard-finance.service";
import { VersionedSettingController } from "../platform/versioned-setting.controller";

/** Contract `settings` (0.15.206, migration 0307): GET and PUT /settings/dashboard-finance-readers. */
@Controller("settings/dashboard-finance-readers")
export class DashboardFinanceController extends VersionedSettingController<DashboardFinanceReadersDto> {
  constructor(svc: DashboardFinanceService) {
    super({ get: () => svc.get(), put: (auth, ifMatch, body) => svc.set(auth, ifMatch, body) });
  }
}
