import { AccessService } from '../../access/access.service';
import { Ai48Store, type Ai48Ctx, type Ai48Field, type Ai48Op, type PersistedStoreConfig } from '../../ai-design48/persisted';
import { DbService } from '../../db/db.service';

export type Perf57Field = Ai48Field;
export type Perf57Op = Ai48Op;
export type Perf57Ctx = Ai48Ctx;

const PERF57_ITEM_MODULE: Record<string, string> = {
  "PERF-05": "admin.settings",
  "PERF-07": "admin.settings"
};

export const PERF57_STORE_CONFIG: PersistedStoreConfig = {
  prefix: 'perf57',
  itemModule: PERF57_ITEM_MODULE,
  defaultModule: 'admin.settings',
  contextModules: ['admin.settings'],
  jobName: 'perf57_triggers',
};

export class Perf57Store extends Ai48Store {
  constructor(db: DbService, access: AccessService) {
    super(db, access, PERF57_STORE_CONFIG);
  }
}
