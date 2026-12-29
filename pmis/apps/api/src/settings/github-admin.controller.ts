import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import { GithubService } from '../integrations/github.service';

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

  /** Write-back comment on the linked issue/PR (dedupe by content hash). */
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

  /** Requeue one dead-letter delivery: replays the stored payload (audited, reason required). */
  @Post('repos/:id/dead-letters/requeue')
  @HttpCode(200)
  requeueDeadLetter(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.requeueDeadLetter(id, body);
  }
}
