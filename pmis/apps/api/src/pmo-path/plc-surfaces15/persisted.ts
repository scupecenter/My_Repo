import { AccessService } from '../../access/access.service';
import { Ai48Store, type Ai48Ctx, type Ai48Field, type Ai48Op, type PersistedStoreConfig } from '../../ai-design48/persisted';
import { DbService } from '../../db/db.service';

export type Plc15Field = Ai48Field;
export type Plc15Op = Ai48Op;
export type Plc15Ctx = Ai48Ctx;

export const PLC15_ITEM_MODULE: Record<string, string> = {
  "PLC-126": "admin.settings",
  "PLC-127": "deliverables",
  "PLC-128": "deliverables",
  "PLC-129": "dashboard",
  "PLC-130": "reports",
  "PLC-131": "messages",
  "PLC-132": "contract_boq",
  "PLC-133": "library",
  "PLC-134": "roles",
  "PLC-135": "approvals",
  "PLC-136": "messages",
  "PLC-137": "messages",
  "PLC-138": "messages",
  "PLC-139": "reports",
  "PLC-140": "audit"
};
/** The one item definition for the surface: exactly PLC-126..PLC-140, derived
 * from the permission-module map so definition, permissions and display agree. */
export const PLC15_ITEMS: readonly string[] = Object.keys(PLC15_ITEM_MODULE);
export const plc15Module = (item: string): string => PLC15_ITEM_MODULE[item] ?? 'deliverables';

export const PLC15_STORE_CONFIG: PersistedStoreConfig = {
  prefix: 'plc15',
  itemModule: PLC15_ITEM_MODULE,
  defaultModule: 'deliverables',
  fallbackGrant: 'deliverables',
  contextModules: ['deliverables', 'admin.settings'],
  jobName: 'plc15_triggers',
};

/** Persisted plc15 core on the one shared store owner: its own database
 * doors (plc15_*), item modules and deliverables fallback, named as
 * config; scope/permissions stay server-derived in the doors. */
export class Plc15Store extends Ai48Store {
  constructor(db: DbService, access: AccessService) {
    super(db, access, PLC15_STORE_CONFIG);
  }
}

