import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Put, Query, Req, Headers, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { Request } from 'express';
import { Public, ExternalCall } from '../auth/decorators';
import { ExternalIntegrationsService } from './external-integrations.service';
import { SlackService } from './slack.service';

type RawRequest = Request & { rawBody?: Buffer };

/** FT-27/FT-39/FT-34/FT-42/FT-43 (migration 4296): external integrations (off by default) and releases. */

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
  @Get('ServiceProviderConfig')
  serviceProviderConfig(@Req() req: Request, @Headers('authorization') auth: string | undefined) {
    return this.svc.scimDiscovery(auth, req.ip ?? null, 'config');
  }

  @Public()
  @Get('ResourceTypes')
  resourceTypes(@Req() req: Request, @Headers('authorization') auth: string | undefined) {
    return this.svc.scimDiscovery(auth, req.ip ?? null, 'resource-types');
  }

  @Public()
  @Get('Schemas')
  schemas(@Req() req: Request, @Headers('authorization') auth: string | undefined) {
    return this.svc.scimDiscovery(auth, req.ip ?? null, 'schemas');
  }

  @Public()
  @Get('Groups')
  groups(@Req() req: Request, @Headers('authorization') auth: string | undefined) {
    return this.svc.scimGroups(auth, req.ip ?? null);
  }

  /** SCIM 2.0 group provisioning (9632): create, read, patch and deactivate a provisioned group. */
  @Public()
  @Post('Groups')
  createGroup(@Req() req: Request, @Headers('authorization') auth: string | undefined, @Body() body: unknown) {
    return this.svc.scimGroupUpsert(auth, req.ip ?? null, body);
  }

  @Public()
  @Get('Groups/:id')
  getGroup(@Req() req: Request, @Headers('authorization') auth: string | undefined, @Param('id') id: string) {
    return this.svc.scimGroupGet(auth, req.ip ?? null, id);
  }

  @Public()
  @Patch('Groups/:id')
  patchGroup(@Req() req: Request, @Headers('authorization') auth: string | undefined,
    @Param('id') id: string, @Body() body: unknown) {
    return this.svc.scimGroupPatch(auth, req.ip ?? null, id, body);
  }

  @Public()
  @Delete('Groups/:id')
  @HttpCode(200)
  deactivateGroup(@Req() req: Request, @Headers('authorization') auth: string | undefined, @Param('id') id: string) {
    return this.svc.scimGroupDeactivate(auth, req.ip ?? null, id);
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

  @ExternalCall()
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

/** Native Jira webhook (REST API v3 dynamic webhooks): public, X-Hub-Signature
 *  verified against the sealed webhook secret; webhookEvent/issue/changelog are
 *  translated through the stored type/status maps. The legacy signed
 *  /integrations/sync/jira/webhook door above stays for existing senders. */
@Controller('integrations/jira')
export class JiraWebhookController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Public()
  @Post('webhook')
  @HttpCode(200)
  webhook(@Req() req: RawRequest,
    @Headers('x-hub-signature') signature: string | undefined,
    @Headers('x-atlassian-webhook-identifier') identifier: string | undefined) {
    return this.svc.jiraWebhook(req.rawBody, signature, identifier,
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
  webhook(@Req() req: RawRequest, @Headers('authorization') auth: string | undefined,
    @Query('validationToken') validationToken: string | undefined, @Res() res: Response) {
    if (validationToken) {
      res.status(200).type('text/plain').send(this.svc.teamsSubscriptionValidate(validationToken));
      return undefined;
    }
    return this.svc.teamsWebhook(auth, req.rawBody, (req.body ?? {}) as Record<string, unknown>, req.ip ?? null)
      .then((r) => { res.status(200).json(r); });
  }

  /** Graph subscription validation handshake (GET ?validationToken=). */
  @Public()
  @Get('webhook')
  @Header('Content-Type', 'text/plain')
  validate(@Query('validationToken') validationToken: string | undefined) {
    return this.svc.teamsSubscriptionValidate(validationToken);
  }
}

/**
 * The one Slack public door (migrations 99959 + 4268): signed Events API, interactions and the
 * OAuth callback. A team with an enabled native workspace (FT-18: unfurl as the linked user,
 * create-from-message, assign-to-me) is handled by the native app; every other team goes to
 * the channel-chat kind (notify log, generic unfurl, captured interactions). One endpoint,
 * no feature lost from either carrier.
 */
@Controller('integrations/slack')
export class SlackEventsController {
  constructor(
    private readonly svc: ExternalIntegrationsService,
    private readonly native: SlackService,
  ) {}

  /** Form fields from the exact signed bytes when a body parser left req.body empty:
   *  dispatch and the native handler must see the same team_id Slack signed. */
  private formBody(req: RawRequest): Record<string, unknown> {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.team_id === 'string' || typeof body.payload === 'string' || !req.rawBody) return body;
    return Object.fromEntries(new URLSearchParams(req.rawBody.toString('utf8')));
  }

  @Public()
  @Post('events')
  @HttpCode(200)
  async events(@Req() req: RawRequest, @Headers('x-slack-signature') signature: string | undefined,
    @Headers('x-slack-request-timestamp') timestamp: string | undefined) {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const teamId = typeof body.team_id === 'string' ? body.team_id : '';
    if (teamId && await this.native.hasEnabledWorkspace(teamId)) {
      return this.native.handleEvent(req.rawBody ?? Buffer.from(JSON.stringify(body)), signature, timestamp, body);
    }
    return this.svc.slackEvents(req.rawBody, signature, timestamp, body, req.ip ?? null);
  }

  @Public()
  @Post('interactions')
  @HttpCode(200)
  async interactions(@Req() req: RawRequest, @Headers('x-slack-signature') signature: string | undefined,
    @Headers('x-slack-request-timestamp') timestamp: string | undefined) {
    const body = this.formBody(req);
    let teamId = '';
    if (typeof body.payload === 'string') {
      try {
        const payload = JSON.parse(body.payload) as { team?: { id?: unknown } };
        teamId = typeof payload.team?.id === 'string' ? payload.team.id : '';
      } catch { /* the kind door answers the malformed payload */ }
    }
    if (teamId && await this.native.hasEnabledWorkspace(teamId)) {
      return this.native.handleInteraction(req.rawBody ?? Buffer.from(JSON.stringify(body)), signature, timestamp, body);
    }
    return this.svc.slackInteractions(req.rawBody, signature, timestamp, body, req.ip ?? null);
  }

  @Public()
  @Post('commands')
  @HttpCode(200)
  async commands(@Req() req: RawRequest, @Headers('x-slack-signature') signature: string | undefined,
    @Headers('x-slack-request-timestamp') timestamp: string | undefined) {
    const body = this.formBody(req);
    const teamId = typeof body.team_id === 'string' ? body.team_id : '';
    if (teamId && await this.native.hasEnabledWorkspace(teamId)) {
      return this.native.handleCommand(req.rawBody ?? Buffer.from(JSON.stringify(body)), signature, timestamp, body);
    }
    return this.svc.slackCommands(req.rawBody, signature, timestamp, body, req.ip ?? null);
  }

  @Public()
  @Get('oauth/callback')
  @Header('Cache-Control', 'no-store')
  oauthCallback(@Query('code') code: string | undefined, @Query('state') state: string | undefined,
    @Query('error') error: string | undefined) {
    return this.svc.slackOauthCallback(code, state, error);
  }
}

/** Zoom (migration 9987): webhook + OAuth callback (public, signature/state verified). */
@Controller('integrations/zoom')
export class ZoomWebhookController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Public()
  @Post('webhook')
  @HttpCode(200)
  webhook(@Req() req: RawRequest, @Headers('x-zm-signature') signature: string | undefined,
    @Headers('x-zm-request-timestamp') timestamp: string | undefined) {
    return this.svc.zoomWebhook(signature, timestamp, req.rawBody,
      (req.body ?? {}) as Record<string, unknown>, req.ip ?? null);
  }

  @Public()
  @Get('oauth/callback')
  oauthCallback(@Req() req: Request, @Query('code') code: string | undefined,
    @Query('state') state: string | undefined, @Query('redirect_uri') redirectUri: string | undefined) {
    return this.svc.zoomOauthCallback({ code, state, redirect_uri: redirectUri }, req.ip ?? null);
  }
}

