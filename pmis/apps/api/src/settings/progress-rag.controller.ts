import { Controller } from "@nestjs/common";
import { ProgressRagService } from "../dashboard/progress-rag.service";
import { VersionedSettingController } from "../platform/versioned-setting.controller";

/** The green and amber thresholds of the progress figures (contract tag `settings`, 0.15.432, settings review gap 5). */
@Controller("settings/dashboard/progress-rag")
export class ProgressRagController extends VersionedSettingController<Awaited<ReturnType<ProgressRagService["get"]>>> {
  constructor(svc: ProgressRagService) {
    super(svc);
  }
}
