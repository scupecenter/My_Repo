import { Controller } from "@nestjs/common";
import { CurveSourceService } from "../dashboard/curve-source.service";
import { VersionedSettingController } from "../platform/versioned-setting.controller";

/** Where the progress curve reads its figures (contract tag `settings`, 0.15.1190). */
@Controller("settings/dashboard/curve-source")
export class CurveSourceController extends VersionedSettingController<Awaited<ReturnType<CurveSourceService["get"]>>> {
  constructor(svc: CurveSourceService) {
    super(svc);
  }
}
