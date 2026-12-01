import { Body, Controller, Post } from "@nestjs/common";
import { AiFeaturesService } from "./ai-features.service";

/** Contract 0.15.1661+ (citations spec): the AI feature endpoints. Every answer carries the sources it read. */
@Controller()
export class AiFeaturesController {
  constructor(private readonly svc: AiFeaturesService) {}

  @Post("ai/draft-text")
  async draftText(@Body() body: unknown) {
    return this.svc.draftText(body);
  }

  @Post("ai/doc-reading")
  async docReading(@Body() body: unknown) {
    return this.svc.docReading(body);
  }

  @Post("ai/data-quality")
  async dataQuality(@Body() body: unknown) {
    return this.svc.dataQuality(body);
  }

  @Post("ai/search")
  async search(@Body() body: unknown) {
    return this.svc.search(body);
  }

  @Post("ai/summarize")
  async summarize(@Body() body: unknown) {
    return this.svc.summarize(body);
  }
}
