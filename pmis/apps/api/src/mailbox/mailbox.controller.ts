import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ExternalCall } from '../common/decorators';
import { Public } from '../auth/decorators';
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

  @Get('account')
  account() {
    return this.svc.myAccount();
  }

  @Put('account')
  connect(@Body() body: unknown) {
    return this.svc.connect(body);
  }

  @ExternalCall()
  @Post('account/test')
  @HttpCode(200)
  testConnection() {
    return this.svc.testConnection();
  }

  @Get('delivery-log')
  deliveryLog(@Query() q: Record<string, unknown>) {
    return this.svc.deliveryLog(q);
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

  @Get('messages/:id/attachments')
  attachments(@Param('id') id: string) {
    return this.svc.attachments(id);
  }

  @Get('attachments/:id/download')
  attachmentDownload(@Param('id') id: string) {
    return this.svc.attachmentDownload(id);
  }

  @Get('pubsub')
  pubsubSettings() {
    return this.svc.pubsubSettings();
  }

  @Put('pubsub')
  setPubsubSettings(@Body() body: unknown) {
    return this.svc.setPubsubSettings(body);
  }

  /** Gmail Pub/Sub push (public; Google OIDC token is the gate). ExternalCall:
   * the verified push runs the real Gmail history sync, never a record-only no-op. */
  @Public()
  @ExternalCall()
  @Post('gmail/push')
  @HttpCode(200)
  gmailPush(@Headers('authorization') authorization: string | undefined, @Body() body: unknown) {
    return this.svc.gmailPush(body, authorization);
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
