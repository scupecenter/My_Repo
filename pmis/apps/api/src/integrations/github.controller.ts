import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Query, Req, Headers } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/decorators';
import { problems } from '../common/problem';
import { GithubService } from './github.service';

/** FT-14 (migration 4263): GitHub integration, inbound only — PR/CI webhooks linked to tasks and records by reference. */
@Controller('integrations/github')
export class GithubController {
  constructor(private readonly svc: GithubService) {}

  /**
   * The webhook (no session). GitHub signs every delivery with the repository's secret; unknown or inactive
   * repositories answer 200 "ignored", and a known repository with a bad or missing signature answers the same
   * 200 "ignored" (REP1-P-M4), so the endpoint never confirms whether a repository is configured.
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

  /** Complete delete of a repository with its links and events (999985). */
  @Delete('repos/:id')
  deleteRepo(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.deleteRepo(id, body);
  }

  /** Test Connection: probe the provider identity with the sealed token, recorded for the exact fingerprint. */
  @Post('repos/:id/test')
  @HttpCode(200)
  testRepo(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.testRepo(id, body);
  }

  /** Write-back comment on the linked issue/PR. */
  @Post('repos/:id/comment')
  @HttpCode(200)
  commentRepo(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.commentRepo(id, body);
  }

  /** Native GitHub Releases publishing (package 32), idempotent by repository and tag. */
  @Post('repos/:id/release')
  @HttpCode(200)
  publishRelease(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.publishRelease(id, body);
  }

  /** Sync: pull every issue page (no 100 cap), apply field mapping locally. */
  @Post('repos/:id/sync')
  @HttpCode(200)
  syncRepo(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.syncRepo(id, body);
  }

  /** Failed deliveries (DLQ) awaiting retry for one repository. */
  @Get('repos/:id/dead-letters')
  @Header('Cache-Control', 'no-store')
  deadLetters(@Param('id') id: string) {
    return this.svc.deadLetters(id);
  }

  /** Requeue one dead-letter delivery (audited, reason required). */
  @Post('repos/:id/dead-letters/requeue')
  @HttpCode(200)
  requeueDeadLetter(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.requeueDeadLetter(id, body);
  }
}

/** GitLab/Bitbucket signed webhooks (package 52) on the same repository register as GitHub. */
@Controller('integrations/repos')
export class RepoProvidersController {
  constructor(private readonly svc: GithubService) {}

  @Public()
  @Post(':provider/webhook')
  @HttpCode(200)
  webhook(
    @Param('provider') provider: string,
    @Req() req: Request & { rawBody?: Buffer },
  ) {
    const headers: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v[0] : v;
    return this.svc.handleProviderWebhook(provider, headers, req.rawBody,
      (req.body ?? {}) as Record<string, unknown>, req.ip ?? null);
  }
}
