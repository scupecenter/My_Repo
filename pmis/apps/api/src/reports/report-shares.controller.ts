import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Auth, Public } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';
import { etagHeader } from '../common/etag';
import { problems } from '../common/problem';
import { ExportAction } from '../security/export-lock';
import { ReportSharesService } from './report-shares.service';

const PER_MINUTE = 30;

/** R2-12: expiring read-only report links. The switch is OFF by default (Settings > Data > Reports). */
@Controller()
export class ReportSharesController {
  constructor(private readonly svc: ReportSharesService, private readonly limiter: RateLimiter) {}

  @Get('settings/reports/public-share')
  async getSwitch(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSwitch();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/reports/public-share')
  async putSwitch(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSwitch(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('reports/shares')
  list() {
    return this.svc.list();
  }

  @Delete('reports/shares/:id')
  @HttpCode(204)
  async revoke(@Param('id') id: string): Promise<void> {
    await this.svc.revoke(id);
  }

  /** A link to the saved figures of this run. A file-out action: the export lock applies. */
  @ExportAction()
  @Post('reports/:key/share')
  create(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown) {
    return this.svc.create(auth, key, body);
  }

  /** No session. Rate limited per address; never cached; no search engine; nothing else on the page can load. */
  @Public()
  @Get('public/reports/:token')
  async open(@Req() req: Request, @Param('token') token: string, @Res() res: Response): Promise<void> {
    const wait = await this.limiter.hit(`report-share:${req.ip ?? 'unknown'}`, PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    const html = await this.svc.open(token);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'");
    res.type('html').send(html);
  }
}
