import { Body, Controller, Get, Headers, Param, Post, Put, Query } from '@nestjs/common';
import { ReportSourceGovernanceService } from './report-source-governance.service';

/**
 * C1-14 (migration 10321): source index governance — freshness, quality,
 * certified reports, lineage. The session guard is global; the database
 * doors check the System Admin right (settings, quality) and reports.certify
 * (grant/revoke). The index itself filters to the caller's visible sources
 * (the R1-2 index passes `keys`); the lineage builder prunes the rest.
 */
@Controller('reports/source-index')
export class ReportSourceGovernanceController {
  constructor(private readonly svc: ReportSourceGovernanceService) {}

  @Get('settings')
  getSettings() {
    return this.svc.getSettings();
  }

  @Put('settings')
  setSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.setSettings(ifMatch, body);
  }

  @Get()
  index(@Query('keys') keys?: string) {
    return this.svc.index(keys);
  }

  @Post('certifications/expire-check')
  expireCheck() {
    return this.svc.expireCheck();
  }

  @Get('certifications/:reportKey')
  getCertification(@Param('reportKey') reportKey: string) {
    return this.svc.getCertification(reportKey);
  }

  @Post('certifications/:reportKey/request')
  requestCertification(@Param('reportKey') reportKey: string, @Body() body: unknown) {
    return this.svc.requestCertification(reportKey, body);
  }

  @Post('certifications/:reportKey/grant')
  grantCertification(@Param('reportKey') reportKey: string, @Body() body: unknown) {
    return this.svc.grantCertification(reportKey, body);
  }

  @Post('certifications/:reportKey/revoke')
  revokeCertification(@Param('reportKey') reportKey: string, @Body() body: unknown) {
    return this.svc.revokeCertification(reportKey, body);
  }

  @Get('lineage/:reportKey')
  lineage(@Param('reportKey') reportKey: string, @Query('visible') visible?: string) {
    return this.svc.lineage(reportKey, visible);
  }

  @Post('lineage/:reportKey/snapshot')
  saveLineageSnapshot(@Param('reportKey') reportKey: string, @Body() body: unknown) {
    return this.svc.saveLineageSnapshot(reportKey, body);
  }

  @Post(':sourceKey/refresh')
  refresh(@Param('sourceKey') sourceKey: string) {
    return this.svc.refresh(sourceKey);
  }

  @Post(':sourceKey/quality')
  setQuality(@Param('sourceKey') sourceKey: string, @Body() body: unknown) {
    return this.svc.setQuality(sourceKey, body);
  }
}
