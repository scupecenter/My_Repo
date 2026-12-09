import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { RecordTemplatesService } from './record-templates.service';
import type { GalleryStateDto } from './record-templates.service';

/** Personal record templates (contract 0.15.621). Everything here is the caller's own. */
@Controller('record-templates')
export class RecordTemplatesController {
  constructor(private readonly svc: RecordTemplatesService) {}

  @Get()
  list(@Query() q: Record<string, unknown>) {
    return this.svc.list(q);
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

  /** FT-40 (0.15.8074): the template gallery — shared starter record templates. Read by every signed-in user; changed like the media settings. */
  @Get('gallery')
  async gallery(@Res({ passthrough: true }) res: Response): Promise<GalleryStateDto> {
    const r = await this.svc.gallery();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('gallery')
  async setGallery(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<GalleryStateDto> {
    const r = await this.svc.setGallery(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
