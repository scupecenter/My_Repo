import { Body, CallHandler, Controller, ExecutionContext, Get, Headers, HttpCode, Injectable, NestInterceptor, Param, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { diskStorage } from 'multer';
import { Observable, finalize } from 'rxjs';
import { problems } from '../common/problem';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { MarketplaceRequestsService } from './marketplace-requests.service';

/**
 * One package upload at a time, process-wide (Strix 2026-12-18): a release package may be
 * 512 MB, so it is streamed to a private temp directory on disk, never held in memory, and a
 * second concurrent upload is refused with 429 instead of multiplying disk (or memory) use.
 * The temp directory is removed when the request finishes, whatever the outcome.
 */
@Injectable()
class PackageUploadGate implements NestInterceptor {
  private static inFlight = 0;
  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (PackageUploadGate.inFlight >= 1) throw problems.rateLimited(30);
    PackageUploadGate.inFlight += 1;
    const req = ctx.switchToHttp().getRequest<{ file?: { path?: string }; packageUploadDir?: string }>();
    return next.handle().pipe(finalize(() => {
      PackageUploadGate.inFlight -= 1;
      // The destination directory is recorded before multer writes a byte, so a refused or
      // oversize upload (no req.file, a partial file on disk) is cleaned up exactly like a
      // finished one; repeated partial uploads cannot fill the disk 512 MB at a time.
      const dir = req.packageUploadDir ?? (req.file?.path ? dirname(req.file.path) : undefined);
      if (dir) void fs.rm(dir, { recursive: true, force: true }).catch((err: unknown) => { console.warn('[p1] marketplace-requests.controller.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    }));
  }
}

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

  /** Item 7: the package itself, hashed and scanned by the server (multipart file + meta JSON).
   * Streamed to a private temp directory (mode 0700) under the gate above: at most one upload
   * and at most 512 MB on disk, 0 bytes of package held in process memory. */
  @Post('releases/package')
  @UseInterceptors(
    PackageUploadGate,
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (req, _file, cb) => {
          fs.mkdtemp(join(tmpdir(), 'sham-pkg-')).then((dir) => {
            (req as { packageUploadDir?: string }).packageUploadDir = dir;
            cb(null, dir);
          }, (e: Error) => cb(e, ''));
        },
        filename: (_req, _file, cb) => cb(null, randomUUID()),
      }),
      limits: { fileSize: 512 * 1024 * 1024, files: 1, fields: 10, parts: 12 },
    }),
  )
  recordReleasePackage(@Auth() auth: AuthContext, @UploadedFile() file: { path: string; size: number; originalname: string } | undefined, @Body() body: Record<string, unknown> | undefined) {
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
