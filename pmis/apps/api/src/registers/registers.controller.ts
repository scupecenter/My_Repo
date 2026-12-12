import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { IdempotencyService } from '../common/idempotency.service';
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

  @Get(':key/duplicate-check')
  duplicateCheck(@Auth() auth: AuthContext, @Param('key') key: string, @Query() q: Record<string, unknown>) {
    return this.registers.duplicateCheck(auth, key, q);
  }

  @Get(':key/records')
  records(@Auth() auth: AuthContext, @Param('key') key: string, @Query() q: Record<string, unknown>) {
    return this.registers.listRecords(auth, key, q);
  }

  @Post(':key/records')
  @HttpCode(201)
  async create(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.registers.create(auth, key, body));
  }

  /** C3-3 (migration 10424): record one header-matched paste, fill down or cut as one bulk operation (one bulk_action_id, one row). */
  @Post(':key/records/bulk-operations')
  @HttpCode(201)
  async recordBulkOperation(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown) {
    return this.registers.recordBulkOperation(auth, key, body);
  }

  /** C3-3: the caller's saved paste column mapping for this register (and source, when named). */
  @Get(':key/paste-mappings')
  async pasteMapping(@Auth() auth: AuthContext, @Param('key') key: string, @Query() q: Record<string, unknown>) {
    return this.registers.pasteMapping(auth, key, q);
  }

  @Put(':key/paste-mappings')
  async savePasteMapping(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown) {
    return this.registers.savePasteMapping(auth, key, body);
  }

  @Delete(':key/paste-mappings')
  @HttpCode(200)
  async deletePasteMapping(@Auth() auth: AuthContext, @Param('key') key: string, @Query() q: Record<string, unknown>) {
    return this.registers.deletePasteMapping(auth, key, q);
  }

  @Get(':key/records/:id')
  async get(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.registers.get(auth, key, id));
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

  @Get(':key/records/:id/history')
  history(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Query() q: Record<string, unknown>) {
    return this.registers.history(auth, key, id, q);
  }

  @Get(':key/records/:id/versions')
  versions(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string) {
    return this.registers.versions(auth, key, id);
  }

  @Post(':key/records/:id/versions')
  @HttpCode(201)
  async newVersion(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.registers.newVersion(auth, key, id, ifMatch));
  }

  @Get(':key/records/:id/legacy-conversion')
  legacy(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string) {
    return this.registers.legacyProposal(auth, key, id);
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
