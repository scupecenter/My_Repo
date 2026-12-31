import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ExternalCall } from '../common/decorators';
import { MailboxService } from './mailbox.service';

/**
 * M5 (migration 2200): the Mail section. The session guard is global; the database doors own the rights
 * (the owner alone reads a mailbox; a System Admin alone flips the module and the shared inboxes).
 */
@Controller('mailbox')
export class MailboxController {
  constructor(private readonly svc: MailboxService) {}

  @Get('module')
  module() {
    return this.svc.module();
  }

  @Put('module')
  setModule(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.setModule(ifMatch, body);
  }

  @Get('oauth/app')
  oauthApps() {
    return this.svc.oauthApps();
  }

  @Put('oauth/app')
  saveOauthApp(@Body() body: unknown) {
    return this.svc.saveOauthApp(body);
  }

  @ExternalCall()
  @Post('oauth/start')
  @HttpCode(200)
  oauthStart(@Body() body: unknown) {
    return this.svc.oauthStart(body);
  }

  @ExternalCall()
  @Get('oauth/callback')
  oauthCallback(@Query() q: Record<string, unknown>) {
    return this.svc.oauthCallback(q);
  }

  @Get('oauth/alerts')
  oauthAlerts() {
    return this.svc.oauthAlerts();
  }

  @Post('oauth/alerts/:id/ack')
  @HttpCode(200)
  oauthAlertAck(@Param('id') id: string) {
    return this.svc.oauthAlertAck(id);
  }

  @Get('account')
  account() {
    return this.svc.myAccount();
  }

  @Put('account')
  connect(@Body() body: unknown) {
    return this.svc.connect(body);
  }

  @Delete('account')
  @HttpCode(204)
  disconnect() {
    return this.svc.disconnect();
  }

  @ExternalCall()
  @Post('sync')
  @HttpCode(200)
  sync() {
    return this.svc.sync();
  }

  @Get('messages')
  messages(@Query() q: Record<string, unknown>) {
    return this.svc.messages(q);
  }

  @Get('messages/:id')
  message(@Param('id') id: string) {
    return this.svc.message(id);
  }

  @Post('messages/:id/read')
  @HttpCode(204)
  markRead(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.markRead(id, body);
  }

  @ExternalCall()
  @Post('send')
  @HttpCode(200)
  send(@Body() body: unknown) {
    return this.svc.send(body);
  }

  @Get('sync-log')
  syncLog(@Query() q: Record<string, unknown>) {
    return this.svc.syncLog(q);
  }

  @Get('shared')
  shared() {
    return this.svc.shared();
  }

  @Put('shared')
  sharedSave(@Body() body: unknown) {
    return this.svc.sharedSave(body);
  }

  @Get('shared/:id/items')
  sharedItems(@Param('id') id: string, @Query() q: Record<string, unknown>) {
    return this.svc.sharedItems(id, q);
  }

  @Post('shared/:id/items')
  sharedPost(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.sharedPost(id, body);
  }

  @Post('shared/items/:id/claim')
  @HttpCode(204)
  sharedClaim(@Param('id') id: string) {
    return this.svc.sharedClaim(id);
  }

  @Post('shared/items/:id/done')
  @HttpCode(204)
  sharedDone(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.sharedDone(id, body);
  }
}
