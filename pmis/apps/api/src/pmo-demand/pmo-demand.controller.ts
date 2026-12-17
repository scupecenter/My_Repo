import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { PmoDemandService } from './pmo-demand.service';

/** PMO demand settings (contract tag `settings`, PMO-02, migration 9612): the PMO type, the scoring criteria and weights, and the funding ceiling. */
@Controller('settings')
export class PmoDemandSettingsController {
  constructor(private readonly svc: PmoDemandService) {}

  @Get('pmo-demand')
  async settings(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settings(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r.body;
  }

  @Put('pmo-demand')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r.body;
  }
}

/** Demand intake, scoring and funding decisions (PMO-02, migration 9612). */
@Controller('pmo-demands')
export class PmoDemandsController {
  constructor(private readonly svc: PmoDemandService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.list(auth, q);
  }

  @Get(':id')
  one(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.one(auth, id);
  }

  @Post() @HttpCode(201)
  submit(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.submit(auth, body);
  }

  @Post(':id/score') @HttpCode(200)
  score(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.score(auth, id, ifMatch, body);
  }

  @Post(':id/decide') @HttpCode(200)
  decide(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.decide(auth, id, ifMatch, body);
  }

  @Post(':id/withdraw') @HttpCode(200)
  withdraw(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.withdraw(auth, id, body);
  }
}

/** Funding scenarios (PMO-02, migration 9612): named what-if funding levels and their computed allocation. */
@Controller('pmo-funding-scenarios')
export class PmoFundingScenariosController {
  constructor(private readonly svc: PmoDemandService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.svc.scenarios(auth);
  }

  @Get(':id')
  one(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.scenario(auth, id);
  }

  @Post() @HttpCode(200)
  save(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.saveScenario(auth, ifMatch, body);
  }
}
