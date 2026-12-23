import { Controller } from "@nestjs/common";
import { ForecastMethodService } from "../dashboard/forecast-method.service";
import { VersionedSettingController } from "../platform/versioned-setting.controller";

/** The method of the dashboard forecast (contract tag `settings`, 0.15.474, phase 5). */
@Controller("settings/dashboard/forecast-method")
export class ForecastMethodController extends VersionedSettingController<Awaited<ReturnType<ForecastMethodService["get"]>>> {
  constructor(svc: ForecastMethodService) {
    super(svc);
  }
}
