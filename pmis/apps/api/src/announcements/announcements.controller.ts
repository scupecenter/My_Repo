import { ExportAction } from '../security/export-lock';
import {Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Req, Res} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { AllowIncomplete, Auth } from '../auth/decorators';
import { downloadHeaders } from '../documents/naming';
import { IdempotencyService } from '../db/idempotency.service';
import {
  AnnouncementDetailDto, AnnouncementResponseDto, AnnouncementSummaryDto, AnnouncementsService, PendingAnnouncementDto,
} from './announcements.service';

@Controller('announcements')
export class AnnouncementsController {
  constructor(private readonly announcements: AnnouncementsService, private readonly idem: IdempotencyService) {}

  @Post()
  @HttpCode(201)
  send(@Auth() auth: AuthContext, @Headers('idempotency-key') key: string | undefined, @Body() body: unknown): Promise<AnnouncementSummaryDto> {
    // Item 34: a retried send with the same Idempotency-Key replays the first
    // announcement instead of broadcasting a duplicate; no key = unchanged.
    return this.idem.run(auth.user.id, 'sendAnnouncement', key, body ?? null, () => this.announcements.send(body));
  }

  @Get()
  list(@Query() query: Record<string, unknown>) {
    return this.announcements.list(query);
  }

  @Get(':id')
  get(@Param('id') id: string): Promise<AnnouncementDetailDto> {
    return this.announcements.get(id);
  }

  @Get(':id/responses')
  responses(@Param('id') id: string, @Query() query: Record<string, unknown>): Promise<{ items: AnnouncementResponseDto[] }> {
    return this.announcements.responses(id, query);
  }

  @ExportAction()
  @Get(':id/responses/export')
  async export(@Auth() auth: AuthContext, @Param('id') id: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { file, name } = await this.announcements.exportCsv(auth, id, req.id);
    downloadHeaders(res, { name, contentType: 'text/csv; charset=utf-8' });
    return file;
  }

  /** The blocking pop-up must work for a pending or must-change account too. */
  @AllowIncomplete()
  @Post(':id/respond')
  @HttpCode(204)
  async respond(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    await this.announcements.respond(auth, id, body);
  }
}

@Controller('me/announcements')
export class MeAnnouncementsController {
  constructor(private readonly announcements: AnnouncementsService) {}

  @AllowIncomplete()
  @Get('pending')
  pending(@Auth() auth: AuthContext): Promise<{ items: PendingAnnouncementDto[] }> {
    return this.announcements.pending(auth);
  }
}
