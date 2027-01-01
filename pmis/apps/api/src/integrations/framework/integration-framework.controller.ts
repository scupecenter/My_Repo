import { Body, Controller, Get, Header, Headers, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../../auth/decorators';
import { IntegrationFrameworkService } from './integration-framework.service';

@Controller('integrations/oauth')
export class IntegrationOAuthCallbackController {
  constructor(private readonly svc: IntegrationFrameworkService) {}

  @Public()
  @Post('callback')
  @HttpCode(200)
  callback(@Body() body: unknown) {
    return this.svc.oauthCallback(body);
  }

  /**
   * Provider browser redirect (GET ?code&state): same single-use state proof,
   * then a fixed in-app redirect. The destination is never taken from the
   * query (no open redirect) and carries no code, state or secret.
   */
  @Public()
  @Get('callback')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  async callbackGet(@Query() query: unknown, @Res() res: Response): Promise<void> {
    const connected = await this.svc.oauthCallbackRedirect(query);
    res.redirect(303, `/admin/settings/security/integrations?oauth=${connected ? 'connected' : 'failed'}`);
  }
}

/** Viber webhook (connectors69): public, X-Viber-Content-Signature verified. */
@Controller('integrations/viber')
export class ViberWebhookController {
  constructor(private readonly svc: IntegrationFrameworkService) {}

  @Public()
  @Post('webhook')
  @HttpCode(200)
  webhook(@Req() req: Request & { rawBody?: Buffer },
    @Headers('x-viber-content-signature') signature: string | undefined,
    @Body() body: unknown) {
    return this.svc.viberWebhook(req.rawBody, signature,
      (body ?? {}) as Record<string, unknown>);
  }
}
