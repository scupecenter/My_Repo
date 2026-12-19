import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { PmoRequestService } from './pmo-request.service';

/** Unified Request to PMO then the specialist: vehicle, financial advance, assignment. */
@Controller('pmo-requests')
export class PmoRequestController {
  constructor(private readonly svc: PmoRequestService) {}

  @Get('status') status() { return this.svc.status(); }

  @Post('settings') @HttpCode(200)
  saveSettings(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveSettings(auth, body); }

  @Post() @HttpCode(200)
  create(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.create(auth, body); }

  @Post('from-plan') @HttpCode(200)
  createFromPlan(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.createFromPlan(auth, body); }

  @Post('specialist-close') @HttpCode(200)
  specialistClose(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.specialistClose(auth, body); }

  @Post('transition') @HttpCode(200)
  transition(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.transition(auth, body); }
}
