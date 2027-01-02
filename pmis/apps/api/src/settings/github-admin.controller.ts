import { Body, Controller, Delete, Get, Header, Param, Post } from '@nestjs/common';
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

  /** Deletes a repository (refused while PR links exist). */
  @Delete('repos/:id')
  deleteRepo(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.deleteRepo(id, body);
  }
}
