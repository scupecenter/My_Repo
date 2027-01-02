import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { IdempotencyService } from '../db/idempotency.service';
import { RegisterTransition, RegistersService } from './registers.service';

/** The register framework: Procurement, GECOL, HLC and Permits & HSE through the generic contract paths (tag registers). */
@Controller('registers')
export class RegistersController {
  constructor(private readonly registers: RegistersService, private readonly idem: IdempotencyService) {}

  private tag(res: Response, r: Record<string, unknown>): Record<string, unknown> {
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.registers.list(auth);
  }

  @Get('contractor-companies')
  contractorCompanies(@Auth() auth: AuthContext) {
    return this.registers.contractorCompanies(auth);
  }

  /** PMO register unification (procurement group): one register, PMO + PMIS perspectives, view-filtered. PMO writes are refused by PmoReadOnlyGuard. */
  @Get('perspectives')
  perspectives(@Auth() auth: AuthContext) {
    return this.registers.perspectives(auth);
  }

  @Get('corrective_work_orders/summary')
  workOrderSummary(@Auth() auth: AuthContext) {
    return this.registers.workOrderSummary(auth);
  }

  @Post('corrective_work_orders/records/:id/ai-draft')
  @HttpCode(200)
  workOrderAiDraft(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.registers.workOrderAiDraft(auth, id);
  }

  @Get(':key/duplicate-check')
  duplicateCheck(@Auth() auth: AuthContext, @Param('key') key: string, @Query() q: Record<string, unknown>) {
    return this.registers.duplicateCheck(auth, key, q);
  }

  @Get(':key/records')
  records(@Auth() auth: AuthContext, @Param('key') key: string, @Query() q: Record<string, unknown>) {
    return this.registers.listRecords(auth, key, q);
  }

  /** G3-2 (0.15.10183): the totals of the numeric columns, over the same filtered rows the list shows. Declared before `:key/records/:id` so `totals` is never read as a record id. */
  @Get(':key/records/totals')
  recordTotals(@Auth() auth: AuthContext, @Param('key') key: string, @Query() q: Record<string, unknown>) {
    return this.registers.recordTotals(auth, key, q);
  }

