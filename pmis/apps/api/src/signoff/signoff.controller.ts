import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ExportAction } from '../security/export-lock';
import { SignoffService } from './signoff.service';

/** ENG-15 (0.15.1453): electronic sign-off of documents with a stamp on a copy. A draft: the switch is off by default. */
@Controller()
export class SignoffController {
  constructor(private readonly svc: SignoffService) {}

  @Get('signoff-settings')
  view() {
    return this.svc.publicView();
  }

  @Get('settings/document-signoff')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/document-signoff')
  async putSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('documents/signoffs')
  list(@Auth() auth: AuthContext, @Query('kind') kind: string | undefined, @Query('ref') ref: string | undefined) {
    return this.svc.list(auth, kind, ref);
  }

  @Post('documents/signoffs')
  @HttpCode(201)
  sign(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.sign(auth, body);
  }

  @Post('documents/signoffs/revocations')
  @HttpCode(201)
  revoke(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.revoke(auth, body);
  }

  @Post('documents/signoffs/lifecycle')
  @HttpCode(201)
  lifecycle(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.lifecycle(auth, body);
  }

  @Get('documents/signoffs/:id/verify')
  verify(@Param('id') id: string, @Query('presented_sha256') presented: string | undefined) {
    return this.svc.verify(id, presented);
  }

  @Post('documents/signoffs/:id/verify')
  @HttpCode(200)
  recordVerification(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: { presented_sha256?: string } | undefined) {
    return this.svc.recordVerification(auth, id, body?.presented_sha256);
  }

  @Get('settings/trust-policy')
  trustPolicy(@Query() q: Record<string, string | undefined>) {
    return this.svc.trustPolicy(q);
  }

  @Put('settings/trust-policy')
  putTrustPolicy(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.putTrustPolicy(auth, body);
  }

  @Post('settings/trust-policy/exceptions')
  @HttpCode(201)
  postTrustException(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.postTrustException(auth, body);
  }

  @Put('settings/trust-activation')
  putTrustActivation(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveTrustActivation(auth, body);
  }

  @Post('settings/trust-activation/test')
  @HttpCode(200)
  testTrustActivation(@Auth() auth: AuthContext) {
    return this.svc.testTrustActivation(auth);
  }

  @Post('settings/trust-activation/anchor')
  @HttpCode(200)
  anchorTrustChain(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.anchorTrustChain(auth, body);
  }

  @Post('settings/trust-activation/wipe')
  @HttpCode(200)
  wipeTrustActivation(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.wipeTrustActivation(auth, body);
  }

  @Post('documents/trust/key-purposes/status')
  @HttpCode(200)
  setKeyPurposeStatus(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.setKeyPurposeStatus(auth, body);
  }

  @Get('documents/trust/key-purposes')
  keyPurposes() {
    return this.svc.keyPurposes();
  }

  @Get('documents/trust/evidence')
  evidence(@Query('kind') kind: string | undefined, @Query('ref') ref: string | undefined) {
    return this.svc.evidence(kind, ref);
  }

  @ExportAction()
  @Get('documents/signoffs/:id/copy')
  async copy(@Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.copy(id);
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    return r.file;
  }
}
