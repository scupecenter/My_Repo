import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { BulkResultDto, GroupDetailDto, GroupsService } from './groups.service';

@Controller('groups')
export class GroupsController {
  constructor(private readonly groups: GroupsService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query() query: Record<string, unknown>) {
    return this.groups.list(auth, query);
  }

  @Post()
  @HttpCode(201)
  async create(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<GroupDetailDto> {
    const g = await this.groups.create(auth, body);
    res.setHeader('ETag', etagHeader(g.version));
    return g;
  }

  @Get(':id')
  async get(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response): Promise<GroupDetailDto> {
    const g = await this.groups.get(auth, id);
    res.setHeader('ETag', etagHeader(g.version));
    return g;
  }

  @Patch(':id')
  async update(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<GroupDetailDto> {
    const g = await this.groups.update(auth, id, ifMatch, body);
    res.setHeader('ETag', etagHeader(g.version));
    return g;
  }

  @Post(':id/members')
  @HttpCode(200)
  add(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<BulkResultDto> {
    return this.groups.addMembers(auth, id, body);
  }

  @Delete(':id/members/:userId')
  @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Param('id') id: string, @Param('userId') userId: string, @Query('reason') reason: unknown): Promise<void> {
    await this.groups.removeMember(auth, id, userId, reason);
  }

  @Patch(':id/members/:userId')
  @HttpCode(204)
  async setEnd(@Auth() auth: AuthContext, @Param('id') id: string, @Param('userId') userId: string, @Body() body: unknown): Promise<void> {
    await this.groups.setMemberEnd(auth, id, userId, body);
  }
}
