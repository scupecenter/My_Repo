import { Body, Controller, Get, Headers, HttpCode, Post, Put, Query } from '@nestjs/common';
import { Public } from '../auth/decorators';
import { VoipService } from './voip.service';

/**
 * M6 (migration 2210): click-to-call, the call log and the PBX CDR import. The session guard is global; the database
 * doors own the rights (the caller reads their own rows, a System Admin alone flips the module and the webhook).
 * POST /integrations/cdr is the one public door: the PBX posts its bearer token, and the door of 2210 checks the hash.
 */
@Controller()
export class VoipController {
  constructor(private readonly svc: VoipService) {}

  @Get('voip/module')
  module() {
    return this.svc.module();
  }

  @Put('voip/module')
  setModule(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.setModule(ifMatch, body);
  }

  @Get('voip/cdr')
  cdr() {
    return this.svc.cdr();
  }

  @Put('voip/cdr')
  setCdr(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.setCdr(ifMatch, body);
  }

  @Post('voip/cdr/token')
  @HttpCode(200)
  regenToken(@Body() body: unknown) {
    return this.svc.regenToken(body);
  }

  @Get('voip/calls')
  calls(@Query() q: Record<string, unknown>) {
    return this.svc.calls(q);
  }

  @Post('voip/calls')
  @HttpCode(201)
  addCall(@Body() body: unknown) {
    return this.svc.addCall(body);
  }

  @Public()
  @Post('integrations/cdr')
  @HttpCode(200)
  cdrImport(@Body() body: unknown) {
    return this.svc.cdrImport(body);
  }
}
