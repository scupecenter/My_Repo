import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { DbService } from '../db/db.service';

// Re-exported so subclasses declare their Nest constructor (design:paramtypes
// for db/access/step-up) without duplicating this import header.
export { AccessService, DbService, StepUpService };

/**
 * Shared door base for PMO services whose writes go through database
 * functions behind the real permission grid: one owner for the injected
 * db/access/step-up trio and the admin-settings save guard (System Admin,
 * step-up, If-Match version), so each PMO service keeps only its own
 * doors and rules.
 */
export abstract class PmoDoorService {
  protected constructor(
    protected readonly db: DbService,
    protected readonly access: AccessService,
    protected readonly stepUp: StepUpService,
  ) {}

  /** Step-up plus the If-Match version for an admin settings save (`*` is null: any version, as the doors accept). */
  protected async stepUpVersion(auth: AuthContext, ifMatch: string | undefined): Promise<number | null> {
    await this.stepUp.require(auth);
    return parseIfMatch(ifMatch);
  }
}
