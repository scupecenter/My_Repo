import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { M365GapService } from './m365-gap.service';

/** The M365 gap report (REP2-F1): GET /reports/m365-gap, PATCH /reports/m365-gap/{key}. */
@Controller('reports/m365-gap')
export class M365GapController {
  constructor(private readonly gaps: M365GapService) {}

  @Get()
  report(@Auth() auth: AuthContext) {
    return this.gaps.report(auth);
  }

  @Patch(':key')
  setItem(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown) {
    return this.gaps.setItem(auth, key, body);
  }
}
