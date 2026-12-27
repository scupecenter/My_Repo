import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { RateLimiter } from '../auth/rate-limiter';
import { problems } from '../common/problem';
import { ExportAction } from '../security/export-lock';
import { CHAT_MAX_FILE_BYTES, MessageAttachmentDto, MessageContactsDto, MessageTaskProposalDto, MessageThreadDto, MessageThreadSummaryDto, MessagesService } from './messages.service';
import type { Query as QueryParams } from '../common/query';

const attachmentUpload = () => FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 + 1024, files: 1, fields: 2, parts: 4 } });
const chatUpload = () => FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: CHAT_MAX_FILE_BYTES, files: 1, fields: 10, parts: 12 } });
type Uploaded = { buffer: Buffer; originalname: string } | undefined;

@Controller('messages')
export class MessagesController {
  constructor(private readonly messages: MessagesService, private readonly limiter: RateLimiter) {}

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

  @Post('threads/:id/delivered')
  @HttpCode(204)
  async delivered(@Auth() auth: AuthContext, @Param('id') id: string): Promise<void> {
    await this.messages.markDelivered(auth, id);
  }

  @Post('threads/:id/typing')
  @HttpCode(200)
  typing(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.messages.setTyping(auth, id, body);
  }

  @Post('broadcast')
  @HttpCode(201)
  startBroadcast(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.messages.startBroadcast(auth, body);
  }

  @Post('threads/:id/admins')
  @HttpCode(200)
  setChannelAdmin(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.messages.setChannelAdmin(auth, id, body);
  }

  @Post('attachments/:id/forward')
  @HttpCode(201)
  forwardAttachment(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.messages.forwardAttachment(auth, id, body);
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

  /** The external-channels switch and its limits, for the creation toggle and the members tab (8078). */
  @Get('external/features')
  externalFeatures(): Promise<Record<string, unknown>> {
    return this.messages.externalFeatures();
  }

  /** 8078: the channel's guests and invites (the members tab of an external channel). */
  @Get('threads/:id/external')
  externalGuests(@Auth() auth: AuthContext, @Param('id') id: string): Promise<Record<string, unknown>> {
    return this.messages.externalGuests(auth, id);
  }

  /** 8078: invite a guest by email; the token rides the invite mail, never a response. */
  @Post('threads/:id/external/invites')
  inviteExternal(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<{ id: string }> {
    return this.messages.inviteExternal(auth, id, body);
  }

  /** 8078: revoke a live invite. */
  @Post('external/invites/:inviteId/revoke')
  revokeExternalInvite(@Auth() auth: AuthContext, @Param('inviteId') inviteId: string): Promise<{ ok: true }> {
    return this.messages.revokeExternalInvite(auth, inviteId);
  }

  /** 8078: remove a guest (audit connect_external_remove; they keep their messages and lose the channel). */
  @Delete('threads/:id/external/guests/:userId')
  removeExternalGuest(@Auth() auth: AuthContext, @Param('id') id: string, @Param('userId') userId: string): Promise<{ ok: true }> {
    return this.messages.removeExternalGuest(auth, id, userId);
  }

  /** 8078: the public accept door of an invite link (the token is the authority). Rate limited like every public door. */
  @Public()
  @Post('external/accept')
  @HttpCode(200)
  async acceptExternal(@Req() req: Request, @Body() body: unknown) {
    const wait = await this.limiter.hit(`external-accept:${req.ip ?? 'unknown'}`, 30);
    if (wait) throw problems.rateLimited(wait);
    return this.messages.acceptExternal(body);
  }

  /** 8078: the mail gateway posts a guest's email reply here (the per-channel token names the channel; the sender must be
   * one of its guests). Public on purpose: the caller is the gateway, like 0901's email-in. */
  @Public()
  @Post('external-in')
  @HttpCode(200)
  async receiveExternal(@Req() req: Request, @Body() body: unknown) {
    const wait = await this.limiter.hit(`external-in:${req.ip ?? 'unknown'}`, 300);
    if (wait) throw problems.rateLimited(wait);
    return this.messages.receiveExternal(body);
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

  /** MSG-1 GAP-3 (2895): propose a task from a message; never creates a task. */
  @Post('actions/:id/task-proposals')
  @HttpCode(201)
  proposeTask(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MessageTaskProposalDto> {
    return this.messages.proposeTask(auth, id, body);
  }

  @Get('threads/:id/task-proposals')
  taskProposals(@Auth() auth: AuthContext, @Param('id') id: string): Promise<MessageTaskProposalDto[]> {
    return this.messages.taskProposals(auth, id);
  }

  @Post('task-proposals/:id/withdraw')
  @HttpCode(204)
  async withdrawTaskProposal(@Auth() auth: AuthContext, @Param('id') id: string): Promise<void> {
    await this.messages.withdrawTaskProposal(auth, id);
  }

  @Post('task-proposals/:id/link-task')
  @HttpCode(204)
  async linkTaskProposal(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    await this.messages.linkTaskProposal(auth, id, body);
  }

  @Get('task-proposals-for-task/:taskId')
  taskProposalSources(@Auth() auth: AuthContext, @Param('taskId') taskId: string): Promise<MessageTaskProposalDto[]> {
    return this.messages.taskProposalSources(auth, taskId);
  }
}
