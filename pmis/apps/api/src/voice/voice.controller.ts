import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { memoryStorage } from 'multer';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader, parseIfMatch } from '../common/etag';
import { IdempotencyService } from '../db/idempotency.service';
import { VoiceService } from './voice.service';
import { downloadHeaders } from '../documents/naming';
import { parseRange } from './voice-sniff';

type Json = Record<string, unknown>;
const voiceUpload = () => FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 + 1024, files: 1, fields: 6, parts: 8 } });

/** Voice notes (contract 0.15.2520, tag voice). Off by default. Settings are admin.settings doors; the rest follow the rights of the record. */
@Controller()
export class VoiceController {
  constructor(private readonly svc: VoiceService, private readonly idem: IdempotencyService) {}

  private tag(res: Response, v: Json): Json {
    if (typeof v.version === 'number') res.setHeader('ETag', etagHeader(v.version));
    return v;
  }

  @Get('voice-notes/config')
  async config(@Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.svc.config());
  }

  @Put('voice-notes/config')
  async saveConfig(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.svc.saveConfig(parseIfMatch(ifMatch), body));
  }

  @Get('voice-notes/provider')
  providerDashboard() {
    return this.svc.providerDashboard();
  }

  @Post('voice-notes/config/test')
  @HttpCode(200)
  testProvider(@Body() body: unknown) {
    return this.svc.testProvider(body);
  }

  @Post('voice-notes/:id/transcribe')
  @HttpCode(200)
  transcribe(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: { reason?: string }) {
    return this.svc.transcribe(id, body?.reason ?? 'transcribe voice note');
  }

  @Get('voice-notes')
  list(@Query() q: unknown) {
    return this.svc.list(q);
  }

  @Post('voice-notes')
  @HttpCode(201)
  @UseInterceptors(voiceUpload())
  add(@Auth() auth: AuthContext, @UploadedFile() file: { buffer: Buffer } | undefined, @Body() body: Record<string, unknown> | undefined, @Headers('idempotency-key') key: string | undefined) {
    // a note recorded in the field and replayed after a lost answer is stored once
    const sha = file ? createHash('sha256').update(file.buffer).digest('hex') : null;
    return this.idem.run(auth.user.id, 'addVoiceNote', key, { sha, fields: body ?? null }, () => this.svc.add(file, body));
  }

  @Get('voice-notes/:id/audio')
  async audio(@Param('id', new ParseUUIDPipe()) id: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const a = await this.svc.audio(id);
    downloadHeaders(res, { name: 'voice-note', contentType: a.mime, inline: true, cacheControl: 'private, max-age=300' });
    res.setHeader('Accept-Ranges', 'bytes');
    const r = parseRange(req.headers.range, a.buffer.length);
    if (r === 'invalid') {
      res.status(416).setHeader('Content-Range', `bytes */${a.buffer.length}`);
      return new StreamableFile(Buffer.alloc(0), { type: a.mime, length: 0 });
    }
    if (r) {
      res.status(206).setHeader('Content-Range', `bytes ${r.start}-${r.end}/${a.buffer.length}`);
      const part = a.buffer.subarray(r.start, r.end + 1);
      return new StreamableFile(part, { type: a.mime, length: part.length });
    }
    return new StreamableFile(a.buffer, { type: a.mime, length: a.buffer.length });
  }

  @Put('voice-notes/:id/transcript')
  setTranscript(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.svc.setTranscript(id, body);
  }

  @Post('voice-notes/:id/withdraw')
  @HttpCode(204)
  async withdraw(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    await this.svc.withdraw(id, body);
  }

  @Post('admin/voice-notes/purge')
  @HttpCode(200)
  purge(@Body() body: unknown) {
    return this.svc.purge(body);
  }
}
