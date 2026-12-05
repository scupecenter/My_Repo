import { Body, Controller, Get, HttpCode, Param, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ExportAction } from '../security/export-lock';
import { CHAT_MAX_FILE_BYTES, MessageAttachmentDto, MessageContactsDto, MessageThreadDto, MessageThreadSummaryDto, MessagesService } from './messages.service';

const upload = () => FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: CHAT_MAX_FILE_BYTES, files: 1, fields: 10, parts: 12 } });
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
  @UseInterceptors(upload())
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

  /** FT-10: upload a file for this thread; the reply or the first message then links it with attachment_ids. */
  @Post('threads/:id/attachments')
  @HttpCode(201)
  @UseInterceptors(upload())
  uploadAttachment(@Auth() auth: AuthContext, @Param('id') id: string, @UploadedFile() file: Uploaded): Promise<MessageAttachmentDto> {
    return this.messages.uploadAttachment(auth, id, file);
  }

  /** FT-10: download a linked attachment of this thread. */
  @ExportAction({ category: 'uploaded_files' })
  @Get('threads/:id/attachments/:attachmentId')
  async downloadAttachment(@Auth() auth: AuthContext, @Param('id') id: string, @Param('attachmentId') attachmentId: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.messages.downloadAttachment(auth, id, attachmentId);
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    return r.file;
  }
}
