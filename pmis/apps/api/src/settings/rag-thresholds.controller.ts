import { Controller } from "@nestjs/common";
import { VersionedSettingController } from "../dashboard/versioned-setting.controller";
import { RagThresholdsService } from "./rag-thresholds.service";

/** Settings > RAG thresholds (contract tag `settings`, 0.15.4918, ENG-19): the one home of every red/amber/green threshold. */
@Controller("settings/rag-thresholds")
export class RagThresholdsController extends VersionedSettingController<Awaited<ReturnType<RagThresholdsService["get"]>>> {
  constructor(svc: RagThresholdsService) {
    super(svc);
  }
}
