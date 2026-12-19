import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { PasskeyItem, PasskeyPolicyDto, PasskeyService, PasskeySettingDto } from '../auth/passkeys.service';

/** Contract `settings` and `me` (0.15.194, migration 0294): the passkey setting (System Admin writes), the account holder's own passkeys, and the admin recovery. */
@Controller('settings/passkeys')
export class PasskeySettingController {
  constructor(private readonly svc: PasskeyService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<PasskeySettingDto> {
    const r = await this.svc.getSetting();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<PasskeySettingDto> {
    const r = await this.svc.setSetting(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('policy')
  async getPolicy(@Res({ passthrough: true }) res: Response): Promise<PasskeyPolicyDto> {
    const r = await this.svc.getPolicy();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('policy')
  async putPolicy(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<PasskeyPolicyDto> {
    const r = await this.svc.setPolicy(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Delete('policy')
  async deletePolicy(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Query() query: unknown, @Res({ passthrough: true }) res: Response): Promise<PasskeyPolicyDto> {
    const r = await this.svc.deletePolicy(auth, ifMatch, query);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}

@Controller()
export class PasskeyController {
  constructor(private readonly svc: PasskeyService) {}

  @Get('me/passkeys')
  mine(@Auth() auth: AuthContext): ReturnType<PasskeyService['mine']> {
    return this.svc.mine(auth);
  }

  @Post('me/passkeys/register/options')
  @HttpCode(200)
  options(@Auth() auth: AuthContext): Promise<Record<string, unknown>> {
    return this.svc.registerOptions(auth);
  }

  @Post('me/passkeys/register/verify')
  @HttpCode(200)
  verify(@Auth() auth: AuthContext, @Body() body: unknown): Promise<PasskeyItem> {
    return this.svc.registerVerify(auth, body);
  }

  @Delete('me/passkeys/:id')
  @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    await this.svc.removeMine(auth, id);
  }

  @Post('me/passkeys/step-up/options')
  @HttpCode(200)
  stepUpOptions(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.svc.stepUpOptions(auth, body);
  }

  @Post('me/passkeys/step-up/verify')
  @HttpCode(200)
  stepUpVerify(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.stepUpVerify(auth, body);
  }

  @Post('users/:id/passkeys/revoke')
  @HttpCode(200)
  adminRevoke(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown): Promise<{ revoked: number }> {
    return this.svc.adminRevoke(auth, id, body);
  }
}
