import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { MarketplaceRequestsService } from './marketplace-requests.service';

/**
 * FT-32 PART 2 (contract 0.15.5073, migrations 9401/9402): the App Marketplace approval workflow (requester / approver /
 * installer) and the release records with the scan gate and the compatibility check. Every change has a reason, an
 * If-Match and an audit row; the doors in SQL enforce the same rules.
 */
@Controller('settings/marketplace')
export class MarketplaceRequestsController {
  constructor(private readonly svc: MarketplaceRequestsService) {}

  @Get('approvals')
  async approvals(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.approvals();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('approvals')
  async saveApprovals(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveApprovals(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('requests')
  requests(@Auth() auth: AuthContext, @Query('status') status?: string) {
    return this.svc.requests(status);
  }

  @Post('requests')
  request(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.request(body);
  }

  @Post('requests/:id/withdraw')
  @HttpCode(200)
  withdraw(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.withdraw(id, body);
  }

  @Put('requests/:id/decision')
  async decide(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.decide(id, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.row_version));
    return r;
  }

  @Post('requests/:id/apply')
  @HttpCode(200)
  async apply(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.apply(id, ifMatch);
    res.setHeader('ETag', etagHeader(r.row_version));
    return r;
  }

  @Get('releases')
  releases(@Auth() auth: AuthContext, @Query('card') card?: string) {
    return this.svc.releases(card);
  }

  @Post('releases')
  recordRelease(@Auth() auth: AuthContext, @Body() body: unknown) {
    void auth;
    return this.svc.recordRelease(body);
  }

  /** Item 7: the package itself, hashed and scanned by the server (multipart file + meta JSON). */
  @Post('releases/package')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 512 * 1024 * 1024, files: 1, fields: 10, parts: 12 } }))
  recordReleasePackage(@Auth() auth: AuthContext, @UploadedFile() file: { buffer: Buffer; originalname: string } | undefined, @Body() body: Record<string, unknown> | undefined) {
    void auth;
    return this.svc.recordReleasePackage(file, body?.meta);
  }

  @Post('releases/:id/rescan')
  @HttpCode(200)
  rescanRelease(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    void auth;
    return this.svc.rescanRelease(id, body);
  }

  @Put('releases/:id/enabled')
  async setReleaseEnabled(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.setReleaseEnabled(id, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.row_version));
    return r;
  }
}
