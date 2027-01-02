import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { problems } from '../common/problem';
import { DbDoorService } from '../platform/db-door';

/**
 * The one door the methodology services share: DbDoorService for SQL,
 * AccessService for visibility, StepUpService for writes, the reason schema
 * every versioned write carries, and the uuid/write guards. Methodology and
 * methodology-linkage extend this base; neither re-declares the wiring.
 */
export const methodologyReason = z.string().trim().min(3).max(1000);

export interface Versioned { version: number; [key: string]: unknown }

export abstract class MethodologyDoor {
  /** The visibility scope writes require ('dashboard' or 'pmo'). */
  protected abstract readonly writeScope: string;

  protected constructor(
    protected readonly door: DbDoorService,
    protected readonly access: AccessService,
    protected readonly stepUp: StepUpService,
  ) {}

  protected uuid(value: string, path: string): string {
    if (!z.string().uuid().safeParse(value).success) {
      throw problems.validation([{ path, code: 'invalid', message: `${path} is a uuid.` }]);
    }
    return value;
  }

  protected async write<T>(auth: AuthContext, projectId: string, run: () => Promise<T>): Promise<T> {
    this.uuid(projectId, '/id');
    await this.access.requireProjectVisible(projectId, this.writeScope, 'edit');
    await this.stepUp.require(auth);
    return run();
  }
}
