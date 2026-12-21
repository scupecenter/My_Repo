import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { etagHeader } from '../common/etag';
import { MfaExemptionDto, TwoFactorChange, UserDetailDto, UsersService } from './users.service';
import type { PurgedUserDto, UserDto } from '../me/users.repo';

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query() query: Record<string, unknown>) {
    return this.users.list(auth, query);
  }

  @Get('deleted')
  listDeleted(@Auth() auth: AuthContext, @Query() query: Record<string, unknown>) {
    return this.users.listDeleted(auth, query);
  }

  @Post(':id/delete')
  @HttpCode(200)
  async softDelete(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const d = await this.users.softDelete(auth, id, ifMatch, body);
    res.setHeader('ETag', etagHeader(d.version));
    return d;
  }

  @Post(':id/restore')
  @HttpCode(200)
  async restore(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<UserDetailDto> {
    const d = await this.users.restore(auth, id, ifMatch, body);
    res.setHeader('ETag', etagHeader(d.version));
    return d;
  }

  @Post(':id/purge')
  @HttpCode(200)
  purge(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<PurgedUserDto> {
    return this.users.purge(auth, id, body);
  }

  @Get('picker')
  picker(@Query() query: Record<string, unknown>) {
    return this.users.picker(query);
  }

  @Post()
  @HttpCode(201)
  create(@Body() body: unknown): Promise<{ user: UserDto; temporary_password: string }> {
    return this.users.create(body);
  }

  @Get(':id/effective-access')
  effectiveAccess(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.users.effectiveAccess(auth, id);
  }

  @Get(':id')
  async get(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response): Promise<UserDetailDto> {
    const d = await this.users.get(auth, id);
    res.setHeader('ETag', etagHeader(d.version));
    return d;
  }

  @Patch(':id')
  async patch(
    @Auth() auth: AuthContext,
    @Param('id') id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<UserDetailDto> {
    const d = await this.users.patch(auth, id, ifMatch, body);
    res.setHeader('ETag', etagHeader(d.version));
    return d;
  }

  @Put(':id/org')
  async setOrg(
    @Auth() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<UserDetailDto> {
    const d = await this.users.setOrg(auth, id, body);
    res.setHeader('ETag', etagHeader(d.version));
    return d;
  }

  @Put(':id/two-factor')
  async setTwoFactor(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<TwoFactorChange> {
    res.setHeader('Cache-Control', 'no-store'); // the answer may carry the one-time enrolment code
    return this.users.setTwoFactor(auth, id, body);
  }

  @Put(':id/two-factor/enforced')
  setTwoFactorEnforced(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<{ two_factor: string; enforced: boolean }> {
    return this.users.setTwoFactorEnforced(auth, id, body);
  }

  @Post(':id/two-factor/reset')
  @HttpCode(200)
  async resetTwoFactor(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<TwoFactorChange> {
    res.setHeader('Cache-Control', 'no-store');
    return this.users.resetTwoFactor(auth, id, body);
  }

  @Post(':id/two-factor/enrol-code')
  @HttpCode(200)
  async issueEnrolCode(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<TwoFactorChange> {
    res.setHeader('Cache-Control', 'no-store');
    return this.users.issueEnrolCode(auth, id, body);
  }

  // 0143 (contract 0.15.60): the per-user MFA exemption (idm_set_mfa_exempt)
  @Get(':id/mfa-exemption')
  getMfaExemption(@Auth() auth: AuthContext, @Param('id') id: string): Promise<MfaExemptionDto> {
    return this.users.getMfaExemption(auth, id);
  }

  @Put(':id/mfa-exemption')
  setMfaExemption(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MfaExemptionDto> {
    return this.users.setMfaExemption(auth, id, body, false);
  }

  @Post(':id/mfa-exemption/revoke')
  @HttpCode(200)
  revokeMfaExemption(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<MfaExemptionDto> {
    return this.users.setMfaExemption(auth, id, body, true);
  }

  @Post(':id/password-reset')
  @HttpCode(200)
  reset(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<{ temporary_password: string }> {
    return this.users.resetPassword(auth, id, body);
  }

  /** SEC27-04: issue a one-time recovery code (admin channel). Shown once: never cached. */
  @Post(':id/account-recovery')
  @HttpCode(200)
  async accountRecovery(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<{ recovery_code: string; identifier: string; expires_at: Date }> {
    res.setHeader('Cache-Control', 'no-store');
    return this.users.issueRecoveryCode(auth, id, body);
  }

  /** SEC27-04: unlock a temporarily or permanently locked account (another admin, reason, step-up). */
  @Post(':id/unlock')
  @HttpCode(200)
  unlock(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<{ unlocked: boolean; was_temporary: boolean; was_permanent: boolean }> {
    return this.users.unlockAccount(auth, id, body);
  }
}
