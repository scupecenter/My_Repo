import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { UiProfileDefaultDto, UiProfileDto, UiProfilesService } from './ui-profiles.service';

/** Favourite UI profile (contract 0.15.881, migration 0881). Everything here is the caller's own. */
@Controller('ui-profiles')
export class UiProfilesController {
  constructor(private readonly svc: UiProfilesService) {}

  @Get()
  list(): Promise<{ items: UiProfileDto[] }> {
    return this.svc.list();
  }

  @Post()
  @HttpCode(201)
  save(@Body() body: unknown): Promise<UiProfileDto> {
    return this.svc.save(body);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown): Promise<UiProfileDto> {
    return this.svc.update(id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  archive(@Param('id') id: string): Promise<UiProfileDto> {
    return this.svc.archive(id);
  }
}

/** Contract 0.15.881: GET and PUT /settings/ui-profile-default, the admin default of the display choices a device has not set. */
@Controller('settings/ui-profile-default')
export class UiProfileDefaultController {
  constructor(private readonly svc: UiProfilesService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<UiProfileDefaultDto> {
    const r = await this.svc.getDefault();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<UiProfileDefaultDto> {
    const r = await this.svc.setDefault(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
