import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { DbDoorService } from "../platform/db-door";

export interface DrillTrailStep { label: string; path: string }
export interface DrillDownResult { kind: string; id: string; path: string; title: string; summary: string; trail: DrillTrailStep[]; provenance: { source: string; definition_version: number; authority: string; generated_at: string } }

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
    const r = await this.door.queryRows<{ j: Omit<DrillDownResult, 'provenance'> }[]>(Prisma.sql`SELECT report_drill_resolve(${kind}::text, ${id}::text) AS j`);
    // PLAN14-07: one source, definition and authority stamped; grants were re-checked on open in the database,
    // so an excluded project/record is refused there and never leaks a title, count or link here.
    return { ...r[0]!.j, provenance: { source: 'report_drill_resolve', definition_version: 10101, authority: 'reports module view + register/site region re-checked on open', generated_at: new Date().toISOString() } };
  }
}
