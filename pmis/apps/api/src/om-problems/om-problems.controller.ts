import { Body, Controller, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { OmProblemsService } from './om-problems.service';

/**
 * FEAT-15 O&M menu surface: Problems, Major incidents (live timeline),
 * Changes (calendar with conflicts), on top of tickets. Ticket
 * references link to the O&M carrier without recreating its tables.
 */
@Controller('om')
export class OmProblemsController {
  constructor(private readonly svc: OmProblemsService) {}

  @Get('problems')
  @Header('Cache-Control', 'no-store')
  list(@Auth() a: AuthContext) { return this.svc.list(a); }

  @Post('problems') @HttpCode(201)
  saveProblem(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.saveProblem(a, b);
  }

  @Post('faults') @HttpCode(201)
  recordFault(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.recordFault(a, b);
  }

  @Post('major-incidents') @HttpCode(201)
  saveMajor(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.saveMajor(a, b);
  }

  @Get('tickets/:ticketRef/impact')
  @Header('Cache-Control', 'no-store')
  impact(@Auth() a: AuthContext, @Param('ticketRef') ticketRef: string) {
    return this.svc.impact(a, ticketRef);
  }

  @Post('tickets/:ticketRef/impact') @HttpCode(201)
  recordImpact(@Auth() a: AuthContext, @Param('ticketRef') ticketRef: string,
    @Body() b: unknown) {
    return this.svc.recordImpact(a, ticketRef, b);
  }

  @Post('changes') @HttpCode(201)
  saveChange(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.saveChange(a, b);
  }

  @Get('problem-change/kpi')
  @Header('Cache-Control', 'no-store')
  kpi(@Auth() a: AuthContext) { return this.svc.kpi(a); }
}
