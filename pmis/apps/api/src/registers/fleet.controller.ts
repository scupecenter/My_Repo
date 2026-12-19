import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { FleetService } from './fleet.service';

/** Migration 0076 (contract 0.15.0): extend a booking, top up an advance, free vehicles, readiness of an assignment. Extend and top-up need If-Match and a recent step-up (0.15.406). */
@Controller()
export class FleetController {
  constructor(private readonly fleet: FleetService) {}

  @Post('registers/car_dispatcher/records/:id/extend')
  @HttpCode(201)
  extend(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.fleet.extendBooking(auth, id, ifMatch, body);
  }

  @Post('registers/financial_advances/records/:id/top-up')
  @HttpCode(201)
  topUp(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.fleet.topUp(auth, id, ifMatch, body);
  }

  @Get('fleet/availability')
  availability(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.fleet.availability(auth, q);
  }

  /** PMO-central fleet report: allocation by project, utilisation, overdue returns (12429). */
  @Get('fleet/pmo-report')
  pmoReport(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.fleet.pmoReport(auth, q);
  }

  /** A vehicle and/or advance request from any plan step or visit (0.15.803, migration 0824). */
  @Post('field-trips')
  @HttpCode(201)
  requestTrip(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.fleet.requestTrip(auth, body);
  }

  @Get('field-trips/open')
  tripOpen(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.fleet.tripOpen(auth, q);
  }

  @Get('field-trips/status')
  tripStatus(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.fleet.tripStatus(auth, q);
  }

  @Post('field-trips/escalate')
  @HttpCode(200)
  escalateTrip(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.fleet.escalateTrip(auth, body);
  }

  /** Assignment Hub (12432): the PMO operational unit beside Financial/Car hubs - own inbox, counters and relations; dashboard display-only. */
  @Get('field-trips/assignment-hub')
  pmoAssignmentHub(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.fleet.pmoAssignmentHub(auth, q);
  }

  /** PMO assignment in the system (12431): PMO chooses the executor, the executor drafts, PMO issues/uploads and closes. */
  @Get('field-trips/assignment/:id')
  pmoAssignment(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.fleet.pmoAssignment(auth, id);
  }

  @Post('field-trips/assignment/:id/choose-executor')
  @HttpCode(200)
  pmoAssignmentChoose(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.fleet.pmoAssignmentChoose(auth, id, body);
  }

  @Post('field-trips/assignment/:id/draft')
  @HttpCode(200)
  pmoAssignmentDraft(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.fleet.pmoAssignmentDraft(auth, id, body);
  }

  @Post('field-trips/assignment/:id/issue')
  @HttpCode(200)
  pmoAssignmentIssue(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.fleet.pmoAssignmentIssue(auth, id);
  }

  @Post('field-trips/assignment/:id/close')
  @HttpCode(200)
  pmoAssignmentClose(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.fleet.pmoAssignmentClose(auth, id);
  }

  /** Unified assignment request -> the one Assignment Hub record (12528): issuer only, idempotent. */
  @Post('field-trips/assignment/link/:requestId')
  @HttpCode(200)
  pmoAssignmentLink(@Auth() auth: AuthContext, @Param('requestId') requestId: string) {
    return this.fleet.pmoAssignmentLink(auth, requestId);
  }

  @Get('registers/procurement/records/:id/readiness')
  readiness(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.fleet.readiness(auth, id);
  }
}
