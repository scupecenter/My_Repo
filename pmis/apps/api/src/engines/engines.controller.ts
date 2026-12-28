import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import type { Query as QueryParams } from '../common/query';
import { EnginesService } from './engines.service';

/**
 * Engine package H (contracts 0.15.9930-0.15.9934): search, scoring, validation/contract,
 * labels and attachments behind one door. Reads need a signed-in caller; the database doors
 * re-check module, region and System Admin rules, so this controller adds no right.
 */
@Controller('engines')
export class EnginesController {
  constructor(private readonly engines: EnginesService) {}

  @Get('switches')
  switches(@Auth() _auth: AuthContext) {
    void _auth;
    return this.engines.switches();
  }

  @Get('entity-reports')
  entityReports(@Auth() _auth: AuthContext) {
    void _auth;
    return this.engines.entityReports();
  }

  @Get('lineage/:kind/:id')
  lineage(@Auth() _auth: AuthContext, @Param('kind') kind: string, @Param('id') id: string) {
    void _auth;
    return this.engines.lineage(kind, id);
  }

  @Post('lineage')
  @HttpCode(200)
  lineageCapture(@Auth() _auth: AuthContext, @Body() body: unknown) {
    void _auth;
    return this.engines.lineageCapture(body);
  }

  @Get('dry-run/delete-impact/:table')
  deleteImpactDryRun(@Auth() _auth: AuthContext, @Param('table') table: string) {
    void _auth;
    return this.engines.deleteImpactDryRun(table);
  }

  @Get('status')
  status(@Auth() _auth: AuthContext) {
    void _auth;
    return this.engines.status();
  }

  @Get('search/corpora')
  searchCorpora(@Auth() _auth: AuthContext) {
    void _auth;
    return this.engines.searchCorpora();
  }

  @Post('search/corpora')
  @HttpCode(200)
  registerCorpus(@Auth() _auth: AuthContext, @Body() body: unknown) {
    return this.engines.registerCorpus(body);
  }

  @Get('search')
  search(@Auth() _auth: AuthContext, @Query() query: QueryParams) {
    return this.engines.search(query);
  }

  @Get('search/coverage')
  searchCoverage(@Auth() _auth: AuthContext) {
    void _auth;
    return this.engines.searchCoverage();
  }

  @Post('search/expand')
  @HttpCode(200)
  expandSearch(@Auth() _auth: AuthContext, @Body() body: unknown) {
    void _auth;
    return this.engines.expandStoredSearchTerm(body);
  }

  @Post('platform/test-matrix/evaluate')
  @HttpCode(200)
  evaluateTestMatrix(@Auth() _auth: AuthContext, @Body() body: unknown) {
    void _auth;
    return this.engines.evaluateTestMatrix(body);
  }

  @Post('search/index')
  @HttpCode(200)
  indexUpsert(@Auth() _auth: AuthContext, @Body() body: unknown) {
    return this.engines.indexUpsert(body);
  }

  @Post('search/index/remove')
  @HttpCode(200)
  indexRemove(@Auth() _auth: AuthContext, @Body() body: unknown) {
    return this.engines.indexRemove(body);
  }

  @Get('scoring/profiles')
  scoreProfiles(@Auth() _auth: AuthContext) {
    void _auth;
    return this.engines.scoreProfiles();
  }

  @Post('scoring/profiles')
  @HttpCode(200)
  saveScoreProfile(@Auth() _auth: AuthContext, @Body() body: unknown) {
    return this.engines.saveScoreProfile(body);
  }

  @Post('scoring/evaluate')
  @HttpCode(200)
  evaluateScore(@Auth() _auth: AuthContext, @Body() body: unknown) {
    return this.engines.evaluateScore(body);
  }

  @Get('scoring/history')
  scoreHistory(@Auth() _auth: AuthContext, @Query() query: QueryParams) {
    return this.engines.scoreHistory(query);
  }

  @Get('contracts/schemas')
  contractSchemas(@Auth() _auth: AuthContext) {
    void _auth;
    return this.engines.contractSchemas();
  }

  @Post('contracts/schemas')
  @HttpCode(200)
  saveContractSchema(@Auth() _auth: AuthContext, @Body() body: unknown) {
    return this.engines.saveContractSchema(body);
  }

  @Post('contracts/validate')
  @HttpCode(200)
  validateContract(@Auth() _auth: AuthContext, @Body() body: unknown) {
    return this.engines.validateContract(body);
  }

  @Get('labels')
  labels(@Auth() _auth: AuthContext, @Query() query: QueryParams) {
    return this.engines.labels(query);
  }

  @Post('labels')
  @HttpCode(200)
  upsertLabel(@Auth() _auth: AuthContext, @Body() body: unknown) {
    return this.engines.upsertLabel(body);
  }

  @Get('labels/drafts')
  labelDrafts(@Auth() _auth: AuthContext, @Query() query: QueryParams) {
    void _auth;
    return this.engines.labelDrafts(query);
  }

  @Post('labels/drafts')
  @HttpCode(200)
  saveLabelDraft(@Auth() _auth: AuthContext, @Body() body: unknown) {
    return this.engines.saveLabelDraft(body);
  }

  @Post('labels/drafts/:id/review')
  @HttpCode(200)
  reviewLabelDraft(@Auth() _auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.engines.reviewLabelDraft(id, body);
  }

  @Post('scoring/schema/propose')
  @HttpCode(200)
  proposeScoreSchema(@Auth() _auth: AuthContext, @Body() body: unknown) {
    return this.engines.proposeScoreSchema(body);
  }

  @Get('labels/resolve')
  resolveLabel(@Auth() _auth: AuthContext, @Query() query: QueryParams) {
    return this.engines.resolveLabel(query);
  }

  @Post('labels/resolve-batch')
  @HttpCode(200)
  resolveLabelsBatch(@Auth() _auth: AuthContext, @Body() body: unknown) {
    return this.engines.resolveLabelsBatch(body);
  }

  @Get('attachments/profiles')
  attachmentProfiles(@Auth() _auth: AuthContext) {
    void _auth;
    return this.engines.attachmentProfiles();
  }

  @Post('attachments/profiles')
  @HttpCode(200)
  saveAttachmentProfile(@Auth() _auth: AuthContext, @Body() body: unknown) {
    return this.engines.saveAttachmentProfile(body);
  }

  @Post('attachments')
  @HttpCode(200)
  registerAttachment(@Auth() _auth: AuthContext, @Body() body: unknown) {
    return this.engines.registerAttachment(body);
  }

  @Get('attachments')
  listAttachments(@Auth() _auth: AuthContext, @Query() query: QueryParams) {
    return this.engines.listAttachments(query);
  }

  @Post('attachments/:id/download-audit')
  @HttpCode(200)
  downloadAudit(@Auth() _auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.engines.downloadAudit(id, body);
  }

  @Post('attachments/:id/status')
  @HttpCode(200)
  setAttachmentStatus(@Auth() _auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.engines.setAttachmentStatus(id, body);
  }
}
