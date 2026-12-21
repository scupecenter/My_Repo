import { Body, Controller, Delete, Get, Headers, Param, Post, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { PasswordPolicyDto, PasswordPolicyExemptionDto, PasswordPolicyPublicDto, PasswordPolicyService } from './password-policy.service';

/**
 * Contract `settings` (migration 9638): GET and PUT /settings/password-policy, the password policy (System Admin only), and
 * GET /settings/password-policy/public, the public read of only what a password form shows. The public route is cached
 * for 30 seconds and rate limited per address; it carries no version, no audit data and nothing about users.
 */
@Controller('settings/password-policy')
export class PasswordPolicyController {
  constructor(private readonly svc: PasswordPolicyService) {}

  @Public()
  @Get('public')
  async publicConfig(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<PasswordPolicyPublicDto> {
    const r = await this.svc.publicConfig(req.ip ?? null);
    res.setHeader('Cache-Control', 'public, max-age=30');
    return r;
  }

  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<PasswordPolicyDto> {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<PasswordPolicyDto> {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** Documented per-user exceptions: System Admin, reason, step-up, audited (migration 9638, SEC27). */
  @Get('exemptions')
  async exemptions(): Promise<{ items: PasswordPolicyExemptionDto[] }> {
    return this.svc.listExemptions();
  }

  @Post('exemptions')
  async grantExemption(@Auth() auth: AuthContext, @Body() body: unknown): Promise<{ items: PasswordPolicyExemptionDto[] }> {
    return this.svc.grantExemption(auth, body);
  }

  @Delete('exemptions/:userId')
  async revokeExemption(@Auth() auth: AuthContext, @Param('userId') userId: string, @Body() body: unknown): Promise<{ items: PasswordPolicyExemptionDto[] }> {
    return this.svc.revokeExemption(auth, userId, body);
  }
}
