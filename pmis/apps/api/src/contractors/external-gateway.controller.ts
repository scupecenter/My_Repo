import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { ExternalGatewayService } from './external-gateway.service';

/**
 * Contractors/vendors gateway (0.15.12708, migration 12708). Admin doors are System Admin
 * only (checked again in the database) with reason + step-up; the public accept needs the
 * signed short link; the /me doors are the only data routes an external session may call
 * (auth/external-routes.ts, default-deny).
 */
@Controller('external-gateway')
export class ExternalGatewayController {
  constructor(private readonly svc: ExternalGatewayService) {}

  @Get('identities')
  identities() {
    return this.svc.identities();
  }

  @Post('identities/:user_id/status')
  @HttpCode(200)
  setIdentity(@Auth() auth: AuthContext, @Param('user_id') id: string, @Body() body: unknown) {
    return this.svc.setIdentity(auth, id, body);
  }

  @Get('invitations')
  invitations() {
    return this.svc.invitationsList();
  }

  @Post('invitations')
  @HttpCode(201)
  invite(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.invite(auth, body);
  }

  @Post('invitations/:id/revoke')
  @HttpCode(200)
  revokeInvite(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.revokeInvite(auth, id, body);
  }

  @Public()
  @Post('invitations/accept')
  @HttpCode(201)
  accept(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    res.setHeader('Cache-Control', 'no-store');
    return this.svc.accept(req.ip ?? null, body);
  }

  @Get('assignments')
  assignments() {
    return this.svc.assignments();
  }

  @Post('assignments')
  @HttpCode(201)
  createAssignment(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createAssignment(auth, body);
  }

  @Post('assignments/:id/lock')
  @HttpCode(200)
  lockAssignment(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.lockAssignment(auth, id, body);
  }

  @Get('me/tasks')
  myTasks() {
    return this.svc.myTasks();
  }

  @Get('me/tasks/:task_id')
  myTask(@Param('task_id') id: string) {
    return this.svc.myTask(id);
  }

  @Post('me/tasks/:task_id/submit')
  @HttpCode(201)
  mySubmit(@Param('task_id') id: string, @Body() body: unknown) {
    return this.svc.mySubmit(id, body);
  }
}
