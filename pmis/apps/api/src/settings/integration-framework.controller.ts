import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Put } from '@nestjs/common';
import { IntegrationFrameworkService } from '../integrations/framework/integration-framework.service';
import { Auth } from '../common/decorators';
import type { AuthContext } from '../common/auth.types';

/**
 * Generic Connect framework (migration 9991): Settings > Integrations >
 * Connections. System Admin data entry + activation only; the database doors
 * enforce admin.settings, forced RLS and audit. The OAuth callback is the
 * one public route: single-use hashed state is its proof.
 */
@Controller('settings/integrations/connections')
export class IntegrationFrameworkController {
  constructor(private readonly svc: IntegrationFrameworkService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list() {
    return this.svc.list();
  }

  @Put()
  save(@Body() body: unknown) {
    return this.svc.save(body);
  }

  @Get('public-url')
  @Header('Cache-Control', 'no-store')
  publicUrl() { return this.svc.publicUrl(); }

  @Put('public-url')
  setPublicUrl(@Body() body: unknown) { return this.svc.setPublicUrl(body); }

  @Get('storage-destinations')
  @Header('Cache-Control', 'no-store')
  storageDestinations() { return this.svc.storageDestinations(); }

  @Put('storage-destinations')
  storageDestinationSave(@Body() body: unknown) {
    return this.svc.storageDestinationSave(body);
  }

  @Post('storage-destinations/:id/test')
  @HttpCode(200)
  storageDestinationTest(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.storageDestinationTest(id, body);
  }

  @Post('storage-destinations/:id/restore-test')
  @HttpCode(200)
  storageDestinationRestoreTest(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.storageDestinationTest(id, body, true);
  }

  @Post('storage-destinations/:id/activate')
  @HttpCode(200)
  storageDestinationActivate(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.storageDestinationActivate(id, body);
  }

  @Post('storage-destinations/:id/cutover-progress')
  @HttpCode(200)
  storageCutoverProgress(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.storageCutoverProgress(id, body);
  }

  @Post('storage-destinations/:id/host-agent-token')
  @HttpCode(200)
  hostAgentTokenIssue(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.hostAgentTokenIssue(id, body);
  }

  @Post('host-agent/consume')
  @HttpCode(200)
  hostAgentTokenConsume(@Body() body: unknown) {
    return this.svc.hostAgentTokenConsume(body);
  }

  @Get('templates')
  @Header('Cache-Control', 'no-store')
  templates() {
    return this.svc.templates();
  }

  @Get('subscriptions')
  @Header('Cache-Control', 'no-store')
  subscriptions() {
    return this.svc.subscriptions();
  }

  @Post('expiry-check')
  @HttpCode(200)
  expiryCheck(@Body() body: unknown) {
    return this.svc.expiryCheck(body);
  }

  @Post('itsm/:key/webhook')
  @HttpCode(200)
  itsmWebhook(@Param('key') key: string, @Body() body: unknown,
    @Headers('x-signature') signature: string, @Headers('x-nonce') nonce: string) {
    return this.svc.itsmWebhook(key, body, signature ?? '', nonce ?? '');
  }

  @Post(':key/apply-template')
  @HttpCode(200)
  applyTemplate(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.applyTemplate(key, body);
  }

  @Get(':key/health')
  @Header('Cache-Control', 'no-store')
  health(@Param('key') key: string) {
    return this.svc.health(key);
  }

  @Post(':key/smoke')
  @HttpCode(200)
  smoke(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.smoke(key, body);
  }

  /** Smoke Test Gate run: real test + scopes + expiry + webhook checks. */
  @Post(':key/smoke-test')
  @HttpCode(200)
  smokeTest(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.smokeTest(key, body);
  }

  /** Enable immediately, only when the Smoke Test Gate passes. */
  @Post(':key/activation')
  @HttpCode(200)
  enable(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.enable(key, body);
  }

  /** Register or renew the webhook subscription with the provider. */
  @Post(':key/webhook/renew')
  @HttpCode(200)
  webhookRenew(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.webhookRenew(key, body);
  }

  @Get(':key/events')
  @Header('Cache-Control', 'no-store')
  events(@Param('key') key: string) {
    return this.svc.events(key);
  }

  @Post(':key/acceptance')
  @HttpCode(200)
  acceptance(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.acceptanceRun(key, body);
  }

  @Post(':key/test')
  @HttpCode(200)
  test(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.test(key, body);
  }

  @Post(':key/preview')
  @HttpCode(200)
  preview(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.preview(key, body);
  }

  @Post(':key/rotate-secret')
  @HttpCode(200)
  rotate(@Param('key') key: string, @Body() body: unknown, @Auth() auth: AuthContext) {
    return this.svc.rotate(key, body, auth);
  }

  @Post(':key/clear-secret')
  @HttpCode(200)
  clearSecret(@Param('key') key: string, @Body() body: unknown, @Auth() auth: AuthContext) {
    return this.svc.clearSecret(key, body, auth);
  }

  @Post(':key/delete')
  @HttpCode(200)
  deleteConnection(@Param('key') key: string, @Body() body: unknown, @Auth() auth: AuthContext) {
    return this.svc.deleteConnection(key, body, auth);
  }

  @Post(':key/disable')
  @HttpCode(200)
  disable(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.disable(key, body);
  }

  @Post(':key/oauth/start')
  @HttpCode(200)
  oauthStart(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.oauthStart(key, body);
  }

  @Post(':key/oauth/refresh')
  @HttpCode(200)
  oauthRefresh(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.oauthRefresh(key, body);
  }
}

