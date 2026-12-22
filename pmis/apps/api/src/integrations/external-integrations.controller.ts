import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Put, Query, Req, Headers } from '@nestjs/common';
import type { Request } from 'express';
import { Public, ExternalCall } from '../auth/decorators';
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

  @ExternalCall()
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

  @ExternalCall()
  @Post('notify')
  @HttpCode(200)
  notify(@Body() body: unknown) {
    return this.svc.teamsNotify(body);
  }

  @Get('messages')
  @Header('Cache-Control', 'no-store')
  messages() {
    return this.svc.teamsMessages();
  }

  @Post('test-connection')
  @HttpCode(200)
  testConnection(@Body() body: unknown) {
    return this.svc.teamsTestConnection(body);
  }

  @Post('dispatch')
  @HttpCode(200)
  dispatch(@Body() body: unknown) {
    return this.svc.teamsDispatch(body);
  }

  @Get('meetings/:id')
  @Header('Cache-Control', 'no-store')
  meetingLink(@Param('id') id: string) {
    return this.svc.teamsMeetingGet(id);
  }

  @Post('meetings/:id/create')
  @HttpCode(200)
  meetingCreate(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.teamsMeetingCreate(id, body);
  }

  @Post('meetings/:id/update')
  @HttpCode(200)
  meetingUpdate(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.teamsMeetingUpdate(id, body);
  }

  @Post('meetings/:id/cancel')
  @HttpCode(200)
  meetingCancel(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.teamsMeetingCancel(id, body);
  }

  @Post('meetings/:id/sync')
  @HttpCode(200)
  meetingSync(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.teamsMeetingSync(id, body);
  }
}

/** Channel chat (migration 9986): channel messages out, channel events in (public, Slack-signed). */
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

  @Post('test-connection')
  @HttpCode(200)
  testConnection(@Body() body: unknown) {
    return this.svc.slackTestConnection(body);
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

/** Zoom settings (System Admin): test, OAuth connect, meetings, invites, recordings, queue. */
@Controller('settings/integrations/external/zoom')
export class ZoomSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Post('test')
  @HttpCode(200)
  test(@Body() body: unknown) {
    return this.svc.zoomTestConnection(body);
  }

  @Post('oauth/start')
  @HttpCode(200)
  oauthStart(@Body() body: unknown) {
    return this.svc.zoomOauthStart(body);
  }

  @Get('meetings')
  @Header('Cache-Control', 'no-store')
  meetings() {
    return this.svc.zoomMeetings();
  }

  @Post('meetings')
  @HttpCode(200)
  createMeeting(@Body() body: unknown) {
    return this.svc.zoomCreateMeeting(body);
  }

  @Post('meetings/:id/invites')
  @HttpCode(200)
  invites(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.zoomAddInvites(id, body);
  }

  @Post('meetings/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.zoomCancelMeeting(id, body);
  }

  @Post('meetings/:id/sync-artifacts')
  @HttpCode(200)
  syncArtifacts(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.zoomSyncArtifacts(id, body);
  }

  @Post('meetings/:id/sync-attendance')
  @HttpCode(200)
  syncAttendance(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.zoomSyncAttendance(id, body);
  }

  @Post('queue/process')
  @HttpCode(200)
  processQueue(@Body() body: unknown) {
    return this.svc.zoomProcessQueue(body);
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

/** Google Meet settings (System Admin): connection test and real meeting create/update/cancel (99989). */
@Controller('settings/integrations/external/google-meet')
export class GoogleMeetSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Post('test-connection')
  @HttpCode(200)
  test(@Body() body: unknown) {
    return this.svc.googleMeetTestConnection(body);
  }

  @Post('meetings/:id/create')
  @HttpCode(200)
  create(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.googleMeetMeetingCreate(id, body);
  }

  @Post('meetings/:id/update')
  @HttpCode(200)
  update(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.googleMeetMeetingUpdate(id, body);
  }

  @Post('meetings/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.googleMeetMeetingCancel(id, body);
  }

  @Get('meetings/:id')
  @Header('Cache-Control', 'no-store')
  get(@Param('id') id: string) {
    return this.svc.googleMeetMeetingGet(id);
  }
}
