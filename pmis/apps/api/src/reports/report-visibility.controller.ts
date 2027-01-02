import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ReportVisibilityService } from './report-visibility.service';

/**
 * Role visibility + PMO-type depth + single-engine reconciliation (R1-8, P1-13/P1-17/P1-14; contract
 * 0.15.10140, migration 10140; stacked on #3874 PMO-09). Every Report Center page and embed resolve reads
 * GET /reports/visibility first: it answers what the caller may see, and how deep.
 */
@Controller('reports/visibility')
export class ReportVisibilityController {
  constructor(private readonly visibility: ReportVisibilityService) {}

  /** The caller's visibility: memberships with per-portfolio depth, the live type profile, the role depths. */
  @Get()
  get() {
    return this.visibility.visibility();
  }

  /** The depth profile of the live PMO type. */
  @Get('depth')
  depth() {
    return this.visibility.depth();
  }

  /** The reconciliation registry: every Center report and its one dictionary metric, with its status. */
  @Get('reconciliation')
  registry() {
    return this.visibility.registry();
  }

  /** Runs the single-engine reconciliation (registry against the PMO-09 dictionary). */
  @Post('reconciliation/runs')
  @HttpCode(200)
  reconcile() {
    return this.visibility.reconcile();
  }

  /** Registers one Center report against exactly one dictionary metric. */
  @Post('reconciliation/register')
  @HttpCode(200)
  register(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.visibility.register(auth, body);
  }

  /** Sets the depth of one role level (executive / pmo / delivery). */
  @Put('roles/:level')
  setDepth(@Auth() auth: AuthContext, @Param('level') level: string, @Body() body: unknown) {
    return this.visibility.setDepth(auth, level, body);
  }

  /** Seeds or replaces one portfolio membership (the portfolio board #3870 writes these when it lands). */
  @Post('members')
  @HttpCode(200)
  setMember(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.visibility.setMember(auth, body);
  }

  /**
   * One metric's value through the single engine (pmo_metric_value). The Center never computes a metric of
   * its own; the value is the dictionary's value, in the caller's own regions.
   */
  @Get('metrics/:key/value')
  metricValue(
    @Param('key') key: string,
    @Query('region_id') regionId: string | undefined,
    @Query('as_of') asOf: string | undefined,
  ) {
    return this.visibility.metricValue(key, regionId === undefined ? undefined : Number(regionId), asOf);
  }
}
