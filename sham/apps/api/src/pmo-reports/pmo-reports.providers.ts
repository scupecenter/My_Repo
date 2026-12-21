import { MetricsDictionaryController } from './metrics-dictionary.controller';
import { MetricsDictionaryService } from './metrics-dictionary.service';
import { ScheduledReportsController } from './scheduled-reports.controller';
import { ScheduledReportsService } from './scheduled-reports.service';
import { PmoBiSource } from '../bi/pmo-bi.source';

/** The PMO reports as two lists, spread into app.module.ts after the BI spreads. The PMO source is connected to the BI feed in bi.providers.ts.
 * OData has ONE implementation (the BI OData controller/service in the AI/BI carrier); this carrier only contributes the PMO datasets
 * through PmoBiSource, a consumer of that single OData door — it registers no second OData controller. */
export const PMO_REPORTS_CONTROLLERS = [MetricsDictionaryController, ScheduledReportsController];
export const PMO_REPORTS_PROVIDERS = [MetricsDictionaryService, ScheduledReportsService, PmoBiSource];
