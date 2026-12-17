import { Body, Controller, Get, Headers, Param, ParseIntPipe, Patch, Put, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { LoginPageDto, LoginPagePublicDto, LoginPageService } from './login-page.service';
import { downloadHeaders } from '../documents/naming';

/**
 * Contract `settings` (0.15.97, migration 0197): GET and PUT /settings/login-page, the sign-in page settings, and
 * GET /settings/login-page/public, the public read of only what the sign-in page shows. The public route is cached
 * for 30 seconds and rate limited per address; it carries no version, no audit data and nothing about users.
 */
@Controller('settings/login-page')
export class LoginPageController {
  constructor(private readonly svc: LoginPageService) {}

  @Public()
  @Get('public')
  async publicConfig(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<LoginPagePublicDto> {
    const r = await this.svc.publicConfig(req.ip ?? null);
    res.setHeader('Cache-Control', 'public, max-age=30');
    return r;
  }

  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<LoginPageDto> {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<LoginPageDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** 0828: upload a background image into slot 1 to 6 (multipart `file` + `reason`); same types and size as the workspace logo. The parser ceiling is the top of the branding_image_max_kb range; the service validates against the setting (0.15.4875). */
  @Put('background/:slot')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 2048 * 1024 + 4096, files: 1, fields: 5, parts: 8 } }))
  async putBackground(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Param('slot', ParseIntPipe) slot: number, @UploadedFile() file: { mimetype: string; buffer: Buffer } | undefined, @Body() body: Record<string, unknown> | undefined, @Res({ passthrough: true }) res: Response): Promise<LoginPageDto> {
    const r = await this.svc.putBackground(auth, ifMatch, slot, file, body?.reason);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** 0828: show or hide a background image (hide never delete). */
  @Patch('background/:slot')
  async setBackgroundEnabled(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Param('slot', ParseIntPipe) slot: number, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<LoginPageDto> {
    const r = await this.svc.setBackgroundEnabled(auth, ifMatch, slot, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** 0828: the bytes of an enabled background image (no session), only while the images are the chosen background. */
  @Public()
  @Get('background/:slot')
  async background(@Param('slot', ParseIntPipe) slot: number, @Req() req: Request, @Res() res: Response): Promise<void> {
    const a = await this.svc.publicBackground(slot, req.ip ?? null);
    res.setHeader('ETag', etagHeader(a.version));
    downloadHeaders(res, { contentType: a.mime, inline: true, cacheControl: 'public, max-age=30' });
    if (a.mime === 'image/svg+xml') res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.end(a.bytes);
  }
}
