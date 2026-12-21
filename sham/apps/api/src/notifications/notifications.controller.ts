import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { NotificationsService } from './notifications.service';

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly svc: NotificationsService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.list(auth, q);
  }

  @Post('conflict-resolution')
  @HttpCode(200)
  conflictResolution(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.conflictResolution(auth, body);
  }

  /** PMI/PRINCE2 communications (12112): plan is dry, dispatch goes through the centralized unit. */
  @Post('pmi-communications/plan')
  @HttpCode(200)
  pmiCommunicationsPlan(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.pmiCommunications(auth, body, false);
  }

  /** INIT-04: assess the initiation Communications/Stakeholder plan (dry). */
  @Post('initiation-communications/assess')
  @HttpCode(200)
  initiationCommunicationsAssess(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.initiationCommunicationsAssess(auth, body);
  }

  /** INIT-AI persisted (12224): save a governed draft; human review/approve doors. */
  @Post('initiation-communications/ai-drafts')
  @HttpCode(200)
  initiationCommunicationsDraftCreate(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.initiationCommunicationsDraftCreate(auth, body);
  }

  @Get('initiation-communications/ai-drafts')
  initiationCommunicationsDraftList(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.initiationCommunicationsDraftList(auth, q);
  }

  @Get('initiation-communications/ai-drafts/:id')
  initiationCommunicationsDraftGet(@Param('id') id: string) {
    return this.svc.initiationCommunicationsDraftGet(id);
  }

  @Post('initiation-communications/ai-drafts/:id/transition')
  @HttpCode(200)
  initiationCommunicationsDraftTransition(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.initiationCommunicationsDraftTransition(id, body);
  }

  @Post('pmi-communications/dispatch')
  @HttpCode(200)
  pmiCommunicationsDispatch(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.pmiCommunications(auth, body, true);
  }

  @Post('read-all')
  @HttpCode(204)
  async readAll(@Auth() auth: AuthContext): Promise<void> {
    await this.svc.readAll(auth);
  }

  @Post(':id/read')
  @HttpCode(200)
  read(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.read(auth, id);
  }

  @Post(':id/unread')
  @HttpCode(200)
  unread(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.unread(auth, id);
  }

  @Post(':id/snooze')
  @HttpCode(200)
  snooze(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.snooze(auth, id, body);
  }
}

/** Notification intelligence settings (migration 11730): score, collapse, fatigue, explain-why. */
@Controller()
export class NotificationIntelligenceController {
  constructor(private readonly svc: NotificationsService) {}

  @Get('settings/notification-intelligence')
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.intelligenceState(auth)) as { version: number };
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/notification-intelligence')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.setIntelligenceSettings(auth, ifMatch, body)) as { version: number };
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}

/** PMI/PRINCE2 communications settings (migration 12112). */
@Controller()
export class PmiCommunicationsSettingsController {
  constructor(private readonly svc: NotificationsService) {}

  @Get('settings/pmi-communications')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.pmiCommunicationsState()) as { version: number };
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/pmi-communications')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.savePmiCommunicationsSettings(auth, ifMatch, body)) as { version: number };
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
