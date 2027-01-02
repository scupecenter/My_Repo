import {
  Body, Controller, Get, HttpCode, Param, Post, Query, Res, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { StepUpService } from '../auth/step-up.service';
import { StreamingUpload, StreamingUploadInterceptor, type UploadedStreamFile } from '../file-limits/streaming-upload';
import { PortalService } from './portal.service';

type Uploaded = UploadedStreamFile | undefined;

/**
 * Contractors/vendors portal workspace (carrier 2, migration 12730): the one
 * workspace in the existing web/mobile apps. No internal/external selector:
 * the signed-in account's company binding decides, and every door re-checks
 * membership, suspension and the Settings switches (all off until activation).
 */
@Controller()
export class PortalController {
  constructor(
    private readonly svc: PortalService,
    private readonly stepUp: StepUpService,
  ) {}

  @Get('portal/me')
  me() {
    return this.svc.me();
  }

  @Get('portal/workspace')
  workspace() {
    return this.svc.workspace();
  }

  @Get('portal/tasks')
  tasks() {
    return this.svc.tasks();
  }

  @Post('portal/tasks/:id/date-proposals')
  @HttpCode(201)
  propose(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.proposeDates(id, body);
  }

  @Get('portal/date-proposals')
  myProposals() {
    return this.svc.myProposals();
  }

  @Get('portal/related')
  related() {
    return this.svc.relatedRecords();
  }

  @Get('portal/tasks/:id/documents')
  documents(@Param('id') id: string) {
    return this.svc.taskDocuments(id);
  }

  @Post('portal/tasks/:id/documents/:slotId/files')
  @HttpCode(201)
  // ARCH46-24 (12624): stream to disk under the admin upload limits and gate,
  // exactly like the internal document upload; never buffer the file in memory.
  @UseInterceptors(StreamingUploadInterceptor)
  @StreamingUpload({ routeCapBytes: null, fields: 10, parts: 12 })
  upload(
    @Param('id') id: string, @Param('slotId') slotId: string,
    @UploadedFile() file: Uploaded, @Body() body: Record<string, unknown> | undefined,
  ) {
    return this.svc.uploadDocument(id, slotId, file, body);
  }

  @Post('portal/documents/files/:fileId/download-link')
  @HttpCode(201)
  downloadLink(@Param('fileId') fileId: string) {
    return this.svc.issueDownloadLink(fileId);
  }

  @Get('portal/documents/download/:token')
  async download(@Param('token') token: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.downloadByToken(token);
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    return r.file;
  }

  @Post('portal/offline/flush-check')
  @HttpCode(200)
  flushCheck(@Body() body: unknown) {
    return this.svc.flushCheck(body);
  }

  // ---------------------------------------------------------- internal approval/admin
  @Get('portal/admin/date-proposals')
  adminProposals(@Query('status') status: string | undefined) {
    return this.svc.adminProposals(status);
  }

  @Post('portal/admin/date-proposals/:id/decide')
  @HttpCode(200)
  decide(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.decideProposal(auth, id, body);
  }

  @Get('portal/admin/members')
  adminMembers(@Query('party_id') partyId: string | undefined) {
    return this.svc.adminMembers(partyId);
  }

  @Post('portal/admin/members')
  @HttpCode(200)
  async setMember(@Auth() auth: AuthContext, @Body() body: unknown) {
    await this.stepUp.require(auth);
    return this.svc.adminSetMember(body);
  }

  @Post('portal/admin/companies/:partyId/suspension')
  @HttpCode(200)
  async setSuspension(@Auth() auth: AuthContext, @Param('partyId') partyId: string, @Body() body: unknown) {
    await this.stepUp.require(auth);
    return this.svc.adminSetSuspension(partyId, body);
  }
}
