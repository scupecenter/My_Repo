import { Body, Controller, Get, Headers, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { SigninBlockDto, SigninBlockPublicDto, SigninBlockService } from './signin-block.service';

/**
 * Contract `settings` (migration 0904): GET and PUT /settings/signin-block, the sign-in block (System Admin only), and
 * GET /settings/signin-block/public, the public read of only what the sign-in page shows. The public route is cached
 * for 30 seconds and rate limited per address; it carries no version, no audit data and nothing about users.
 */
@Controller('settings/signin-block')
export class SigninBlockController {
  constructor(private readonly svc: SigninBlockService) {}

  @Public()
  @Get('public')
  async publicConfig(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<SigninBlockPublicDto> {
    const r = await this.svc.publicConfig(req.ip ?? null);
    res.setHeader('Cache-Control', 'public, max-age=30');
    return r;
  }

  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<SigninBlockDto> {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<SigninBlockDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
