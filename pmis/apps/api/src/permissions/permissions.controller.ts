import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { PermissionsService, ProfileDto } from './permissions.service';

@Controller()
export class PermissionsController {
  constructor(private readonly permissions: PermissionsService) {}

  @Post('access-requests')
  @HttpCode(201)
  requestAccess(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.permissions.requestAccess(auth, body);
  }

  @Get('access-requests')
  listRequests(@Auth() auth: AuthContext, @Query() query: Record<string, unknown>) {
    return this.permissions.listRequests(auth, query);
  }

  @Get('access-requests/texts')
  async getTexts(@Res({ passthrough: true }) res: Response) {
    const r = await this.permissions.getTexts();
    res.setHeader('ETag', etagHeader(Number(r.version)));
    return r;
  }

  @Put('access-requests/texts')
  async putTexts(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.permissions.putTexts(ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version)));
    return r;
  }

  @Post('access-requests/:id/decision')
  @HttpCode(204)
  async decideRequest(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    await this.permissions.decideRequest(auth, id, body);
  }

  /** K-4 (N-045): one click grants View on the request's module to a profile and marks the request granted. */
  @Post('access-requests/:id/grant')
  @HttpCode(204)
  async grantRequest(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    await this.permissions.grantRequest(auth, id, body);
  }

  @Get('permissions/unopenable-modules')
  unopenable(@Auth() auth: AuthContext) {
    return this.permissions.unopenableModules(auth);
  }

  @Get('permissions/catalogue')
  catalogue() {
    return this.permissions.catalogue();
  }

  @Get('permission-profiles')
  list(@Auth() auth: AuthContext, @Query() query: Record<string, unknown>): Promise<{ items: ProfileDto[] }> {
    return this.permissions.list(auth, query);
  }

  @Post('permission-profiles')
  @HttpCode(201)
  async create(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<ProfileDto> {
    const p = await this.permissions.create(auth, body);
    res.setHeader('ETag', etagHeader(p.version));
    return p;
  }

  @Get('permission-profiles/:id')
  async get(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response): Promise<ProfileDto> {
    const p = await this.permissions.get(auth, id);
    res.setHeader('ETag', etagHeader(p.version));
    return p;
  }

  @Put('permission-profiles/:id')
  async replace(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response): Promise<ProfileDto> {
    const p = await this.permissions.replace(auth, id, ifMatch, body);
    res.setHeader('ETag', etagHeader(p.version));
    return p;
  }

  @Get('permission-profiles/:id/impact')
  impact(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.permissions.impact(auth, id);
  }

  @Delete('permission-profiles/:id')
  @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    await this.permissions.remove(auth, id, body);
  }

}
