import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { DbService } from '../db/db.service';

export interface RegionDto {
  id: number;
  code: string;
  name_en: string;
  name_ar: string | null;
  visible: boolean;
  site_count: number;
}

/** The contract's display codes of the seven original regions; a region added in Lists (N-109) shows its own code. Hidden regions are not listed. */
export const REGION_CODES: Record<number, string> = { 1: 'Tripoli', 2: 'Middle', 3: 'WM', 4: 'Zawia', 5: 'Benghazi', 6: 'GM', 7: 'Sebha' };

@Injectable()
export class RegionsService {
  constructor(private readonly db: DbService) {}

  /**
   * GET /regions. `visible` = the caller can see sites of the region in at least one module: every region for a System Admin,
   * otherwise the union of the regions of the active assignments (app_resolve_region_ids, ADR 0003).
   */
  async list(auth: AuthContext): Promise<{ items: RegionDto[] }> {
    const rows = await this.db.tx.region.findMany({ where: { is_active: true }, orderBy: [{ sort_order: 'asc' }, { id: 'asc' }] });
    // N-044: the sites of each region that the caller can see (row security limits the count to the caller's regions)
    const counts = new Map((await this.db.tx.site.groupBy({ by: ['region_id'], _count: { _all: true } })).map((c) => [c.region_id, c._count._all]));
    let all = auth.state.isAdmin;
    const ids = new Set<number>();
    if (!all) {
      const r = await this.db.tx.$queryRaw<{ v: string }[]>`SELECT app_resolve_region_ids(${auth.user.id}::uuid) AS v`;
      const v = r[0]?.v ?? '';
      if (v === '*') all = true;
      else v.split(',').filter((x) => x !== '').forEach((x) => ids.add(Number(x)));
    }
    return {
      items: rows.map((r) => ({
        id: r.id,
        code: REGION_CODES[r.id] ?? r.code,
        name_en: r.name_en,
        name_ar: r.name_ar,
        visible: all || ids.has(r.id),
        site_count: counts.get(r.id) ?? 0,
      })),
    };
  }
}
