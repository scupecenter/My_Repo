import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { Day0BlueprintsService } from './day0-blueprints.service';

/** Settings > Client Setup > Day-0 wizard (contract 0.15.99980, migration 99980). Admin only. */
@Controller('settings/client-setup/day0')
export class Day0WizardController {
  constructor(private readonly svc: Day0BlueprintsService) {}

  @Get('settings')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getDay0Settings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings')
  async putSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putDay0Settings(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get()
  get() {
    return this.svc.getDay0();
  }

  @Post('steps')
  @HttpCode(200)
  recordStep(@Body() body: unknown) {
    return this.svc.recordStep(body);
  }

  @Post('completion')
  @HttpCode(200)
  complete(@Body() body: unknown) {
    return this.svc.completeDay0(body);
  }
}

/** Settings > Alerts > Sector blueprints (contract 0.15.99980, migration 99980). Admin only, off by default. */
@Controller('settings/automation-blueprints')
export class SectorBlueprintsController {
  constructor(private readonly svc: Day0BlueprintsService) {}

  @Get('settings')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getBlueprintSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings')
  async putSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putBlueprintSettings(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get()
  list() {
    return this.svc.listBlueprints();
  }

  @Post('previews')
  @HttpCode(200)
  preview(@Body() body: unknown) {
    return this.svc.previewBlueprint(body);
  }

  @Post('instances')
  apply(@Body() body: unknown) {
    return this.svc.applyBlueprint(body);
  }

  @Post('instances/:id/activation')
  @HttpCode(200)
  enable(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.instanceAction(id, 'enable', body);
  }

  @Post('instances/:id/deactivation')
  @HttpCode(200)
  disable(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.instanceAction(id, 'disable', body);
  }

  @Post('instances/:id/deletion')
  @HttpCode(200)
  delete(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.instanceAction(id, 'delete', body);
  }
}
