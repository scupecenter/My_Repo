import { Body, Controller, Get, Headers, HttpCode, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { etagHeader } from '../common/etag';
import { downloadHeaders } from '../documents/naming';
import { ConnectMobileService } from './connect-mobile.service';

/** Settings > Connect > Mobile (9732): the one Connect Mobile settings screen — the full contract under mobile.features. */
/** The keystore download response: file, length, fingerprint, serial and alias headers. */
function sendSigningKey(
  res: Response,
  r: { fileName: string; contentType: string; buffer: Buffer; fingerprint: string; serialNumber: string; alias: string },
): void {
  downloadHeaders(res, { name: r.fileName, contentType: r.contentType });
  res.setHeader('Content-Length', String(r.buffer.length));
  res.setHeader('X-Signing-Cert-Sha256', r.fingerprint);
  res.setHeader('X-Signing-Cert-Serial', r.serialNumber);
  res.setHeader('X-Signing-Key-Alias', r.alias);
  res.status(200).send(r.buffer);
}

@Controller()
export class ConnectMobileSettingsController {
  constructor(private readonly mobile: ConnectMobileService) {}

  @Get('settings/connect-mobile-features')
  async mobileSettings(@Res({ passthrough: true }) res: Response) {
    const r = (await this.mobile.featuresState()) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/connect-mobile-features')
  async setMobileSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.mobile.setFeatures(auth, ifMatch, body)) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /**
   * Generate the Android release signing keystore, persist it sealed as the one signing key, and download it
   * (PKCS#12). The response is the file itself, never cached; the certificate fingerprint and serial ride in
   * headers so the screen can show what was recorded. Replacing a different persisted key needs the body's
   * confirmChange, after the breaks-updates warning.
   */
  @Post('settings/connect-mobile-signing-key/generate')
  async generateSigningKey(@Auth() auth: AuthContext, @Body() body: unknown, @Res() res: Response) {
    const r = await this.mobile.generateSigningKey(auth, body);
    sendSigningKey(res, r);
  }

  /** Import an existing PKCS#12 keystore as the one persisted signing key; answers its public state. */
  @Post('settings/connect-mobile-signing-key/import')
  async importSigningKey(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mobile.importSigningKey(auth, body);
  }

  /** The persisted signing key's public state: alias, fingerprint, serial, source. Never the key itself. */
  @Get('settings/connect-mobile-signing-key/state')
  async signingKeyState() {
    return this.mobile.signingKeyState();
  }

  /**
   * Re-download the persisted keystore exactly as entered, as a backup copy. Never cached;
   * fingerprint, serial and alias ride in headers. The keystore password is never returned — not in a
   * header, not in the body: the admin keeps it with the password entered when the key
   * was generated or imported.
   */
  /** Delete the persisted signing key: sealed store and metadata removed together (step-up, reason, audited). */
  @Post('settings/connect-mobile-signing-key/delete')
  @HttpCode(200)
  async deleteSigningKey(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mobile.deleteSigningKey(auth, body);
  }

  @Post('settings/connect-mobile-signing-key/export')
  async exportSigningKey(@Auth() auth: AuthContext, @Body() body: unknown, @Res() res: Response) {
    const r = await this.mobile.exportSigningKey(auth, body);
    sendSigningKey(res, r);
  }
}
