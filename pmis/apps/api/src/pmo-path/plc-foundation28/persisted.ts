import { AccessService } from '../../access/access.service';
import { Ai48Store, type Ai48Ctx, type Ai48Op, type PersistedStoreConfig } from '../../ai-design48/persisted';
import { DbService } from '../../db/db.service';

export type Plc28Op = Ai48Op;
export type Plc28Ctx = Ai48Ctx;

const PLC28_ITEM_MODULE: Record<string, string> = {
  "PLC-001": "templates",
  "PLC-002": "templates",
  "PLC-003": "templates",
  "PLC-004": "templates",
  "PLC-005": "acceptance_tests",
  "PLC-006": "templates",
  "PLC-007": "templates",
  "PLC-008": "templates",
  "PLC-009": "templates",
  "PLC-010": "deliverables",
  "PLC-011": "deliverables",
  "PLC-012": "admin.settings",
  "PLC-013": "approvals",
  "PLC-014": "approvals",
  "PLC-015": "change_control",
  "PLC-016": "deliverables",
  "PLC-017": "deliverables",
  "PLC-018": "deliverables",
  "PLC-019": "deliverables",
  "PLC-020": "deliverables",
  "PLC-021": "approvals",
  "PLC-022": "approvals",
  "PLC-023": "approvals",
  "PLC-024": "risks",
  "PLC-025": "change_control",
  "PLC-026": "approvals",
  "PLC-027": "deliverables",
  "PLC-028": "acceptance_tests"
};

export const PLC28_STORE_CONFIG: PersistedStoreConfig = {
  prefix: 'plc28',
  itemModule: PLC28_ITEM_MODULE,
  defaultModule: 'deliverables',
  fallbackGrant: 'deliverables',
  contextModules: ['deliverables', 'admin.settings'],
  jobName: 'plc28_triggers',
};

/** Persisted plc28 core on the one shared store owner: its own database
 * doors (plc28_*), item modules and deliverables fallback, named as
 * config; scope/permissions stay server-derived in the doors. */
export class Plc28Store extends Ai48Store {
  constructor(db: DbService, access: AccessService) {
    super(db, access, PLC28_STORE_CONFIG);
  }
}

