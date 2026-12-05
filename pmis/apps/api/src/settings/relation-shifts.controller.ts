import { Body, Controller, Get, Headers, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { RelationShiftsService } from './relation-shifts.service';

/** Relation scheduling: proposals to move a blocked date when its blocker ends later (contract tag `settings`, 0.15.5000, migration 4209). */
@Controller()
export class RelationShiftsController {
  constructor(private readonly svc: RelationShiftsService) {}

  @Get('settings/relation-scheduling')
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/relation-scheduling')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('relation-shifts')
  proposals(@Query() q: Record<string, unknown>) {
    return this.svc.proposals(q);
  }

  @Post('relation-shifts/:id/close')
  close(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.close(id, body);
  }

  @Get('registers/:key/:entity/blocker-chain')
  chain(@Param('key') key: string, @Param('entity') entity: string) {
    return this.svc.chain(key, entity);
  }
}
