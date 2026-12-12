import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ProjectLinksService } from './project-links.service';

/**
 * The multi-project layer (m205): the links of one project, the link add/remove doors,
 * and the reverse view (the projects one register record is linked to).
 */
@Controller()
export class ProjectLinksController {
  constructor(private readonly links: ProjectLinksService) {}

  @Get('projects/:code/register-links')
  forProject(@Auth() auth: AuthContext, @Param('code') code: string) {
    return this.links.forProject(auth, code);
  }

  @Post('projects/:code/register-links')
  add(@Auth() auth: AuthContext, @Param('code') code: string, @Body() body: unknown) {
    return this.links.add(auth, code, body);
  }

  @Delete('projects/:code/register-links/:id')
  remove(@Auth() auth: AuthContext, @Param('code') code: string, @Param('id') id: string, @Body() body: unknown) {
    return this.links.remove(auth, code, id, body);
  }

  @Get('registers/:key/records/:id/projects')
  forRecord(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string) {
    return this.links.forRecord(auth, key, id);
  }
}
