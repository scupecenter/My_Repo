import { Controller } from "@nestjs/common";
import { SettingsDocumentController } from "./settings-controller";
import { PmoFeaturesService } from "../pmo-features/pmo-features.service";

/** The PMO features settings document (contract 0.15.9690): one versioned document over the pmo.features.* settings sections. */
@Controller("settings/pmo-features")
export class PmoFeaturesSettingsController extends SettingsDocumentController {
  constructor(protected readonly svc: PmoFeaturesService) {
    super();
  }
}
