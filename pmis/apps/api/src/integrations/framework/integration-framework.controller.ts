import { Body, Controller, Get, Header, HttpCode, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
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

/**
 * Payments (row 54): checkout creation for the signed-in admin caller.
 * The public signed webhook rides the existing sync door
 * POST /integrations/sync/payments-{stripe,paypal}/webhook (engines guard 10:
 * reuse an existing door; no new controller route). The connection itself is configured and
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

}
