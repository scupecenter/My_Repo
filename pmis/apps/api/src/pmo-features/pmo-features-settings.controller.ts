import { Controller } from "@nestjs/common";
import { SettingsDocumentController } from "../platform/settings-controller";
import { PmoFeaturesService } from "./pmo-features.service";

/** The PMO features settings document (contract 0.15.9690): one versioned document over the pmo.features.* settings sections. */
@Controller("settings/pmo-features")
export class PmoFeaturesSettingsController extends SettingsDocumentController {
  constructor(protected readonly svc: PmoFeaturesService) {
    super();
  }
}
