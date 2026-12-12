import { Body, Controller, Delete, Get, Header, Headers, HttpCode, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { AgileService } from './agile.service';

/** FT-28/FT-29/FT-30 (migration 4285): sprints, the backlog, agile reports and cumulative flow. */
@Controller('agile')
export class AgileController {
  constructor(private readonly svc: AgileService) {}

  @Get('sprints')
  @Header('Cache-Control', 'no-store')
  list(@Query() q: Record<string, unknown>) { return this.svc.list(q); }

  @Post('sprints')
  create(@Body() body: unknown) { return this.svc.create(body); }

  @Get('backlog')
  @Header('Cache-Control', 'no-store')
  backlog(@Query() q: Record<string, unknown>) { return this.svc.backlog(q); }

  @Get('velocity')
  @Header('Cache-Control', 'no-store')
  velocity(@Query() q: Record<string, unknown>) { return this.svc.velocity(q); }

  @Get('sprints/:id')
  @Header('Cache-Control', 'no-store')
  detail(@Param('id') id: string) { return this.svc.detail(id); }

  @Patch('sprints/:id')
  update(@Param('id') id: string, @Body() body: unknown) { return this.svc.update(id, body); }

  @Post('sprints/:id/transition')
  @HttpCode(200)
  transition(@Param('id') id: string, @Body() body: unknown) { return this.svc.transition(id, body); }

  @Post('sprints/:id/items')
  addItem(@Param('id') id: string, @Body() body: unknown) { return this.svc.addItem(id, body); }

  @Patch('sprint-items/:itemId')
  setItem(@Param('itemId') itemId: string, @Body() body: unknown) { return this.svc.setItem(itemId, body); }

  @Delete('sprint-items/:itemId')
  removeItem(@Param('itemId') itemId: string, @Body() body: unknown) { return this.svc.removeItem(itemId, body); }

  @Get('sprints/:id/report')
  @Header('Cache-Control', 'no-store')
  report(@Param('id') id: string) { return this.svc.report(id); }

  @Get('sprints/:id/series')
  @Header('Cache-Control', 'no-store')
  series(@Param('id') id: string) { return this.svc.series(id); }

  // --- Hybrid delivery (9926) ---
  @Get('hybrid/settings')
  hybridSettings() { return this.svc.hybridSettings(); }

  @Put('hybrid/settings')
  saveHybridSettings(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveHybridSettings(auth, body); }

  @Get('delivery-modes')
  deliveryModes() { return this.svc.deliveryModes(); }

  @Post('delivery-modes')
  @HttpCode(200)
  saveDeliveryMode(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveDeliveryMode(auth, body); }

}

/** The sprint settings (Settings): enabled, lengths, scope change after start, velocity window. */
@Controller('settings/agile')
export class AgileSettingsController {
  constructor(private readonly svc: AgileService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settings();
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  @Put()
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }
}
