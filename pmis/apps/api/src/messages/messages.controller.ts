import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { MessageAttachmentDto, MessageContactsDto, MessageSearchHitDto, MessageTaskProposalDto, MessageThreadDto, MessageThreadSummaryDto, MessagesService } from './messages.service';

const attachmentUpload = () => FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 + 1024, files: 1, fields: 2, parts: 4 } });
type Uploaded = { buffer: Buffer; originalname: string } | undefined;

@Controller('messages')
export class MessagesController {
  constructor(private readonly messages: MessagesService) {}

  @Get('contacts')
  contacts(@Auth() auth: AuthContext): Promise<MessageContactsDto> {
    return this.messages.contacts(auth);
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

  // ---------------------------------------------------------------- M1 (2100): open messaging

  @Get('features')
  features(): Promise<Record<string, unknown>> {
    return this.messages.features();
  }

  @Get('search')
  search(@Auth() auth: AuthContext, @Query() query: Record<string, unknown>): Promise<{ items: MessageSearchHitDto[] }> {
    return this.messages.search(auth, query);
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

  @Post(':id/forward')
  @HttpCode(201)
  forward(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MessageThreadDto> {
    return this.messages.forward(auth, id, body);
  }

  @Post(':id/read')
  @HttpCode(204)
  async readMessage(@Auth() auth: AuthContext, @Param('id') id: string): Promise<void> {
    await this.messages.markMessageRead(auth, id);
  }

  // ---------------------------------------------------------------- MSG-1 GAP-3 (2895): propose a task from a message

  @Post(':id/task-proposals')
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

  @Get('task-proposals/for-task/:task_id')
  taskProposalSources(@Auth() auth: AuthContext, @Param('task_id') taskId: string): Promise<MessageTaskProposalDto[]> {
    return this.messages.taskProposalSources(auth, taskId);
  }

}
