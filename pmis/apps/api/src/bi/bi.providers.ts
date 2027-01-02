import { BiFeedController } from './bi-feed.controller';
import { BiFeedService } from './bi-feed.service';
import { BiODataController } from './bi-odata.controller';
import { BiODataService } from './bi-odata.service';
import { BiSettingsService } from './bi-settings.service';
import { BI_DATASET_SOURCE, CompositeBiDatasetSource, type BiDatasetSource } from './bi-dataset-source';
import { PmoBiSource } from './pmo-bi.source';
import { BI_DATASET_SOURCE } from './bi-dataset-source';
import { ReportCenterBiSource } from './bi-report-center.source';

/** The whole BI feed as two lists, spread into app.module.ts. The dataset source is the single line to change (or remove) to connect another source. */
export const BI_CONTROLLERS = [BiFeedController, BiODataController];
export const BI_PROVIDERS = [BiFeedService, BiODataService, BiSettingsService, { provide: BI_DATASET_SOURCE, useFactory: (pmo: PmoBiSource): BiDatasetSource => new CompositeBiDatasetSource([pmo]), inject: [PmoBiSource] }];
export const BI_CONTROLLERS = [BiFeedController, BiSettingsController];
export const BI_PROVIDERS = [BiFeedService, BiSettingsService, { provide: BI_DATASET_SOURCE, useClass: ReportCenterBiSource }];
