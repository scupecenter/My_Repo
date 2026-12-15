import { BiFeedController } from './bi-feed.controller';
import { BiFeedService } from './bi-feed.service';
import { BiSettingsController } from './bi-settings.controller';
import { BiSettingsService } from './bi-settings.service';
import { BI_DATASET_SOURCE, CompositeBiDatasetSource, type BiDatasetSource } from '../common/bi-dataset-source';
import { PmoBiSource } from '../pmo-reports/pmo-bi.source';

/** The whole BI feed as two lists, spread into app.module.ts. The dataset source is the single line to change (or remove) to connect another source. */
export const BI_CONTROLLERS = [BiFeedController, BiSettingsController];
export const BI_PROVIDERS = [BiFeedService, BiSettingsService, { provide: BI_DATASET_SOURCE, useFactory: (pmo: PmoBiSource): BiDatasetSource => new CompositeBiDatasetSource([pmo]), inject: [PmoBiSource] }];
