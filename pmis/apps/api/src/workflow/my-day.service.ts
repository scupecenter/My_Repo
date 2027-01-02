import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { DbService } from '../db/db.service';
import { TaskViewService } from '../documents/task-view.service';

export interface MyDayDto {
  /** The strip is on (ui.features section my_day, Settings > Screens > Interface). */
  enabled: boolean;
  /** My open tasks past their SLA maximum (the late bucket of My Work). */
  late: number;
  /** My open tasks whose due date is today. */
  due_today: number;
  /** The items waiting for my review or approval (the Approvals inbox). */
  awaiting_my_approval: number;
  /** followed_change notifications of the last change_days days. */
  followed_changed: number;
  change_days: number;
}

/**
 * GET /me/day (work item N-076, migration 0850): the four counts of the "My day" strip on Home - late, due today, awaiting my
 * approval and followed sites changed - read with the caller's rights and region scope (the same rules as My Work and the
 * Approvals inbox). A module the caller cannot use counts as 0; the strip stays readable for everyone. The change window and
 * the on/off are the ui.features section my_day.
 */
@Injectable()
export class MyDayService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly view: TaskViewService,
  ) {}

  async day(auth: AuthContext): Promise<MyDayDto> {
    const me = auth.user.id;
    const j = await this.db.tx.$queryRaw<{ j: { sections?: { my_day?: { enabled?: unknown; change_days?: unknown } } } }[]>(Prisma.sql`SELECT ui_features_json() AS j`);
    const md = j[0]?.j?.sections?.my_day ?? {};
    const enabled = md.enabled !== false;
    const cd = Number(md.change_days);
    const change_days = Number.isInteger(cd) && cd >= 1 && cd <= 30 ? cd : 3;

    // the caller can act at the current level now (the same rule as My Work)
    const mine = Prisma.sql`coalesce(
      t.ball_in_court_user_id = ${me}::uuid
      OR (k.rule::text = 'all_members' AND EXISTS (SELECT 1 FROM task_level_voters v WHERE v.task_id = t.id AND v.level = t.current_level AND v.round = t.level_round
                                                  AND v.user_id = ${me}::uuid AND v.voted_at IS NULL))
      OR (k.rule::text <> 'all_members' AND wf_is_eligible(t.id, k.kind, ${me}::uuid)
          AND (t.ball_in_court_user_id IS NULL OR NOT wf_is_eligible(t.id, k.kind, t.ball_in_court_user_id))),
      false)`;
    const regions = await this.access.regions('sites', 'view');
    const base: Prisma.Sql[] = [Prisma.sql`t.state IN ('open', 'entry', 'in_review', 'in_approval')`, Prisma.sql`k.kind IS NOT NULL`, mine, Prisma.sql`s.overall_status <> 'cancelled'`]; // SC-2: derived live from the site
    if (regions !== null) base.push(Prisma.sql`t.region_id = ANY(${regions}::int[])`);
    const noSites = regions !== null && regions.length === 0;
    const late = noSites ? 0 : await this.view.count(Prisma.join([...base, Prisma.sql`sl.colour = 'red'`], ' AND '));
    const due_today = noSites ? 0 : await this.view.count(Prisma.join([...base, Prisma.sql`t.due_date = cal_today()`], ' AND '));

    // the Approvals inbox total (the same scope as GET /approvals): an empty module scope counts as 0 instead of failing
    const apprRegions = await this.access.regions('approvals', 'view');
    const scopeConds: Prisma.Sql[] = [Prisma.sql`t.state IN ('in_review', 'in_approval')`];
    if (apprRegions !== null) scopeConds.push(Prisma.sql`t.region_id = ANY(${apprRegions}::int[])`);
    if (regions !== null) scopeConds.push(Prisma.sql`t.region_id = ANY(${regions}::int[])`);
    scopeConds.push(Prisma.sql`(
      (k.rule::text = 'all_members' AND EXISTS (SELECT 1 FROM task_level_voters v WHERE v.task_id = t.id AND v.level = t.current_level AND v.round = t.level_round
                                               AND v.user_id = ${me}::uuid AND v.voted_at IS NULL))
      OR (k.rule::text <> 'all_members' AND wf_is_eligible(t.id, k.kind, ${me}::uuid)
          AND (t.ball_in_court_user_id IS NULL OR t.ball_in_court_user_id = ${me}::uuid OR NOT wf_is_eligible(t.id, k.kind, t.ball_in_court_user_id)))
      OR (${auth.state.isAdmin}::boolean AND k.has_holder = false)
    )`);
    const noAppr = apprRegions !== null && apprRegions.length === 0;
    const awaiting_my_approval = noAppr || noSites ? 0 : await this.view.count(Prisma.join(scopeConds, ' AND '));

    const fw = await this.db.tx.$queryRaw<{ n: bigint }[]>(
      Prisma.sql`SELECT count(*) AS n FROM notifications WHERE user_id = ${me}::uuid AND kind = 'followed_change' AND created_at >= now() - ${change_days} * interval '1 day'`);
    return { enabled, late, due_today, awaiting_my_approval, followed_changed: Number(fw[0]?.n ?? 0), change_days };
  }
}
