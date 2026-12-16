import { PoReceiptCheckController } from '../poreceipt/po-receipt-check.controller';
import { PoReceiptCheckService } from '../poreceipt/po-receipt-check.service';
import { SiteSignController } from '../sitesign/site-sign.controller';
import { SiteSignService } from '../sitesign/site-sign.service';
import { WarehouseLotsController } from './warehouse-lots.controller';
import { WarehouseLotsService } from './warehouse-lots.service';

/** Warehouse area wiring (app.module import ceiling): PO receipt check (1484),
 * Site Sign POD (12231) and warehouse lots (3822) register through this list. */
export const WAREHOUSE_AREA_CONTROLLERS = [PoReceiptCheckController, SiteSignController, WarehouseLotsController];
export const WAREHOUSE_AREA_PROVIDERS = [PoReceiptCheckService, SiteSignService, WarehouseLotsService];
