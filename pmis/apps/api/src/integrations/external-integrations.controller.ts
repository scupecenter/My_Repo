import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Put, Query, Req, Headers } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/decorators';
import { ExternalIntegrationsService } from './external-integrations.service';

type RawRequest = Request & { rawBody?: Buffer };

/** FT-27/FT-39/FT-34/FT-42/FT-43 (migration 4296): external integrations (off by default) and releases. */

/** Settings > Integrations (System Admin): enable each integration, its config and its secret. */
@Controller('settings/integrations/external')
export class ExternalSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list() {
    return this.svc.listSettings();
  }

  @Put(':kind')
  save(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.saveSetting(kind, body);
  }

  @Post(':kind/sync/links')
  saveLink(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.saveLink(kind, body);
  }

  @Get(':kind/sync/links')
  @Header('Cache-Control', 'no-store')
  listLinks(@Param('kind') kind: string) {
    return this.svc.listLinks(kind);
  }

  @Post(':kind/sync/links/:id/push')
  pushLink(@Param('kind') kind: string, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.pushLink(kind, id, body);
  }
}

/** SCIM 2.0 provisioning (no session; the bearer token is the configured secret). */
@Controller('scim/v2')
export class ScimController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Public()
  @Post('Users')
  create(@Req() req: Request, @Headers('authorization') auth: string | undefined, @Body() body: unknown) {
    return this.svc.scimUpsert(auth, req.ip ?? null, body);
  }

  @Public()
  @Put('Users/:id')
  replace(@Req() req: Request, @Headers('authorization') auth: string | undefined,
    @Param('id') id: string, @Body() body: unknown) {
    return this.svc.scimUpsert(auth, req.ip ?? null, { ...(body as Record<string, unknown>), externalId: id });
  }

  @Public()
  @Patch('Users/:id')
  patch(@Req() req: Request, @Headers('authorization') auth: string | undefined,
    @Param('id') id: string, @Body() body: unknown) {
    return this.svc.scimPatch(auth, req.ip ?? null, id, body);
  }

  @Public()
  @Get('Users/:id')
  get(@Req() req: Request, @Headers('authorization') auth: string | undefined, @Param('id') id: string) {
    return this.svc.scimGet(auth, req.ip ?? null, id);
  }

  @Public()
  @Get('Users')
  list(@Req() req: Request, @Headers('authorization') auth: string | undefined,
    @Query('filter') filter: string | undefined) {
    return this.svc.scimList(auth, req.ip ?? null, filter);
  }

  @Public()
  @Delete('Users/:id')
  @HttpCode(200)
  deactivate(@Req() req: Request, @Headers('authorization') auth: string | undefined, @Param('id') id: string) {
    return this.svc.scimDeactivate(auth, req.ip ?? null, id);
  }

  @Public()
  @Get('Groups')
  groups(@Req() req: Request, @Headers('authorization') auth: string | undefined) {
    return this.svc.scimGroups(auth, req.ip ?? null);
  }
}

/** E-signature envelopes (FT-39) and the provider callback. */
@Controller('integrations/esign')
export class EsignController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Post('envelopes')
  create(@Body() body: unknown) {
    return this.svc.createEnvelope(body);
  }

  @Get('envelopes')
  @Header('Cache-Control', 'no-store')
  list() {
    return this.svc.listEnvelopes();
  }

  @Get('envelopes/:id')
  @Header('Cache-Control', 'no-store')
  get(@Param('id') id: string) {
    return this.svc.getEnvelope(id);
  }

  @Post('envelopes/:id/send')
  send(@Param('id') id: string) {
    return this.svc.sendEnvelope(id);
  }

  @Public()
  @Post('callback')
  @HttpCode(200)
  callback(@Req() req: RawRequest, @Headers('x-signature') signature: string | undefined) {
    return this.svc.esignCallback(req.rawBody, signature, (req.body ?? {}) as Record<string, unknown>, req.ip ?? null);
  }
}

/** Inbound ERP/tracker sync webhooks (FT-34/FT-42; HMAC-signed with the configured secret). */
@Controller('integrations/sync')
export class SyncWebhookController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Public()
  @Post(':kind/webhook')
  @HttpCode(200)
  webhook(@Req() req: RawRequest, @Param('kind') kind: string,
    @Headers('x-signature') signature: string | undefined,
    @Headers('x-delivery-id') delivery: string | undefined) {
    return this.svc.syncWebhook(kind, req.rawBody, signature, delivery,
      (req.body ?? {}) as Record<string, unknown>, req.ip ?? null);
  }
}

