import { ReportLibraryController } from './report-library.controller';
import { ReportLibraryService } from './report-library.service';
import { ReportTemplatesController } from './report-templates.controller';
import { ReportTemplatesService } from './report-templates.service';
import { ReportSourceGovernanceController } from './report-source-governance.controller';
import { ReportSourceGovernanceService } from './report-source-governance.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { ReportDesignsService } from './report-designs.service';
import { ReportAdvancedService } from './report-advanced.service';
import { ReportCustomService } from './report-custom.service';
import { Design48Report22Controller } from '../ai-design48/report22.controller';
import { Design48Report22Service } from '../ai-design48/report22.service';
import { ReportIntelligenceController } from './report-intelligence.controller';
import { ReportIntelligenceService } from './report-intelligence.service';
import { ReportGovernanceController } from './report-governance.controller';
import { ReportGovernanceService } from './report-governance.service';

/** Report Center area wiring (architecture gate: app.module imports only shrink). */
export const REPORTS_CONTROLLERS = [
  ReportLibraryController, ReportTemplatesController, ReportSourceGovernanceController,
  ReportsController, Design48Report22Controller, ReportIntelligenceController, ReportGovernanceController,
];
export const REPORTS_PROVIDERS = [
  ReportLibraryService, ReportTemplatesService, ReportSourceGovernanceService,
  ReportsService, ReportDesignsService, ReportAdvancedService, ReportCustomService, Design48Report22Service, ReportIntelligenceService, ReportGovernanceService,
];
