import { Controller } from "@nestjs/common";
import { SettingsDocumentController } from "./settings-controller";
import { PmoFoundationService } from "../pmo-foundation/pmo-foundation.service";

/** The PMO settings document (contract 0.15.9643): one versioned document over the pmo.* settings sections. */
@Controller("settings/pmo")
export class PmoSettingsController extends SettingsDocumentController {
  constructor(protected readonly svc: PmoFoundationService) {
    super();
  }
}
