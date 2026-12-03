import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';

const putBody = z.object({ enabled: z.boolean(), reason: z.string().trim().min(3).max(900) }).strict();

export interface RegisterFoldStateDto {
  enabled: boolean;
  register_rows: number;
  folded_rows: number;
  parity_open: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

/**
 * The register field fold (migration 4833, contract 0.15.4833, U-27 step 4): the switch behind which register fields are read from the one field
 * definition table instead of register_fields. Off by default. The database owns the rule: the state, the fold it runs before the switch may go on,
 * the parity it requires to be empty, the right check, the version and the audit row. The service only shapes the call and keeps the step-up method
 * of the session. Turning the switch off never moves rows back; register_fields is dropped in a later reviewed change (the U-27 spec), never here.
 */
@Injectable()
export class RegisterFoldService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService, private readonly access: AccessService) {}

  /** GET /settings/register-fold (a fields settings screen: a fields admin reads the switch, the counts and the open parity rows) */
  async getState(): Promise<RegisterFoldStateDto> {
    await this.access.requireAdmin('fields', 'view');
    const rows = await this.db.tx.$queryRaw<{ j: RegisterFoldStateDto }[]>(Prisma.sql`SELECT register_fold_state() AS j`);
    return rows[0]!.j;
  }

  /** PUT /settings/register-fold: on runs the fold and refuses while a parity run is not empty; off only flips the switch. */
  async setState(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<RegisterFoldStateDto> {
    const b = parse(putBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.access.requireAdmin('fields', 'edit');
    await this.db.tx.$executeRaw`SAVEPOINT fold_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ j: RegisterFoldStateDto }[]>(
        Prisma.sql`SELECT admin_set_register_fold(${b.enabled}::boolean, ${b.reason}::text, ${etag ?? null}::integer) AS j`,
      );
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT fold_call`;
      return rows[0]!.j;
    } catch (e) {
      const p = e instanceof ProblemException ? e : mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT fold_call`;
      if (p.code === 'step_up_required') await this.stepUp.require(auth);
      throw p;
    }
  }
}
