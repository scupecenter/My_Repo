import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { WhiteboardsService } from './whiteboards.service';
import type { WhiteboardSettingsDto } from './whiteboards.service';

/** FT-37 (contract 0.15.8075): the whiteboard — a personal visual canvas. Everything here is the caller's own. */
@Controller('whiteboards')
export class WhiteboardsController {
  constructor(private readonly svc: WhiteboardsService) {}

  /** The feature switch. Read by every signed-in user; changed like the media settings (declared before :id so "settings" wins). */
  @Get('settings')
  async settingsState(@Res({ passthrough: true }) res: Response): Promise<WhiteboardSettingsDto> {
    const r = await this.svc.settings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<WhiteboardSettingsDto> {
    const r = await this.svc.setEnabled(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get()
  list() {
    return this.svc.list();
  }

  @Get(':id')
  open(@Param('id') id: string) {
    return this.svc.open(id);
  }

  @Post()
  @HttpCode(201)
  save(@Body() body: unknown) {
    return this.svc.save(body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  archive(@Param('id') id: string) {
    return this.svc.archive(id);
  }
}
