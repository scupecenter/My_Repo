import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common'; // FEAT-12
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ContractorPerformanceService } from './contractor-performance.service';
import { ContractorsService } from './contractors.service';

/** P4b (contract 0.12.9, migration 0061): Contractors and Procurement reports (Q142, Q145) and the contractor rules (Q147, D145b). */
@Controller()
export class ContractorsController {
  constructor(private readonly svc: ContractorsService, private readonly perf: ContractorPerformanceService) {}

  @Get('reports/team-scope-mismatch')
  mismatch(@Auth() auth: AuthContext) {
    return this.svc.mismatch(auth);
  }

  @Get('reports/contractors-completeness')
  completeness(@Auth() auth: AuthContext) {
    return this.svc.completeness(auth);
  }

  @Get('reports/contractor-performance')
  performance(@Auth() auth: AuthContext) {
    return this.perf.report(auth);
  }

  @Get('reports/gecol-hlc-counts')
  gecolHlcCounts() {
    return this.svc.gecolHlcCounts();
  }

  // FEAT-12 tender evaluation, award and supplier prequalification
  @Get('tenders/dashboard')
  tenderDashboard(@Auth() auth: AuthContext) { return this.svc.tenderDashboard(auth); }
  @Post('tenders/qualifications') @HttpCode(200)
  tenderQualification(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.tenderQualification(auth, body);
  }
  @Get('tenders/invitation-list')
  tenderInvitationList(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.tenderInvitationList(auth, q);
  }
  @Post('tenders/:id/bidders') @HttpCode(200)
  tenderBidder(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.tenderRecord(auth, id, 'bidders', body);
  }
  @Post('tenders/:id/criteria') @HttpCode(200)
  tenderCriterion(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.tenderRecord(auth, id, 'criteria', body);
  }
  @Post('tenders/:id/scores') @HttpCode(200)
  tenderScore(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.tenderRecord(auth, id, 'scores', body);
  }
  @Post('tenders/:id/prices') @HttpCode(200)
  tenderPrice(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.tenderRecord(auth, id, 'prices', body);
  }
  @Post('tenders/:id/clarifications') @HttpCode(200)
  tenderClarification(@Auth() auth: AuthContext, @Param('id') id: string,
    @Body() body: unknown) {
    return this.svc.tenderRecord(auth, id, 'clarifications', body);
  }
  @Post('tenders/:id/lots') @HttpCode(200)
  tenderLot(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.tenderRecord(auth, id, 'lots', body);
  }
  @Get('tenders/:id/compare')
  tenderCompare(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.tenderCompare(auth, id);
  }
  @Post('tenders/:id/technical-close') @HttpCode(200)
  tenderTechnicalClose(@Auth() auth: AuthContext, @Param('id') id: string,
    @Body() body: unknown) {
    return this.svc.tenderTechnicalClose(auth, id, body);
  }
  @Post('tenders/:id/recommend') @HttpCode(200)
  tenderRecommend(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.tenderRecommend(auth, id);
  }
  @Post('tenders/:id/award') @HttpCode(200)
  tenderAward(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.tenderAward(auth, id, body);
  }
  // DOM-25 RFQ, sealed bids, two-person opening, PO draft, 3-way match
  @Post('tenders/:id/invites') @HttpCode(200)
  tenderInvite(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.tenderDom25(auth, id, 'tender_invite', body);
  }
  @Post('tenders/:id/bids') @HttpCode(200)
  tenderBid(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.tenderDom25(auth, id, 'tender_bid_submit', body);
  }
  @Post('tenders/:id/bids/open') @HttpCode(200)
  tenderBidsOpen(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.tenderDom25(auth, id, 'tender_bids_open', body);
  }
  @Get('tenders/:id/bids/compare')
  tenderBidCompare(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.tenderBidCompare(auth, id);
  }
  @Post('tenders/:id/po-draft') @HttpCode(200)
  tenderPoDraft(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.tenderDom25(auth, id, 'tender_po_draft_create', body);
  }
  @Post('tenders/:id/three-way-match') @HttpCode(200)
  tenderMatch(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.tenderDom25(auth, id, 'tender_three_way_match', body);
  }
}
