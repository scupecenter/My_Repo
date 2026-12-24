import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { PmoRegisterTemplatesService, type PmoRegisterTemplateDto } from './pmo-register-templates.service';

/** PMO register templates (contract 0.15.10423): starter rows for the PMO registers. */
@Controller('pmo-register-templates')
export class PmoRegisterTemplatesController {
  constructor(private readonly svc: PmoRegisterTemplatesService) {}

  private tag(res: Response, r: PmoRegisterTemplateDto): PmoRegisterTemplateDto {
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get()
  list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.list(auth, q);
  }

  @Post()
  @HttpCode(201)
  async save(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.svc.save(auth, body));
  }

  @Patch(':id')
  async update(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.svc.update(auth, id, ifMatch, body));
  }

  @Post(':id/default')
  @HttpCode(200)
  setDefault(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.setDefault(auth, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  archive(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.archive(auth, id, body);
  }

  @Post(':id/apply')
  @HttpCode(201)
  apply(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.apply(auth, id, body);
  }

  // --- Content library (9928): AI prompts, letters, minutes, reports, common mistakes ---
  @Get('content/settings')
  contentSettings(@Auth() auth: AuthContext) { return this.svc.contentSettings(auth); }
  @Put('content/settings')
  saveContentSettings(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveContentSettings(auth, body); }
  @Get('content')
  content(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) { return this.svc.content(auth, q); }
  @Post('content')
  @HttpCode(200)
  saveContent(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveContent(auth, body); }
}
