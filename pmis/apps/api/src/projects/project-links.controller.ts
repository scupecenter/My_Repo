import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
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

  @Get('projects/:projectId/register-links')
  forProject(@Auth() auth: AuthContext, @Param('projectId') projectId: string) {
    return this.links.forProject(auth, projectId);
  }

  @Get('projects/:projectId/register-links/page')
  pageForProject(@Auth() auth: AuthContext, @Param('projectId') projectId: string, @Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    return this.links.pageForProject(auth, projectId, cursor, limit);
  }

  @Post('projects/:projectId/register-links')
  add(@Auth() auth: AuthContext, @Param('projectId') projectId: string, @Body() body: unknown) {
    return this.links.add(auth, projectId, body);
  }

  @Delete('projects/:projectId/register-links/:linkId')
  remove(@Auth() auth: AuthContext, @Param('projectId') projectId: string, @Param('linkId') linkId: string, @Body() body: unknown) {
    return this.links.remove(auth, projectId, linkId, body);
  }

  @Get('registers/:key/records/:id/projects')
  forRecord(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string) {
    return this.links.forRecord(auth, key, id);
  }
}