/** Team chat (migration 9619): channel messages out, channel events in (public, HMAC-signed). */
@Controller('integrations/teams')
export class TeamsWebhookController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Public()
  @Post('webhook')
  @HttpCode(200)
  webhook(@Req() req: RawRequest, @Headers('authorization') auth: string | undefined) {
    return this.svc.teamsWebhook(auth, req.rawBody, (req.body ?? {}) as Record<string, unknown>, req.ip ?? null);
  }
}

/** Team chat settings (System Admin): post a notification now, read the message log. */
@Controller('settings/integrations/external/teams')
export class TeamsSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Post('notify')
  notify(@Body() body: unknown) {
    return this.svc.teamsNotify(body);
  }

  @Get('messages')
  @Header('Cache-Control', 'no-store')
  messages() {
    return this.svc.teamsMessages();
  }
}

/** Channel chat (migration 9620): channel messages out, channel events in (public, Slack-signed). */
@Controller('integrations/slack')
export class SlackEventsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Public()
  @Post('events')
  @HttpCode(200)
  events(@Req() req: RawRequest,
    @Headers('x-slack-signature') signature: string | undefined,
    @Headers('x-slack-request-timestamp') timestamp: string | undefined) {
    return this.svc.slackEvents(req.rawBody, signature, timestamp,
      (req.body ?? {}) as Record<string, unknown>, req.ip ?? null);
  }
}

/** Channel chat settings (System Admin): post a notification now, read the message log. */
@Controller('settings/integrations/external/slack')
export class SlackSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Post('notify')
  notify(@Body() body: unknown) {
    return this.svc.slackNotify(body);
  }

  @Get('messages')
  @Header('Cache-Control', 'no-store')
  messages() {
    return this.svc.slackMessages();
  }
}

/** Calendar sync settings (System Admin; migration 9621): links, push, pull, busy times. */
@Controller('settings/integrations/external/calendar')
export class CalendarSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Post('links')
  saveLink(@Body() body: unknown) {
    return this.svc.saveCalendarLink(body);
  }

  @Get('links')
  @Header('Cache-Control', 'no-store')
  listLinks() {
    return this.svc.listCalendarLinks();
  }

  @Post('links/:id/push')
  pushLink(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.pushCalendarLink(id, body);
  }

  @Post('pull')
  pull(@Body() body: unknown) {
    return this.svc.pullCalendar(body);
  }

  @Get('freebusy')
  @Header('Cache-Control', 'no-store')
  freeBusy(@Query('time_min') timeMin: string | undefined, @Query('time_max') timeMax: string | undefined) {
    return this.svc.calendarFreeBusy(timeMin, timeMax);
  }
}

/** Project schedule sync settings (System Admin; migration 9622): links, import, export, runs. */
@Controller('settings/integrations/external/schedule')
export class ScheduleSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Post('links')
  saveLink(@Body() body: unknown) {
    return this.svc.saveScheduleLink(body);
  }

  @Get('links')
  @Header('Cache-Control', 'no-store')
  listLinks() {
    return this.svc.listScheduleLinks();
  }

  @Post('import')
  import(@Body() body: unknown) {
    return this.svc.importSchedule(body);
  }

  @Post('export')
  export(@Body() body: unknown) {
    return this.svc.exportSchedule(body);
  }
}

/** Jira tracker sync (FT-42, migration 9625): manual run-now and the run history. The scheduled
 *  tick (JobsService, registry code jira_sync) runs the same pass; the interval, direction and
 *  conflict policy are read from the stored Jira config. */
@Controller('settings/integrations/external/jira')
export class JiraSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Post('sync')
  syncNow(@Body() body: unknown) {
    return this.svc.jiraSyncNow(body);
  }

  @Get('sync/runs')
  @Header('Cache-Control', 'no-store')
  syncRuns() {
    return this.svc.jiraSyncRuns();
  }
}

/** Release management and the release hub (FT-43). */
@Controller('releases')
export class ReleasesController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list() {
    return this.svc.listReleases();
  }

  @Get('hub')
  @Header('Cache-Control', 'no-store')
  hub() {
    return this.svc.releaseHub();
  }

  @Post()
  create(@Body() body: unknown) {
    return this.svc.createRelease(body);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.updateRelease(id, body);
  }

  @Post(':id/items')
  item(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.saveReleaseItem(id, body);
  }
}
