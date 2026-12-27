import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { AiReaderService } from "../ai/ai-reader.service";

/** Contract 0.15.9586+0.15.9587: the one AI record read path (register record, task, document, company, warehouse item), the ai right and the kind's ai_read scope (9592) gate every call, caller RLS and masked fields applied, a hidden record answers 404; the multi-record path lists, opens and counts over the same reader, capped per call from Settings (ai.reader). */
@Controller()
export class AiReaderSettingsController {
  constructor(private readonly svc: AiReaderService) {}

  @Get("settings/ai/platform")
  async platformState(): Promise<Record<string, unknown>> {
    return this.svc.platformState();
  }

  @Put("settings/ai/platform")
  async setPlatform(@Body() body: unknown): Promise<Record<string, unknown>> {
    return this.svc.setPlatform(body);
  }

  @Post("settings/ai/platform/simulate")
  @HttpCode(200)
  async platformSimulate(@Body() body: unknown): Promise<Record<string, unknown>> {
    return this.svc.platformSimulate(body);
  }

}
