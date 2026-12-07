import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Query, Req, Headers } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/decorators';
import { problems } from '../common/problem';
import { GithubService } from './github.service';

/** FT-14 (migration 4263): GitHub integration, inbound only — PR/CI webhooks linked to tasks and records by reference. FT-14 (migration 4271): the per-repository API token scope on top of it. */
@Controller('integrations/github')
export class GithubController {
  constructor(private readonly svc: GithubService) {}

  /**
   * The webhook (no session). GitHub signs every delivery with the repository's secret; unknown or inactive
   * repositories answer 200 "ignored", a known repository with a bad signature answers 401.
   */
  @Public()
  @Post('webhook')
  @HttpCode(200)
  webhook(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers('x-github-event') event: string | undefined,
    @Headers('x-github-delivery') delivery: string | undefined,
    @Headers('x-hub-signature-256') signature: string | undefined,
  ) {
    return this.svc.handleWebhook(event ?? '', delivery ?? '', signature, req.rawBody, (req.body ?? {}) as Record<string, unknown>, req.ip ?? null);
  }

  /** The PRs linked to a task (`?task_id=`) or a register record (`?register=&record_id=`). */
  @Get('links')
  @Header('Cache-Control', 'no-store')
  links(@Query('task_id') taskId: string | undefined, @Query('register') register: string | undefined, @Query('record_id') recordId: string | undefined) {
    if (taskId) return this.svc.linksForTask(taskId);
    if (register && recordId) return this.svc.linksForRecord(register, recordId);
    throw problems.validation([{ path: '', code: 'invalid', message: 'Use ?task_id= or ?register=&record_id=.' }]);
  }
}

/** The repository settings (System Admin): which repositories may post webhooks, and their secrets. */
@Controller('settings/integrations/github')
export class GithubAdminController {
  constructor(private readonly svc: GithubService) {}

  @Get('repos')
  @Header('Cache-Control', 'no-store')
  listRepos() {
    return this.svc.listRepos();
  }

  /** Creates or updates a repository (saving again rotates the webhook secret). */
  @Post('repos')
  saveRepo(@Body() body: unknown) {
    return this.svc.saveRepo(body);
  }

  /** Deletes a repository (refused while PR links exist). */
  @Delete('repos/:id')
  deleteRepo(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.deleteRepo(id, body);
  }

  /** Stores (or rotates, on a second save) the repository's GitHub API token (System Admin). */
  @Post('repos/:id/token')
  saveToken(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.saveToken(id, body);
  }

  /** Clears the stored GitHub API token (System Admin). */
  @Delete('repos/:id/token')
  revokeToken(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.revokeToken(id, body);
  }

  /** Proves the stored token against GitHub with one read-only GET (System Admin). */
  @Post('repos/:id/token/test')
  @HttpCode(200)
  testToken(@Param('id') id: string) {
    return this.svc.testToken(id);
  }
}
