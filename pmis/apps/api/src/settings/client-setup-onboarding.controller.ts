import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ClientSetupOnboardingService } from './client-setup-onboarding.service';

/** Settings > Client Setup: migration/import and the commercial checklist (contract tag `settings`, 0.15.10870). Admin only, off by default. */
@Controller('settings/client-setup')
export class ClientSetupOnboardingController {
  constructor(private readonly svc: ClientSetupOnboardingService) {}

  @Get('migration-import')
  async getMigration(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getMigration();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('migration-import')
  async putMigration(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putMigration(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('migration-import/entities')
  entities() {
    return this.svc.entities();
  }

  @Post('migration-import/runs')
  async createRun(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.createRun(body, auth.user.id);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('migration-import/runs')
  listRuns(@Query() q: Record<string, unknown>) {
    return this.svc.listRuns(q);
  }

  @Get('migration-import/runs/:id')
  async getRun(@Param('id') id: string, @Query() q: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getRun(id, q);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Post('migration-import/runs/:id/apply')
  @HttpCode(200)
  async applyRun(@Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.applyRun(id, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Post('migration-import/runs/:id/undo')
  @HttpCode(200)
  async undoRun(@Param('id') id: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.undoRun(id, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('migration-import/runs/:id/report.csv')
  async reportCsv(@Param('id') id: string, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const { name, body } = await this.svc.reportCsv(id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    return new StreamableFile(Buffer.from(body, 'utf8'));
  }

  @Get('commercial-checklist')
  async getChecklist(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getChecklist();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('commercial-checklist')
  async putChecklist(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putChecklist(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('commercial-checklist/items')
  checklistItems() {
    return this.svc.checklistItems();
  }

  @Post('commercial-checklist/items')
  addChecklistItem(@Body() body: unknown) {
    return this.svc.addChecklistItem(body);
  }

  @Patch('commercial-checklist/items/:id')
  patchChecklistItem(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.patchChecklistItem(id, body);
  }

  @Post('commercial-checklist/reset')
  @HttpCode(200)
  resetChecklist(@Body() body: unknown) {
    return this.svc.resetChecklist(body);
  }
}
