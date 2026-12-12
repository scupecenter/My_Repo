import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ExportAction } from '../security/export-lock';
import { CHAT_MAX_FILE_BYTES, MessageAttachmentDto, MessageContactsDto, MessageThreadDto, MessageThreadSummaryDto, MessagesService } from './messages.service';
import type { Query as QueryParams } from '../common/query';

const attachmentUpload = () => FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 + 1024, files: 1, fields: 2, parts: 4 } });
const chatUpload = () => FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: CHAT_MAX_FILE_BYTES, files: 1, fields: 10, parts: 12 } });
type Uploaded = { buffer: Buffer; originalname: string } | undefined;

@Controller('messages')
export class MessagesController {
  constructor(private readonly messages: MessagesService) {}

  @Get('contacts')
  contacts(@Auth() auth: AuthContext): Promise<MessageContactsDto> {
    return this.messages.contacts(auth);
  }

  /** FT-10: stage a file for the first message of a thread not yet started (no thread id yet). */
  @Post('attachments')
  @HttpCode(201)
  @UseInterceptors(chatUpload())
  uploadStaged(@Auth() auth: AuthContext, @UploadedFile() file: Uploaded): Promise<MessageAttachmentDto> {
    return this.messages.uploadAttachment(auth, null, file);
  }

  @Get('threads')
  list(@Auth() auth: AuthContext, @Query() query: Record<string, unknown>): Promise<{ items: MessageThreadSummaryDto[]; page: { limit: number; next_cursor: string | null }; unread_total: number }> {
    return this.messages.list(auth, query);
  }

  @Post('threads')
  @HttpCode(201)
  start(@Auth() auth: AuthContext, @Body() body: unknown): Promise<MessageThreadDto> {
    return this.messages.start(auth, body);
  }

  @Get('threads/:id')
  get(@Auth() auth: AuthContext, @Param('id') id: string): Promise<MessageThreadDto> {
    return this.messages.get(auth, id);
  }

