import { Controller, Get, Param } from "@nestjs/common";
import { AiReaderService, kindParam, type AiRecordView } from "./ai-reader.service";
import { parse } from "../common/zod";

/** Contract 0.15.9586: GET /ai/records/{kind}/{id} - the one AI record read path (register record, task, document, company, warehouse item), the ai right and the kind's ai_read scope (9592) gate it, caller RLS and masked fields applied, a hidden record answers 404. */
@Controller()
export class AiReaderController {
  constructor(private readonly svc: AiReaderService) {}

  @Get("ai/records/:kind/:id")
  async read(@Param("kind") kind: string, @Param("id") id: string): Promise<AiRecordView> {
    const k = parse(kindParam, kind);
    return this.svc.readRecord(k, id);
  }
}