/** Google Meet OAuth callback (public, signed-state verified, 99999). */
@Controller('integrations/google-meet')
export class GoogleMeetWebhookController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Public()
  @Get('oauth/callback')
  oauthCallback(@Req() req: Request, @Query('code') code: string | undefined,
    @Query('state') state: string | undefined, @Query('redirect_uri') redirectUri: string | undefined) {
    return this.svc.googleMeetOauthCallback({ code, state, redirect_uri: redirectUri }, req.ip ?? null);
  }
}

/** Channel chat (migration 9615): channel messages out, channel events in (public, Slack-signed). */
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
  @HttpCode(200)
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
  @HttpCode(200)
  saveLink(@Body() body: unknown) {
    return this.svc.saveCalendarLink(body);
  }

  @Get('links')
  @Header('Cache-Control', 'no-store')
  listLinks() {
    return this.svc.listCalendarLinks();
  }

  @Post('links/:id/push')
  @HttpCode(200)
  pushLink(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.pushCalendarLink(id, body);
  }

  @Post('pull')
  @HttpCode(200)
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
  @HttpCode(200)
  saveLink(@Body() body: unknown) {
    return this.svc.saveScheduleLink(body);
  }

  @Get('links')
  @Header('Cache-Control', 'no-store')
  listLinks() {
    return this.svc.listScheduleLinks();
  }

  @Get('import-template')
  @Header('Cache-Control', 'no-store')
  importTemplate() {
    return this.svc.scheduleImportTemplate();
  }

  @Post('import')
  @HttpCode(200)
  import(@Body() body: unknown) {
    return this.svc.importSchedule(body);
  }

  @Post('export')
  @HttpCode(200)
  export(@Body() body: unknown) {
    return this.svc.exportSchedule(body);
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

