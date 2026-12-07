import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { SlackService } from './slack.service';

type RawRequest = Request & { rawBody?: Buffer };

/** Native Slack app (contract 0.15.4268, FT-18, migration 4268). The event and interaction endpoints are public: the signing secret is the credential. */
@Controller('integrations/slack')
export class SlackController {
  constructor(private readonly svc: SlackService) {}

  @Public()
  @Post('events')
  @HttpCode(200)
  events(@Req() req: RawRequest, @Headers('x-slack-signature') signature: string | undefined, @Headers('x-slack-request-timestamp') timestamp: string | undefined, @Body() body: Record<string, unknown>) {
    return this.svc.handleEvent(req.rawBody ?? Buffer.from(JSON.stringify(body)), signature, timestamp, body);
  }

  @Public()
  @Post('interactions')
  @HttpCode(200)
  interactions(@Req() req: RawRequest, @Headers('x-slack-signature') signature: string | undefined, @Headers('x-slack-request-timestamp') timestamp: string | undefined, @Body() body: Record<string, unknown>) {
    return this.svc.handleInteraction(req.rawBody ?? Buffer.from(JSON.stringify(body)), signature, timestamp, body);
  }
}

/** Slack workspaces, admin Settings > Integrations. */
@Controller('settings/integrations/slack')
export class SlackAdminController {
  constructor(private readonly svc: SlackService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.svc.list(auth);
  }

  @Post()
  @HttpCode(200)
  create(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.save(auth, undefined, body);
  }

  @Put(':id')
  update(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.save(auth, id, body);
  }

  @Post(':id/delete')
  @HttpCode(200)
  remove(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.remove(auth, id, body);
  }

  @Post(':id/verify')
  @HttpCode(200)
  verify(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.verify(auth, id);
  }

  @Post(':id/rotate')
  @HttpCode(200)
  rotate(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.rotate(auth, id, body);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  revoke(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.revoke(auth, id, body);
  }

  @Post(':id/link-user')
  @HttpCode(200)
  linkUser(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.linkUser(auth, id, body);
  }

  @Post(':teamId/post')
  @HttpCode(200)
  post(@Auth() auth: AuthContext, @Param('teamId') teamId: string, @Body() body: unknown) {
    return this.svc.postMessage(auth, teamId, body);
  }
}
