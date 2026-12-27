import { Body, Controller, HttpCode, Post } from "@nestjs/common";
import { AiService } from "./ai.service";

/** The non-settings AI door kept in ai/. The /settings/ai/* routes (contract 0.15.1661 and the item-81 registry81/review routes) live in settings/ai-settings.controller.ts, where the settings-controller confinement gate requires them. */
@Controller()
export class AiController {
  constructor(private readonly svc: AiService) {}

  @Post("ai/feedback")
  @HttpCode(200)
  async feedback(@Body() body: unknown) {
    return this.svc.feedback(body);
  }

}
