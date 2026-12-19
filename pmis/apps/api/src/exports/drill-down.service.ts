import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { DbDoorService } from "../platform/db-door";

export interface DrillTrailStep { label: string; path: string }
export interface DrillDownResult { kind: string; id: string; path: string; title: string; summary: string; trail: DrillTrailStep[] }

/**
 * R1-4 (migration 10101, items #828, #842): drill down from a report row to its record.
 * The database resolves the target and re-checks the caller's grants on open (the module view grant and the region),
 * so a record the caller may no longer read is refused, never leaked. A kind whose backing content has not landed
 * answers not_found with the dependency named. The trail is the live ancestry (register -> record, site -> project
 * -> portfolio), each step a drill-down of its own.
 */
@Injectable()
export class DrillDownService {
  constructor(private readonly door: DbDoorService, private readonly access: AccessService) {}

  /** GET /exports/drill/:kind/:id */
  async drill(auth: AuthContext, kind: string, id: string): Promise<DrillDownResult> {
    await this.access.requireModuleView(auth, 'reports');
    const r = await this.door.queryRows<{ j: DrillDownResult }[]>(Prisma.sql`SELECT report_drill_resolve(${kind}::text, ${id}::text) AS j`);
    return r[0]!.j;
  }
}