  @Post('threads/:id/replies')
  @HttpCode(201)
  reply(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MessageThreadDto> {
    return this.messages.reply(auth, id, body);
  }

  @Post('threads/:id/read')
  @HttpCode(204)
  async read(@Auth() auth: AuthContext, @Param('id') id: string): Promise<void> {
    await this.messages.markRead(auth, id);
  }

  /** Pin or unpin a thread in my own list (8069). */
  @Post('threads/:id/pin')
  @HttpCode(204)
  async threadPin(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    await this.messages.threadPin(auth, id, body);
  }

  /** Follow or unfollow a channel thread (8071). */
  @Post('threads/:id/follow')
  @HttpCode(200)
  followThread(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MessageThreadDto> {
    return this.messages.followThread(auth, id, body);
  }


  // ---------------------------------------------------------------- M1 (8056): open messaging

  @Get('features')
  features(): Promise<Record<string, unknown>> {
    return this.messages.features();
  }

  @Get('search')
  search(@Auth() auth: AuthContext, @Query() query: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.messages.searchMessages(auth, query as QueryParams);
  }

  /** Connect chat search (8068): the switch and the paging options for the search boxes. */
  @Get('search/features')
  searchFeatures(): Promise<Record<string, unknown>> {
    return this.messages.searchFeatures();
  }

  @Post('uploads')
  @HttpCode(201)
  @UseInterceptors(attachmentUpload())
  upload(@Auth() auth: AuthContext, @UploadedFile() file: Uploaded): Promise<MessageAttachmentDto> {
    return this.messages.upload(auth, file);
  }

  @Get('attachments/:id/download')
  async downloadAttachment(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.messages.attachmentDownload(auth, id);
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    return r.file;
  }

  @Patch(':id')
  @HttpCode(204)
  async edit(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    await this.messages.edit(auth, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Param('id') id: string): Promise<void> {
    await this.messages.remove(auth, id);
  }

  @Post('actions/:id/forward')
  @HttpCode(201)
  forward(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MessageThreadDto> {
    return this.messages.forward(auth, id, body);
  }

  @Post('actions/:id/read')
  @HttpCode(204)
  async readMessage(@Auth() auth: AuthContext, @Param('id') id: string): Promise<void> {
    await this.messages.markMessageRead(auth, id);
  }

  // ---------------------------------------------------------------- Reactions (8067)

  /** The reactions switch and emoji set, for the composer. */
  @Get('reactions/features')
  reactionFeatures(): Promise<Record<string, unknown>> {
    return this.messages.reactionFeatures();
  }

  /** React to a message (one emoji per person; a different one replaces). */
  /** The pins switch and caps (8069). */
  @Get('pins/features')
  pinsFeatures(): Promise<Record<string, unknown>> {
    return this.messages.pinsFeatures();
  }

  /** The channel-threads switch, the auto-follow switches and the panel cap (8071). */
  @Get('channel-threads/features')
  channelThreadsFeatures(): Promise<Record<string, unknown>> {
    return this.messages.channelThreadsFeatures();
  }

  /** The presence switch, the thresholds and the visibility defaults for the dots and the menu (8072). */
  @Get('presence/features')
  connectPresenceFeatures(): Promise<Record<string, unknown>> {
    return this.messages.connectPresenceFeatures();
  }

  /** The link-previews switch, the caps and the lists for the cards and the composer (8074). */
  @Get('link-previews/features')
  linkPreviewFeatures(): Promise<Record<string, unknown>> {
    return this.messages.linkPreviewFeatures();
  }

  /** The drafts switch, the character cap and the save debounce for the composer (8077). */
  @Get('drafts/features')
  draftsFeatures(): Promise<Record<string, unknown>> {
    return this.messages.draftsFeatures();
  }

  /** Start (or open) the thread of a channel flow message, optionally landing the first reply (8071). */
  @Post('actions/:id/thread')
  @HttpCode(200)
  startChannelThread(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MessageThreadDto> {
    return this.messages.startChannelThread(auth, id, body);
  }

  /** Pin or unpin a message in its thread (8069). */
  /** Remove a preview card from my message for everyone, or bring it back (8074). */
  @Post(':id/link-previews/hide')
  @HttpCode(200)
  hideLinkPreview(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MessageThreadDto> {
    return this.messages.hideLinkPreview(auth, id, body);
  }

  @Post('actions/:id/pin')
  @HttpCode(200)
  pinMessage(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MessageThreadDto> {
    return this.messages.pinMessage(auth, id, body);
  }

  @Post('actions/:id/reactions')
  @HttpCode(200)
  react(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MessageThreadDto> {
    return this.messages.react(auth, id, body);
  }

  /** Remove my reaction from a message. */
  @Delete('actions/:id/reactions')
  @HttpCode(200)
  unreact(@Auth() auth: AuthContext, @Param('id') id: string): Promise<MessageThreadDto> {
    return this.messages.unreact(auth, id);
  }

  /** FT-10: upload a file for this thread; the reply or the first message then links it with attachment_ids. */
  @Post('threads/:id/attachments')
  @HttpCode(201)
  @UseInterceptors(chatUpload())
  uploadAttachment(@Auth() auth: AuthContext, @Param('id') id: string, @UploadedFile() file: Uploaded): Promise<MessageAttachmentDto> {
    return this.messages.uploadAttachment(auth, id, file);
  }

  /** FT-10: download a linked attachment of this thread. */
  @ExportAction({ category: 'uploaded_files' })
  @Get('threads/:id/attachments/:attachmentId')
  async downloadChatAttachment(@Auth() auth: AuthContext, @Param('id') id: string, @Param('attachmentId') attachmentId: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.messages.downloadAttachment(auth, id, attachmentId);
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    return r.file;
  }
  // ---------------------------------------------------------------- M2 (2110): channels

  /** A channel's thread roots: All / Started by me / Following (8071). */
  @Get('channels/:id/threads')
  channelThreads(@Auth() auth: AuthContext, @Param('id') id: string, @Query() q: Record<string, unknown>) {
    return this.messages.channelThreads(auth, id, q);
  }

  @Get('channels/features')
  channelFeatures(): Promise<Record<string, unknown>> {
    return this.messages.channelFeatures();
  }

  @Post('channels')
  @HttpCode(201)
  startChannel(@Auth() auth: AuthContext, @Body() body: unknown): Promise<MessageThreadDto> {
    return this.messages.startChannel(auth, body);
  }

  @Post('threads/:id/members')
  @HttpCode(201)
  channelAdd(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MessageThreadDto> {
    return this.messages.channelAdd(auth, id, body);
  }

  @Delete('threads/:id/members/:userId')
  @HttpCode(200)
  channelRemove(@Auth() auth: AuthContext, @Param('id') id: string, @Param('userId') userId: string): Promise<MessageThreadDto> {
    return this.messages.channelRemove(auth, id, userId);
  }

  @Post('threads/:id/leave')
  @HttpCode(204)
  async leave(@Auth() auth: AuthContext, @Param('id') id: string): Promise<void> {
    await this.messages.leave(auth, id);
  }

  @Patch('threads/:id')
  @HttpCode(200)
  rename(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MessageThreadDto> {
    return this.messages.rename(auth, id, body);
  }

  @Post('threads/:id/archive')
  @HttpCode(200)
  archive(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MessageThreadDto> {
    return this.messages.archive(auth, id, body);
  }

  /** Save (or, an empty body, clear) my draft of this thread (8077). */
  @Put('threads/:id/draft')
  @HttpCode(200)
  putDraft(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MessageThreadDto> {
    return this.messages.putDraft(auth, id, body);
  }

  @Put('threads/:id/prefs')
  @HttpCode(200)
  setPrefs(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MessageThreadDto> {
    return this.messages.setPrefs(auth, id, body);
  }

}
