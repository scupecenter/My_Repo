import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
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

type RawRequest = Request & { rawBody?: Buffer };

/**
 * Payments (row 54): checkout creation for the signed-in admin caller and
 * the public signed webhook. The connection itself is configured and
 * enabled in Settings > Integrations > Connections (template `payments`),
 * OFF by default; no card data is accepted here.
 */
@Controller('integrations/payments')
export class PaymentsController {
  constructor(private readonly svc: IntegrationFrameworkService) {}

  @Post('checkout')
  @HttpCode(200)
  checkout(@Body() body: unknown) {
    return this.svc.paymentsCheckout(body);
  }

  @Public()
  @Post('webhook/:provider')
  @HttpCode(200)
  webhook(
    @Param('provider') provider: string,
    @Req() req: RawRequest,
    @Headers() headers: Record<string, string>,
  ) {
    const lower: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v;
    return this.svc.paymentsWebhook(provider, req.rawBody, lower);
  }
}
