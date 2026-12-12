import { MetricsDictionaryController } from './metrics-dictionary.controller';
import { MetricsDictionaryService } from './metrics-dictionary.service';
import { ScheduledReportsController } from './scheduled-reports.controller';
import { ScheduledReportsService } from './scheduled-reports.service';
import { ODataController } from './odata.controller';
import { PmoBiSource } from './pmo-bi.source';

/** The PMO reports as two lists, spread into app.module.ts after the BI spreads. The PMO source is connected to the BI feed in bi.providers.ts. */
export const PMO_REPORTS_CONTROLLERS = [MetricsDictionaryController, ScheduledReportsController, ODataController];
export const PMO_REPORTS_PROVIDERS = [MetricsDictionaryService, ScheduledReportsService, PmoBiSource];
