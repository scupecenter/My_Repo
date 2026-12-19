import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { RoleDto, RolesService } from './roles.service';

@Controller('roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  list(@Query() query: Record<string, unknown>): Promise<{ items: RoleDto[] }> {
    return this.roles.list(query);
  }

  @Post()
  @HttpCode(201)
  async create(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<RoleDto> {
    const role = await this.roles.create(auth, body);
    res.setHeader('ETag', etagHeader(role.version));
    return role;
  }

  @Get(':id')
  async get(@Param('id') id: string, @Res({ passthrough: true }) res: Response): Promise<RoleDto> {
    const role = await this.roles.get(id);
    res.setHeader('ETag', etagHeader(role.version));
    return role;
  }

  /** K-4 (DAY1-18): the responsibilities of one role — its default profile's grants, each with its module and screens. */
  @Get(':id/responsibilities')
  responsibilities(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.roles.responsibilities(auth, id);
  }

  @Patch(':id')
  async update(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response): Promise<RoleDto> {
    const role = await this.roles.update(auth, id, ifMatch, body);
    res.setHeader('ETag', etagHeader(role.version));
    return role;
  }
  /** 12311: impact preview before delete/disable of a position. */
  @Get(':id/impact')
  impact(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.roles.impact(auth, id);
  }

  /** 12311: safe delete of a position (refused while assigned); disable via PATCH instead. */
  @Delete(':id')
  @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    await this.roles.remove(auth, id, body);
  }

}
