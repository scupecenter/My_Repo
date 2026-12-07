import { Body, Controller, Get, Headers, HttpCode, Post, Put } from '@nestjs/common';
import { RetentionService } from './retention.service';

/** GAP2-18 (migration 8931): record retention, prepare-only (never deletes). */
@Controller()
export class RetentionController {
  constructor(private readonly svc: RetentionService) {}

  @Get('retention/settings')
  settings() { return this.svc.getSettings(); }

  @Put('retention/settings')
  putSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.putSettings(ifMatch, body);
  }

  @Get('retention/rules')
  rules() { return this.svc.rules(); }

  @Post('retention/rules')
  @HttpCode(200)
  saveRule(@Body() body: unknown) { return this.svc.saveRule(body); }

  @Post('retention/dry-run')
  @HttpCode(200)
  dryRun(@Body() body: unknown) { return this.svc.dryRun(body); }

  @Get('retention/runs')
  runs() { return this.svc.runs(); }

  @Post('retention/confirm')
  @HttpCode(200)
  confirm(@Body() body: unknown) { return this.svc.confirm(body); }
}
