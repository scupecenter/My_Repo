import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { PmoDemandService } from './pmo-demand.service';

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
