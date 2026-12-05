import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { BaselinesService } from './baselines.service';

/** Baseline writer (contract tag `settings`, migration 8024): list, create a draft from the proposal, approve a draft. System Admin or a `baseline` delegate for all regions. */
@Controller('baselines')
export class BaselinesController {
  constructor(private readonly svc: BaselinesService) {}

  @Get()
  list() {
    return this.svc.list();
  }

  @Post()
  @HttpCode(201)
  createDraft(@Body() body: unknown) {
    return this.svc.createDraft(body);
  }

  @Get(':id')
  one(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.svc.one(id);
  }

  @Put(':id/entries')
  saveEntry(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.svc.saveEntry(id, body);
  }

  @Post(':id/approve')
  @HttpCode(200)
  approve(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.svc.approve(id, body);
  }
}
