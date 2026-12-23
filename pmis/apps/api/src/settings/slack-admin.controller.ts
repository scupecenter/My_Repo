import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { SlackService } from '../integrations/slack.service';

/** Slack workspaces, admin Settings > Integrations (native app, FT-18, migration 4268). The public events/interactions doors are the unified SlackWebhookController: a team with an enabled native workspace is handled here, every other team by the channel-chat kind (99985). */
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

  @Post(':id/removal')
  @HttpCode(200)
  remove(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.remove(auth, id, body);
  }

  @Post(':id/verification')
  @HttpCode(200)
  verify(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.verify(auth, id);
  }

  @Post(':id/rotation')
  @HttpCode(200)
  rotate(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.rotate(auth, id, body);
  }

  @Post(':id/revocation')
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
