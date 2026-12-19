import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { DbService } from '../db/db.service';

interface OverviewItem {
  key: string;
  name_en: string;
  name_ar: string | null;
  state: 'on' | 'off';
  detail: string;
  last_run_at: string | null;
  last_result: string | null;
  link: string;
}

/**
 * WH-29 (contract 0.15.1514): Settings, Alerts, Automation overview. One read-only, derived list of every automatic switch:
 * the scheduler ticks (job_registry, 1097) with their last run (job_runs, 0045), the unattended-export system switch and its
 * schedules (0659), the skip notices (1514), the dashboard snapshot schedule (0.15.430), the pm schedule timer and its
 * notices (1455/1472), and the daily-plan copy option (1473). Everything is read through the existing doors or read-only
 * tables; this service changes nothing and has no door of its own. The links point at the screen that owns each switch.
 */
@Injectable()
export class AutomationOverviewService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async overview(auth: AuthContext): Promise<{ items: OverviewItem[] }> {
    await this.access.requireAnyModuleView(auth, ['admin.settings']);
    const items: OverviewItem[] = [];

    // The scheduler ticks with their last recorded run.
    const registry = (await this.db.tx.$queryRaw<{ r: { items: { code: string; label_en: string; label_ar: string | null; cadence: string; is_active: boolean }[] } }[]>
      (Prisma.sql`SELECT job_registry_json() AS r`))[0]?.r ?? { items: [] };
    let lastRuns = new Map<string, { at: string; outcome: string }>();
    try {
      const runs = await this.db.tx.$queryRaw<{ name: string; started_at: string; outcome: string }[]>
        (Prisma.sql`SELECT DISTINCT ON (name) name, started_at::text, outcome FROM job_runs ORDER BY name, started_at DESC`);
      lastRuns = new Map(runs.map((r) => [r.name, { at: r.started_at, outcome: r.outcome }]));
    } catch { /* the runs log is best effort here */ }
    for (const j of registry.items) {
      const run = lastRuns.get(j.code);
      items.push({
        key: `tick.${j.code}`, name_en: j.label_en, name_ar: j.label_ar, state: j.is_active ? 'on' : 'off',
        detail: j.cadence, last_run_at: run?.at ?? null, last_result: run?.outcome ?? null, link: '/admin/logs/job-runs',
      });
    }

    // Scheduled exports: the system switch, the schedules and the skip notices.
    const un = (await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT export_unattended_json() AS j`))[0]?.j ?? {};
    const scheds = ((await this.db.tx.$queryRaw<{ r: { items: { enabled?: boolean; last_started_at?: string | null; last_error?: string | null }[] } }[]>
      (Prisma.sql`SELECT export_schedules_json() AS r`))[0]?.r.items) ?? [];
    const lastStarted = scheds.map((s) => s.last_started_at).filter((x): x is string => !!x).sort().pop() ?? null;
    const lastError = scheds.map((s) => s.last_error).filter((x): x is string => !!x).pop() ?? null;
    const enabledCount = scheds.filter((s) => s.enabled !== false).length;
    items.push({
      key: 'export.unattended', name_en: 'Unattended scheduled exports', name_ar: null, state: un.enabled === true ? 'on' : 'off',
      detail: `${enabledCount} of ${scheds.length} schedules on`, last_run_at: lastStarted, last_result: lastError, link: '/admin/settings/data/export',
    });
    items.push({
      key: 'export.skip_notify', name_en: 'Skipped export notices', name_ar: null, state: un.notify === true ? 'on' : 'off',
      detail: 'notifies the owner and the System Admins of a skipped run', last_run_at: null, last_result: null, link: '/admin/settings/data/export',
    });

    // The weekly dashboard snapshot.
    const snap = (await this.db.tx.$queryRaw<{ j: { weekday: number } }[]>(Prisma.sql`SELECT snapshot_weekday_json() AS j`))[0]?.j;
    const lastSnap = await this.db.tx.$queryRaw<{ d: string | null }[]>(Prisma.sql`SELECT max(snapshot_date)::text AS d FROM dash_snapshot_runs`);
    items.push({
      key: 'dashboard.snapshot', name_en: 'Dashboard snapshot', name_ar: null, state: 'on',
      detail: `weekly, weekday ${snap?.weekday ?? '?'}`, last_run_at: lastSnap[0]?.d ?? null, last_result: null, link: '/admin/settings/screens/dashboard',
    });

    // The pm schedule timer and its notices (ENG-4, 1455/1472).
    const pm = (await this.db.tx.$queryRaw<{ j: { enabled: boolean; notify: boolean } }[]>(Prisma.sql`SELECT pm_auto_json() AS j`))[0]?.j;
    const pmScheds = ((await this.db.tx.$queryRaw<{ j: { schedules: { active?: boolean; last_generated_at?: string | null; last_skipped_at?: string | null }[] } }[]>
      (Prisma.sql`SELECT pm_schedules_json() AS j`))[0]?.j.schedules) ?? [];
    const pmLast = pmScheds.flatMap((s) => [s.last_generated_at, s.last_skipped_at]).filter((x): x is string => !!x).sort().pop() ?? null;
    const pmActive = pmScheds.filter((s) => s.active !== false).length;
    items.push({
      key: 'pm.auto', name_en: 'Scheduled drafts (pm timer)', name_ar: null, state: pm?.enabled === true ? 'on' : 'off',
      detail: `${pmActive} of ${pmScheds.length} schedules on`, last_run_at: pmLast, last_result: null, link: '/admin/settings/screens/pm-schedules',
    });
    items.push({
      key: 'pm.auto_notify', name_en: 'Scheduled draft notices', name_ar: null, state: pm?.notify === true ? 'on' : 'off',
      detail: 'notifies the owner and the System Admins of a skipped run', last_run_at: null, last_result: null, link: '/admin/settings/screens/pm-schedules',
    });

    // The daily-plan copy option (1473).
    const dp = (await this.db.tx.$queryRaw<{ j: { enabled: boolean } }[]>(Prisma.sql`SELECT dp_copy_settings_json() AS j`))[0]?.j;
    items.push({
      key: 'daily_plan.copy_previous', name_en: 'Copy the previous plan', name_ar: null, state: dp?.enabled === true ? 'on' : 'off',
      detail: 'offers the previous working day as a draft', last_run_at: null, last_result: null, link: '/admin/settings/screens/daily-plan',
    });

    return { items };
  }
}
