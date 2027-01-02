import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { QrLabelsService } from './qr-labels.service';

/** Signed QR labels (trust item 19): issue, scan-verify, revoke. Public verify is a settings choice per family, off by default. */
@Controller('qr-labels')
export class QrLabelsController {
  constructor(private readonly svc: QrLabelsService) {}

  @Post('issue') @HttpCode(200)
  issue(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.issue(auth, body); }

  @Get('verify')
  verify(@Query('token') token: string) { return this.svc.verify(token ?? ''); }

  @Public() @Get('public-verify')
  publicVerify(@Query('token') token: string) { return this.svc.verify(token ?? '', { publicDoor: true }); }

  @Post('scan') @HttpCode(200)
  scan(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.scan(auth, body); }

  @Post(':jti/revoke') @HttpCode(200)
  revoke(@Auth() auth: AuthContext, @Param('jti', new ParseUUIDPipe()) jti: string, @Body() body: unknown) {
    return this.svc.revoke(auth, jti, body);
  }
}
