import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { PublicFormsService } from './public-forms.service';

/**
 * I-5 (4243, contract 0.15.4248): the public side is /public/forms/:token (read) and /public/forms/:token/submit (no session, limited per address, no-store).
 * The settings side is System Admin: the switch and limits, the forms. Review is for an admin or an entry holder of the form's register and site region.
 */
/** The public answers are never cached, indexed or leaked through the Referer header (the token is in the address). */
const noIndex = (res: Response) => { res.setHeader('Cache-Control', 'no-store'); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('X-Robots-Tag', 'noindex, nofollow'); };

@Controller()
export class PublicFormsController {
  constructor(private readonly svc: PublicFormsService) {}

  @Public()
  @Get('public/forms/:token')
  async publicRead(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('token') token: string) {
    noIndex(res);
    return this.svc.publicRead(token, req.ip ?? null);
  }

  @Public()
  @Post('public/forms/:token/submit')
  @HttpCode(201)
  async publicSubmit(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('token') token: string, @Body() body: unknown) {
    noIndex(res);
    return this.svc.publicSubmit(token, req.ip ?? null, body);
  }

  @Get('settings/public-forms')
  async config(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.config();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/public-forms')
  async setConfig(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.setConfig(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('public-forms')
  list() { return this.svc.list(); }

  @Post('public-forms')
  @HttpCode(201)
  create(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.create(auth, body); }

  @Put('public-forms/:id')
  update(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.svc.update(auth, id, body); }

  @Get('public-forms/submissions')
  submissions(@Query() q: Record<string, unknown>) { return this.svc.submissions(q); }

  @Post('public-forms/submissions/:id/review')
  review(@Param('id') id: string, @Body() body: unknown) { return this.svc.review(id, body); }
}
