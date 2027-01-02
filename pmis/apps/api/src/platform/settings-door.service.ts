import type { AccessService } from '../access/access.service';
import type { StepUpService } from '../auth/step-up.service';
import type { DbService } from '../db/db.service';
import { DoorService } from './db-door';

/**
 * The settings door service shape (jscpd wave 3): the database door
 * plus the access and step-up services every settings write checks,
 * in the constructor order Nest already injects them.
 */
export abstract class SettingsDoorService extends DoorService {
  protected constructor(
    db: DbService,
    protected readonly access: AccessService,
    protected readonly stepUp: StepUpService,
  ) {
    super(db);
  }
}
