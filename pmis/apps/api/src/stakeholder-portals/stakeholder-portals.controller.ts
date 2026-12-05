import { Body, Controller, Get, Header, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/decorators';
import { StakeholderPortalsService } from './stakeholder-portals.service';

/** FT-07 (migration 4257): stakeholder portals — read-only, account-free curated views over a region or a set of sites. */
@Controller('stakeholder-portals')
export class StakeholderPortalsController {
  constructor(private readonly svc: StakeholderPortalsService) {}

  /** The caller's portals (a System Admin sees every one). */
  @Get()
  @Header('Cache-Control', 'no-store')
  list() {
    return this.svc.list();
  }

  /** Creates a portal; the token is returned once, for the link. */
  @Post()
  create(@Body() body: unknown) {
    return this.svc.create(body);
  }

  /** Revokes a portal (the creator or a System Admin). */
  @Post(':id/revoke')
  @HttpCode(200)
  revoke(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.revoke(id, body);
  }
}

/** The public reads of a portal link (no session): the envelope and the curated view. */
@Controller('public/portals')
export class StakeholderPortalPublicController {
  constructor(private readonly svc: StakeholderPortalsService) {}

  @Public()
  @Get(':token')
  @Header('Cache-Control', 'no-store')
  resolve(@Param('token') token: string, @Req() req: Request) {
    return this.svc.resolve(token, req.ip ?? null);
  }

  @Public()
  @Get(':token/snapshot')
  @Header('Cache-Control', 'no-store')
  snapshot(@Param('token') token: string, @Req() req: Request) {
    return this.svc.snapshot(token, req.ip ?? null);
  }
}
