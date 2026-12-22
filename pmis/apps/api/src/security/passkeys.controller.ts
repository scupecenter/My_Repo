import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { PasskeyItem, PasskeyService } from '../auth/passkeys.service';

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

  @Post('users/:id/passkeys/revoke')
  @HttpCode(200)
  adminRevoke(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown): Promise<{ revoked: number }> {
    return this.svc.adminRevoke(auth, id, body);
  }
}
