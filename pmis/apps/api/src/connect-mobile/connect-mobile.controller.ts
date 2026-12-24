import { Body, Controller, Get, Headers, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { downloadHeaders } from '../documents/naming';
import { Auth, Public } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ConnectMobileService } from './connect-mobile.service';

/**
 * Connect Mobile device and sync doors (9732): a person registers only their own devices, sends only their own
 * queued offline actions, and the provider keys are admin-entered and write-only.
 */
@Controller()
export class ConnectMobileController {
  constructor(private readonly mobile: ConnectMobileService) {}

  /** Which role interface applies to the caller (narrow projection; guests may read it too). */
  @Get('connect-mobile/interface')
  interfaceState(@Auth() auth: AuthContext) {
    return this.mobile.interfaceState(auth);
  }

  @Post('connect-mobile/push/register')
  @HttpCode(200)
  register(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mobile.registerDevice(auth, body);
  }

  @Post('connect-mobile/push/unregister')
  @HttpCode(200)
  unregister(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mobile.unregisterDevice(auth, body);
  }

  @Get('connect-mobile/devices')
  devices() {
    return this.mobile.myDevices();
  }

  @Post('connect-mobile/sync/actions')
  @HttpCode(200)
  sync(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mobile.syncActions(auth, body);
  }

  @Get('connect-mobile/app-releases')
  appReleases() {
    return this.mobile.appReleases();
  }

  /** The finished build registers itself in the App Marketplace; raw file bytes, no session. */
  @Public()
  @Post('connect-mobile/build-release')
  @HttpCode(200)
  buildRelease(@Headers() headers: Record<string, string | string[] | undefined>, @Req() req: Request) {
    // Only the raw-bytes parser for this route produces a Buffer. Anything else a caller
    // smuggles in (string/array/object parameter tampering) becomes an empty buffer,
    // which the service refuses; the bytes handed on are a fresh copy, never the
    // request parameter object itself.
    const raw: unknown = req.body;
    const body = raw instanceof Buffer ? Buffer.from(raw) : Buffer.alloc(0);
    return this.mobile.buildRelease(headers, body);
  }

  /** Download the enabled marketplace build file of one platform (signed-in users). */
  @Get('connect-mobile/app-releases/:platform/download')
  async appReleaseDownload(@Param('platform') platform: string, @Res() res: Response) {
    const r = await this.mobile.appReleaseDownload(platform);
    downloadHeaders(res, { name: r.fileName, contentType: r.contentType });
    if (r.sizeBytes > 0) res.setHeader('Content-Length', String(r.sizeBytes));
    if (r.sha256) res.setHeader('X-File-Sha256', r.sha256);
    res.status(200);
    r.stream.pipe(res);
  }

  /** The build runner exchanges its one-time token for the sealed inventory; no session. */
  @Public()
  @Post('connect-mobile/build-inventory')
  @HttpCode(200)
  buildInventory(@Body() body: unknown) {
    return this.mobile.buildInventory(body);
  }
}
