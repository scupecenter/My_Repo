import { Body, Controller, HttpCode, Post } from "@nestjs/common";
import { ExternalCall } from '../common/decorators';
import { AiFeaturesService } from "./ai-features.service";

/** Contract 0.15.1661+ (citations spec): the AI feature endpoints. Every answer carries the sources it read. */
@Controller()
export class AiFeaturesController {
  constructor(private readonly svc: AiFeaturesService) {}

  @ExternalCall()
  @Post("ai/draft-text")
  @HttpCode(200)
  async draftText(@Body() body: unknown) {
    return this.svc.draftText(body);
  }

  @ExternalCall()
  @Post("ai/doc-reading")
  @HttpCode(200)
  async docReading(@Body() body: unknown) {
    return this.svc.docReading(body);
  }

  @ExternalCall()
  @Post("ai/data-quality")
  @HttpCode(200)
  async dataQuality(@Body() body: unknown) {
    return this.svc.dataQuality(body);
  }

  @ExternalCall()
  @Post("ai/search")
  @HttpCode(200)
  async search(@Body() body: unknown) {
    return this.svc.search(body);
  }

  @ExternalCall()
  @Post("ai/summarize")
  @HttpCode(200)
  async summarize(@Body() body: unknown) {
    return this.svc.summarize(body);
  }
}
