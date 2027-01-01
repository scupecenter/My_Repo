import { Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/decorators';
import { IntegrationFrameworkService } from './framework/integration-framework.service';

/**
 * Connectors69 row 51: GitLab integration, inbound only. GitLab posts push,
 * merge-request, pipeline, issue and note webhooks with the shared secret in
 * `X-Gitlab-Token`; the connection (base URL cloud/self-hosted, sealed
 * secret, OFF by default) is maintained in Settings > Integrations >
 * Connections from the `gitlab` template. Nothing is written back to GitLab.
 */
@Controller('integrations/gitlab')
export class GitlabController {
  constructor(private readonly svc: IntegrationFrameworkService) {}

  /**
   * The webhook (no session). An unconfigured or disabled connection answers
   * 200 "ignored"; a bad token on an enabled connection answers 401; a
   * verified delivery is recorded once per delivery UUID.
   */
  @Public()
  @Post('webhook')
  @HttpCode(200)
  webhook(
    @Req() req: Request,
    @Headers('x-gitlab-event') event: string | undefined,
    @Headers('x-gitlab-event-uuid') delivery: string | undefined,
    @Headers('x-gitlab-token') token: string | undefined,
  ) {
    return this.svc.gitlabWebhook(event, delivery, token, req.body ?? {});
  }
}
