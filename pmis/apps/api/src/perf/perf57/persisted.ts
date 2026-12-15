import { AccessService } from '../../access/access.service';
import {
  Ai48Store, rejectForgedScope,
  type Ai48Ctx, type Ai48Field, type Ai48Op, type Ai48Record,
  type PersistedStoreConfig,
} from '../../ai-design48/persisted';
import { DbService } from '../../db/db.service';

/**
 * Persisted perf57 measurement core (PERF-05/PERF-07): the same store
 * behaviour as ai48 (one owner, jscpd wave 2) over the perf57 database
 * doors, with admin.settings as its only module and no ai grant fallback.
 */
export type Perf57Record = Ai48Record;
export type Perf57Field = Ai48Field;
export type Perf57Op = Ai48Op;
export type Perf57Ctx = Ai48Ctx;
export { rejectForgedScope };

const PERF57_ITEM_MODULE: Record<string, string> = {
  "PERF-05": "admin.settings",
  "PERF-07": "admin.settings"
};
export const perf57Module = (item: string): string => PERF57_ITEM_MODULE[item] ?? 'admin.settings';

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
