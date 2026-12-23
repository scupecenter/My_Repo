import { Controller } from "@nestjs/common";
import { ForecastWindowService } from "../dashboard/forecast-window.service";
import { VersionedSettingController } from "../platform/versioned-setting.controller";

/** The number of weeks the dashboard forecast averages (contract tag `settings`, 0.15.431, settings review gap 4). */
@Controller("settings/dashboard/forecast-window")
export class ForecastWindowController extends VersionedSettingController<Awaited<ReturnType<ForecastWindowService["get"]>>> {
  constructor(svc: ForecastWindowService) {
    super(svc);
  }
}
