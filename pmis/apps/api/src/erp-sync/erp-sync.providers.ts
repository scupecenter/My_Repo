import { ErpSyncController } from './erp-sync.controller';
import { ErpSyncService } from './erp-sync.service';

/** The ERP sync module as two lists, spread into app.module.ts (area provider list, so app.module imports stay at the ceiling). */
export const ERP_SYNC_CONTROLLERS = [ErpSyncController];
export const ERP_SYNC_PROVIDERS = [ErpSyncService];
