import { BiFeedController } from './bi-feed.controller';
import { BiFeedService } from './bi-feed.service';
import { BiODataController } from './bi-odata.controller';
import { BiODataService } from './bi-odata.service';
import { BI_DATASET_SOURCE, EmptyBiDatasetSource } from './bi-dataset-source';

/** The whole BI feed as two lists, spread into app.module.ts. The dataset source is the single line to change (or remove) to connect another source. */
export const BI_CONTROLLERS = [BiFeedController, BiODataController];
export const BI_PROVIDERS = [BiFeedService, BiODataService, { provide: BI_DATASET_SOURCE, useClass: EmptyBiDatasetSource }];
