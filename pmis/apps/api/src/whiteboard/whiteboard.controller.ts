import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { WhiteboardDto, WhiteboardNoteDto, WhiteboardService, WhiteboardSettingsDto } from './whiteboard.service';

/** Contract 0.15.8043 (Whiteboards, N-096): boards of sticky notes and mind-map branches. */
@Controller()
export class WhiteboardController {
  constructor(private readonly svc: WhiteboardService) {}

  @Get('settings/whiteboard')
  async settings(@Res({ passthrough: true }) res: Response): Promise<WhiteboardSettingsDto> {
    const r = await this.svc.settings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/whiteboard')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<WhiteboardSettingsDto> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('whiteboards')
  list(): Promise<{ items: WhiteboardDto[] }> {
    return this.svc.list();
  }

  @Post('whiteboards')
  @HttpCode(201)
  create(@Body() body: unknown): Promise<WhiteboardDto> {
    return this.svc.create(body);
  }

  @Get('whiteboards/:id')
  get(@Param('id') id: string): Promise<WhiteboardDto> {
    return this.svc.get(id);
  }

  @Put('whiteboards/:id')
  rename(@Param('id') id: string, @Body() body: unknown): Promise<WhiteboardDto> {
    return this.svc.rename(id, body);
  }

  @Post('whiteboards/:id/hide')
  @HttpCode(200)
  hide(@Param('id') id: string): Promise<{ id: string; hidden: boolean }> {
    return this.svc.hide(id);
  }

  @Post('whiteboards/:id/notes')
  @HttpCode(201)
  addNote(@Param('id') id: string, @Body() body: unknown): Promise<WhiteboardNoteDto> {
    return this.svc.addNote(id, body);
  }

  @Patch('whiteboard-notes/:id')
  updateNote(@Param('id') id: string, @Body() body: unknown): Promise<WhiteboardNoteDto> {
    return this.svc.updateNote(id, body);
  }

  @Post('whiteboard-notes/:id/hide')
  @HttpCode(200)
  hideNote(@Param('id') id: string): Promise<{ id: string; hidden: boolean }> {
    return this.svc.hideNote(id);
  }
}
