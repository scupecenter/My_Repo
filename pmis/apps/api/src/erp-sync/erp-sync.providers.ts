import { ErpSyncController } from './erp-sync.controller';
import { ErpSyncService } from './erp-sync.service';
import { ErpSyncPort } from '../common/erp-sync.port';

/** The ERP sync module as two lists, spread into app.module.ts (area provider list, so app.module imports stay at the ceiling). */
export const ERP_SYNC_CONTROLLERS = [ErpSyncController];
export const ERP_SYNC_PROVIDERS = [ErpSyncService, { provide: ErpSyncPort, useExisting: ErpSyncService }];
