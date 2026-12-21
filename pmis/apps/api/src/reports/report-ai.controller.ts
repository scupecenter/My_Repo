import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ReportAiService } from './report-ai.service';

/**
 * AI features of the intelligence center (R1-11, A1..A5; contract 0.15.11721, migrations 1670 and 11721; re-founded on Report Center 11720). The existing AI system is consumed, no parallel AI is built: every call runs through the
 * AI door (mode, switches, right, caps, ai_calls audit) and every output gets a full audit row. A human
 * must confirm generated content before it is sent anywhere; the kill switch stops every endpoint here.
 */
@Controller('reports/ai')
export class ReportAiController {
  constructor(private readonly reportAi: ReportAiService) {}

  /** A1: natural-language query over the report through the 11720 engine. */
  @Post('ask') @HttpCode(200)
  ask(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.reportAi.ask(auth, body);
  }

  @Post('conversations') @HttpCode(200)
  createConversation(@Auth() auth: AuthContext, @Body() body: unknown) { return this.reportAi.createConversation(auth, body); }
  @Get('conversations')
  listConversations(@Auth() auth: AuthContext) { return this.reportAi.listConversations(auth); }
  @Get('conversations/:id')
  getConversation(@Auth() auth: AuthContext, @Param('id') id: string) { return this.reportAi.getConversation(auth, id); }
  @Post('conversations/:id/turns') @HttpCode(200)
  conversationTurn(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.reportAi.conversationTurn(auth, id, body); }
  @Post('conversations/:id/save') @HttpCode(200)
  saveConversation(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.reportAi.saveConversation(auth, id, body); }
  @Delete('conversations/:id') @HttpCode(204)
  async removeConversation(@Auth() auth: AuthContext, @Param('id') id: string): Promise<void> { await this.reportAi.removeConversation(auth, id); }

  /** A2: executive summary of one report / pack, grounded on the dictionary values in the caller's scope. */
  @Post('summary') @HttpCode(200)
  summary(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.reportAi.summary(auth, body);
  }

  /** A4: variance explainer for one metric at the drill-down. */
  @Post('variance') @HttpCode(200)
  variance(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.reportAi.variance(auth, body);
  }

  /** A3: anomaly and early-warning scan over the banded metrics. Admin only. */
  @Post('anomaly-scan') @HttpCode(200)
  anomalyScan(@Auth() auth: AuthContext) {
    return this.reportAi.anomalyScan(auth);
  }

  /** The open anomalies, highest severity first (the alert engine's feed). */
  @Get('anomalies')
  anomalies() {
    return this.reportAi.anomalies();
  }

  /** Acknowledges one open anomaly (a human owns it now). */
  @Post('anomalies/:id/acknowledge') @HttpCode(200)
  acknowledgeAnomaly(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.reportAi.acknowledgeAnomaly(auth, id, body);
  }

  /** Dismisses one open or acknowledged anomaly. */
  @Post('anomalies/:id/dismiss') @HttpCode(200)
  dismissAnomaly(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.reportAi.dismissAnomaly(auth, id, body);
  }

  /** The caller's AI outputs (a System Admin sees all), latest first. */
  @Get('outputs')
  outputs() {
    return this.reportAi.outputs();
  }

  /** One AI output with its full audit row. */
  @Get('outputs/:id')
  output(@Param('id') id: string) {
    return this.reportAi.output(id);
  }

  /** A human confirms a draft output for sending. */
  @Post('outputs/:id/confirm') @HttpCode(200)
  confirm(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.reportAi.confirm(auth, id, body);
  }

  /** Sends a confirmed output onward. A draft is refused: confirm it first. */
  @Post('outputs/:id/send') @HttpCode(200)
  send(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.reportAi.send(auth, id, body);
  }

  /** Discards a draft or confirmed output. */
  @Post('outputs/:id/discard') @HttpCode(200)
  discard(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.reportAi.discard(auth, id, body);
  }

  /** Contract/field AI + evidence rules assess (AI-06/AI-08, compute-only). */
  @Post('field-evidence/assess') @HttpCode(200)
  fieldEvidenceAssess(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.reportAi.fieldEvidenceAssess(auth, body);
  }

  /** Board-pack assembly assess (compute-only; missing required sections named). */
  @Post('board-pack/assess') @HttpCode(200)
  boardPackAssess(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.reportAi.boardPackAssess(auth, body);
  }

  /** A5: the report-AI settings (kill switch, confirmation rule, summary length, anomaly bands). */
  @Get('settings')
  async settings(@Res({ passthrough: true }) res: Response) {
    const r = await this.reportAi.settings();
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Put('settings')
  async saveSettings(
    @Auth() auth: AuthContext,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.reportAi.saveSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }
}