  @Post(':key/records')
  @HttpCode(201)
  async create(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.registers.create(auth, key, body));
  }

  @Get(':key/records/:id')
  async get(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Query('perspective') perspective: string | undefined, @Query('project_id') projectId: string | undefined, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.registers.get(auth, key, id, undefined, perspective, projectId));
  }

  @Patch(':key/records/:id')
  async patch(
    @Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.tag(res, await this.registers.update(auth, key, id, ifMatch, body));
  }

  private act(action: RegisterTransition, auth: AuthContext, key: string, id: string, ifMatch: string | undefined, body: unknown, res: Response) {
    return this.registers.transition(auth, key, id, action, ifMatch, body).then((r) => this.tag(res, r));
  }

  @Post(':key/records/:id/submit')
  @HttpCode(200)
  submit(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.act('submit', auth, key, id, ifMatch, body, res);
  }

  @Post(':key/records/:id/review')
  @HttpCode(200)
  review(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.act('review', auth, key, id, ifMatch, body, res);
  }

  @Post(':key/records/:id/approve')
  @HttpCode(200)
  approve(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.act('approve', auth, key, id, ifMatch, body, res);
  }

  @Post(':key/records/:id/reject')
  @HttpCode(200)
  reject(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.act('reject', auth, key, id, ifMatch, body, res);
  }

  /** 0340: one triage decision on a record of a triage-enabled register (Issue Log, Change Control). */
  @Post(':key/records/:id/triage')
  @HttpCode(200)
  triage(
    @Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.registers.triage(auth, key, id, ifMatch, body).then((r) => this.tag(res, r));
  }

  /** 9557 (E6): merge a duplicate record into this one, with the links moved; preview, run, log and undo. */
  @Get(':key/records/:id/merge-preview')
  mergePreview(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Query('duplicate') duplicate: string) {
    return this.registers.mergePreview(auth, key, id, duplicate);
  }

  @Post(':key/records/:id/merge')
  @HttpCode(200)
  mergeRecords(
    @Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
  ) {
    return this.registers.mergeRecords(auth, key, id, ifMatch, body);
  }

  @Get(':key/merges')
  mergeLog(@Auth() auth: AuthContext, @Param('key') key: string) {
    return this.registers.mergeLog(auth, key);
  }

  @Post(':key/merges/:merge/undo')
  @HttpCode(200)
  mergeUndo(@Auth() auth: AuthContext, @Param('key') key: string, @Param('merge') merge: string, @Body() body: unknown) {
    return this.registers.mergeUndo(auth, key, merge, body);
  }

  @Post(':key/records/:id/claim')
  @HttpCode(200)
  async claim(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.registers.claim(auth, key, id, ifMatch, false));
  }

  @Post(':key/records/:id/release')
  @HttpCode(200)
  async release(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.registers.claim(auth, key, id, ifMatch, true));
  }

  @Post(':key/records/:id/transfer')
  @HttpCode(200)
  async transfer(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.registers.transfer(auth, key, id, ifMatch, body));
  }

  @Post(':key/records/:id/void')
  @HttpCode(200)
  async void(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.registers.void(auth, key, id, ifMatch, body));
  }

  // 0103 (contract 0.15.22): lock and unlock a record (read-only for everyone but a System Admin), and a column for every record
  @Post(':key/records/:id/lock')
  @HttpCode(200)
  async lockRecord(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.registers.setRecordLock(auth, key, id, ifMatch, body, true));
  }

  @Delete(':key/records/:id/lock')
  @HttpCode(200)
  async unlockRecord(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.registers.setRecordLock(auth, key, id, ifMatch, body, false));
  }

  @Post(':key/columns/:field/lock')
  @HttpCode(200)
  async lockColumn(@Auth() auth: AuthContext, @Param('key') key: string, @Param('field') field: string, @Body() body: unknown) {
    return this.registers.setColumnLock(auth, key, field, body, true);
  }

  @Delete(':key/columns/:field/lock')
  @HttpCode(200)
  async unlockColumn(@Auth() auth: AuthContext, @Param('key') key: string, @Param('field') field: string, @Body() body: unknown) {
    return this.registers.setColumnLock(auth, key, field, body, false);
  }

  // Q267 (contract 0.13.2): a System Admin cancels an approved Quality snag record entered by mistake
  @Post('quality/records/:id/cancel-snag')
  @HttpCode(200)
  async cancelSnag(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.registers.cancelSnagRecord(auth, id, ifMatch, body));
  }

  /** B14 (F12): a new Quality inspection for a failed one (QC or ITP, result Fail or Rejected), linked to it; the normal create rules and L1/L2 route apply. */
  @Post('quality/records/:id/reinspect')
  @HttpCode(201)
  async reinspect(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.registers.reinspect(auth, id));
  }

  /** 11990: the one non-conformance of a failed inspection, in the Quality register (idempotent per failure event). */
  @Post('quality/records/:id/ncr')
  @HttpCode(201)
  async raiseNcr(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.registers.raiseNcr(auth, id));
  }

  /** 11990: CAPA closure of an NCR (evidence, passed retest, effectiveness, independent reviewer). */
  @Post('quality/records/:id/capa-close')
  async closeCapa(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.registers.closeCapa(auth, id));
  }

  /** INIT-05/PMI-02: initiation Quality/Acceptance assessment (preview only). */
  @Post('quality/initiation-assessment')
  @HttpCode(200)
  initiationQualityAssessment(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.registers.initiationQualityAssessment(auth, (body ?? {}) as Record<string, unknown>);
  }

  /** PMI-02: open/overdue/repeat NCR report in the caller's scope. */
  @Get('quality/ncr-report')
  ncrReport(@Auth() auth: AuthContext) {
    return this.registers.ncrReport(auth);
  }

  /** INIT-AI: governed quality/acceptance AI draft; never closes or accepts. */
  @Post('quality/initiation-ai-draft')
  @HttpCode(200)
  initiationQualityAiDraft(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.registers.initiationQualityAiDraft(auth, (body ?? {}) as Record<string, unknown>);
  }

  @Post('quality/initiation-ai-drafts')
  @HttpCode(200)
  initiationQualityDraftCreate(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.registers.initiationQualityDraftCreate(auth, (body ?? {}) as Record<string, unknown>);
  }

  @Get('quality/initiation-ai-drafts')
  initiationQualityDraftList(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.registers.initiationQualityDraftList(auth, q);
  }

  @Get('quality/initiation-ai-drafts/:id')
  initiationQualityDraftGet(@Param('id') id: string) {
    return this.registers.initiationQualityDraftGet(id);
  }

  @Post('quality/initiation-ai-drafts/:id/transition')
  @HttpCode(200)
  initiationQualityDraftTransition(@Param('id') id: string, @Body() body: unknown) {
    return this.registers.initiationQualityDraftTransition(id, (body ?? {}) as Record<string, unknown>);
  }

  @Post('quality/roles')
  @HttpCode(200)
  initiationQualityRoles(@Body() body: unknown) {
    return this.registers.initiationQualityRoles((body ?? {}) as Record<string, unknown>);
  }

  @Get(':key/records/:id/history')
  history(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Query() q: Record<string, unknown>) {
    return this.registers.history(auth, key, id, q);
  }

  @Get(':key/records/:id/versions')
  versions(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Query('perspective') perspective: string | undefined, @Query('project_id') projectId: string | undefined) {
    return this.registers.versions(auth, key, id, perspective, projectId);
  }

  @Post(':key/records/:id/versions')
  @HttpCode(201)
  async newVersion(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.registers.newVersion(auth, key, id, ifMatch));
  }

  @Get(':key/records/:id/legacy-conversion')
  legacy(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Query('perspective') perspective: string | undefined, @Query('project_id') projectId: string | undefined) {
    return this.registers.legacyProposal(auth, key, id, perspective, projectId);
  }

  @Post(':key/records/:id/legacy-conversion')
  @HttpCode(200)
  async convert(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.registers.legacyApply(auth, key, id, ifMatch, body));
  }

  @Get(':key/records/:id/comments')
  comments(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Query() q: Record<string, unknown>) {
    return this.registers.comments(auth, key, id, q);
  }

  @Post(':key/records/:id/comments')
  @HttpCode(201)
  addComment(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Body() body: unknown, @Headers('idempotency-key') idemKey: string | undefined) {
    // 1406 (idempotency audit): a queued note replayed after a lost answer is stored once.
    return this.idem.run(auth.user.id, `addRecordComment:${key}:${id}`, idemKey, body ?? null, () => this.registers.addComment(auth, key, id, body));
  }
}
