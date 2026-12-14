import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { z } from "zod";
import { AiReaderService, kindParam, type AiRecordAggregate, type AiRecordList, type AiRecordOpenResult, type AiRecordView } from "./ai-reader.service";
import { parse } from "../common/zod";

const listBody = z.object({
  kind: kindParam,
  q: z.string().max(200).optional(),
  cursor: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(10000).optional(),
});

const openBody = z.object({
  items: z.array(z.object({ kind: kindParam, id: z.string().max(64) })).min(1).max(10000),
});

const aggregateBody = z.object({
  kind: kindParam,
  q: z.string().max(200).optional(),
});

/** Contract 0.15.9586+0.15.9587: the one AI record read path (register record, task, document, company, warehouse item), the ai right and the kind's ai_read scope (9592) gate every call, caller RLS and masked fields applied, a hidden record answers 404; the multi-record path lists, opens and counts over the same reader, capped per call from Settings (ai.reader). */
@Controller()
export class AiReaderController {
  constructor(private readonly svc: AiReaderService) {}

  @Get("ai/records/:kind/:id")
  async read(@Param("kind") kind: string, @Param("id") id: string): Promise<AiRecordView> {
    const k = parse(kindParam, kind);
    return this.svc.readRecord(k, id);
  }

  @Post("ai/records/list")
  @HttpCode(200)
  async list(@Body() body: unknown): Promise<AiRecordList> {
    const b = parse(listBody, body);
    return this.svc.listRecords(b.kind, b.q, b.cursor, b.limit);
  }

  @Post("ai/records/open")
  @HttpCode(200)
  async open(@Body() body: unknown): Promise<AiRecordOpenResult> {
    const b = parse(openBody, body);
    return this.svc.openRecords(b.items);
  }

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

  @Post("ai/records/aggregate")
  @HttpCode(200)
  async aggregate(@Body() body: unknown): Promise<AiRecordAggregate> {
    const b = parse(aggregateBody, body);
    return this.svc.aggregateRecords(b.kind, b.q);
  }
}
