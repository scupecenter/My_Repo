import { Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { ProblemException } from '../common/problem';
import type { AuthContext } from '../common/auth.types';

/** Actions the database enum "PermissionAction" knows (the contract lists two more that migration 0007 has not added yet). */
export type DbAction = 'view' | 'create' | 'edit' | 'delete' | 'approve' | 'export' | 'import' | 'download_documents' | 'view_audit' | 'administer' | 'draft' | 'edit_definition' | 'publish' | 'propose_data' | 'approve_data' | 'sign_documents';

/** The project scope of one read (Site Hub slice 2b): the projects whose sites may appear, and whether unassigned sites may. */
export interface ProjectScope {
  mode: 'project' | 'general';
  /** Authorized project ids: the requested one in project mode, every authorized one in general mode. Never widened by the caller. */
  projectIds: string[];
  /** General mode only: sites with project_id IS NULL. Never true in a project perspective. */
  includeUnassigned: boolean;
  /** The caller holds the existing PMO perspective grant (dashboard view + the pmo dashboard tab), or is a System Admin. */
  pmoPerspective: boolean;
}

/**
 * Permission checks answer from the database resolvers (ADR 0003): the API asks, the database decides.
 * The idm_* functions repeat the same check, so a bug here cannot widen anyone's rights.
 */
@Injectable()
export class AccessService {
  constructor(private readonly db: DbService) {}

  /** System Admin, or an active delegation covering (module, action). The test every idm_* write applies. */
  async isAdmin(module: string, action: DbAction): Promise<boolean> {
    const rows = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT app_actor_is_admin(${module}, ${action}::"PermissionAction") AS ok`;
    return rows[0]?.ok === true;
  }

  async requireAdmin(module: string, action: DbAction): Promise<void> {
    if (!(await this.isAdmin(module, action))) {
      throw new ProblemException(403, 'action_forbidden', { detail: `You need ${action} on ${module}.` });
    }
  }

  /** The permission grid (profiles of the active assignments, delegations, System Admin). */
  async hasGrant(auth: AuthContext, module: string, action: DbAction): Promise<boolean> {
    const rows = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT app_has_permission(${auth.user.id}::uuid, ${module}, ${action}::"PermissionAction") AS ok`;
    return rows[0]?.ok === true;
  }

  /** A module the caller cannot use at all answers 403 module_forbidden (contract conventions). */
  async requireModuleView(auth: AuthContext, module: string): Promise<void> {
    if (!(await this.hasGrant(auth, module, 'view'))) {
      throw new ProblemException(403, 'module_forbidden', { detail: `You cannot use ${module}.` });
    }
  }

  /** N-050 (migration 0893): may the caller open the security settings pages? System Admin, a settings editor, or a holder of an allowed role. */
  async mayViewSecuritySettings(): Promise<boolean> {
    const rows = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT app_may_view_security_settings() AS ok`;
    return rows[0]?.ok === true;
  }

  /** 403 module_forbidden when the security settings pages are hidden from this caller (same rule as the UI). */
  async requireSecuritySettingsView(): Promise<void> {
    if (!(await this.mayViewSecuritySettings())) {
      throw new ProblemException(403, 'module_forbidden', { detail: 'You cannot use the security settings.' });
    }
  }

  /** 403 module_forbidden unless the caller may view at least one of the modules (screens that several admin roles share). */
  async requireAnyModuleView(auth: AuthContext, modules: string[]): Promise<void> {
    for (const m of modules) if (await this.hasGrant(auth, m, 'view')) return;
    throw new ProblemException(403, 'module_forbidden', { detail: `You cannot use ${modules.join(' or ')}.` });
  }

  /**
   * Regions in which the caller holds (module, action), tuple by tuple (decision B3: every assignment counts for its own regions and
   * modules only). null = every region (System Admin, all-regions assignment or delegation); [] = none.
   */
  async regions(module: string, action: DbAction): Promise<number[] | null> {
    const rows = await this.db.tx.$queryRaw<{ r: number[] | null }[]>`SELECT wf_actor_regions(${module}, ${action}::"PermissionAction") AS r`;
    return rows[0]?.r ?? null;
  }

  /**
   * Projects in which the caller holds (module, action), tuple by tuple (migration 12312): every assignment
   * counts for its own modules, profile grants and projects only, so edit on project A never leaks to B.
   * null = every project (System Admin only); [] = none (fail closed). An all-projects assignment
   * resolves to exactly its explicit portfolio's projects, never to null.
   * List, totals, export, search, notifications and direct links all filter by this one value, so an
   * excluded project is absent from counts and files too, not merely hidden on screen. Callers:
   * RegistersService (list/counts/detail/export through listRecords), SearchService,
   * NotificationsService.visible -- the central surfaces share this door, none re-derives it.
   */
  async projects(module: string, action: DbAction): Promise<string[] | null> {
    // Also stamp the transaction-local session value app.project_ids (12312) from the same
    // tuple-bound resolver: '*' = System Admin only, 'uuid,uuid' = the named projects,
    // '' = none (fail closed); never a value from the client. The stamp is bound to the
    // LAST (module, action) asked in this transaction, so any RLS policy or definer door
    // that reads current_setting('app.project_ids', true) must call projects() for its own
    // (module, action) immediately before its query and never inherit an earlier pair's set.
    const rows = await this.db.tx.$queryRaw<{ p: string[] | null }[]>`
      WITH stamp AS (
        SELECT set_config('app.project_ids', app_resolve_project_ids(app_actor(), ${module}, ${action}::"PermissionAction"), true) AS v
      )
      SELECT app_actor_project_filter(${module}, ${action}::"PermissionAction")::text[] AS p FROM stamp`;
    return rows[0]?.p ?? [];
  }

  /** Like projects(), but a module the caller cannot use at all answers 403 module_forbidden. */
  async requireProjects(module: string, action: DbAction = 'view'): Promise<string[] | null> {
    const p = await this.projects(module, action);
    if (p !== null && p.length === 0) throw new ProblemException(403, 'module_forbidden', { detail: `You cannot use ${module}.` });
    return p;
  }

  /** Direct-link door: is this project inside the caller's (module, action) project scope? */
  async projectVisible(projectId: string, module: string, action: DbAction = 'view'): Promise<boolean> {
    const rows = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT app_assignment_project_visible(${projectId}::uuid, ${module}, ${action}::"PermissionAction") AS ok`;
    return rows[0]?.ok === true;
  }

  /** An excluded project's record answers 404 (never a 403 that reveals it exists). */
  async requireProjectVisible(projectId: string, module: string, action: DbAction = 'view'): Promise<void> {
    if (!(await this.projectVisible(projectId, module, action))) {
      throw new ProblemException(404, 'not_found', { detail: 'No such record.' });
    }
  }

  /** Like regions(), but a module the caller cannot use at all answers 403 module_forbidden. */
  async requireRegions(module: string, action: DbAction = 'view'): Promise<number[] | null> {
    const r = await this.regions(module, action);
    if (r !== null && r.length === 0) throw new ProblemException(403, 'module_forbidden', { detail: `You cannot use ${module}.` });
    return r;
  }

  /**
   * 0163: the Dashboard tabs of the caller (pmo, cw, te) from the roles held now. A call is allowed when the caller holds `pmo` (the whole project, which
   * contains the other two), or the tab of the view asked: view CW needs cw, view TE needs te, no view or any other view needs pmo. The tab is not a grant:
   * dashboard.view and its regions are checked as before.
   */
  async dashboardTabs(): Promise<string[]> {
    const rows = await this.db.tx.$queryRaw<{ t: string[] | null }[]>`SELECT app_dashboard_tabs(app_actor()) AS t`;
    return rows[0]?.t ?? ['cw', 'pmo', 'te'];
  }

  async requireDashboardTab(view?: string | null): Promise<void> {
    const tabs = await this.dashboardTabs();
    const need = view === 'CW' ? 'cw' : view === 'TE' ? 'te' : 'pmo';
    if (tabs.includes('pmo') || tabs.includes(need)) return;
    throw new ProblemException(403, 'action_forbidden', { detail: 'Your role does not include this part of the dashboard.' });
  }

  /**
   * The ONE project scope of a site read (Site Hub slice 2b). Authorized projects are exactly
   * pmo_member_project_ids(caller) - the existing explicit PMO membership (portfolio membership; a System Admin
   * gets every project from that same function), the same source as GET /pmo/member-projects. No new grant name
   * is invented (there is no pmo.view module): the PMO perspective is that membership, read with the existing
   * PMO-screen gate (dashboard view, as every PMO service requires) and the existing pmo dashboard tab
   * (app_dashboard_tabs: pmo = the whole project). That grant never widens the project set beyond membership.
   * - A requested project must be authorized, else 404 (never 403: the answer must not confirm the project
   *   exists), and unassigned sites (project_id IS NULL) never appear in that project perspective.
   * - No requested project is the authorized general (PMO) perspective: every authorized project, plus the
   *   unassigned sites for a caller who already passed the register/region gate of the screen (sites view in
   *   the site's region; each register value still masked by its own register/region permission). Omitting
   *   the parameter never means every project: a caller with no membership gets no assigned site at all.
   * Project row security (multi-project isolation) is off by default, so this scope - not RLS - is the fence.
   */
  async projectScope(auth: AuthContext, requestedProjectId?: string): Promise<ProjectScope> {
    const rows = await this.db.tx.$queryRaw<{ ids: string[] }[]>`
      SELECT pmo_member_project_ids(${auth.user.id}::uuid) AS ids`;
    const authorized = rows[0]?.ids ?? [];
    const pmoPerspective = (await this.isSystemAdmin())
      || ((await this.hasGrant(auth, 'dashboard', 'view')) && (await this.dashboardTabs()).includes('pmo'));
    if (requestedProjectId !== undefined) {
      if (!authorized.includes(requestedProjectId)) {
        throw new ProblemException(404, 'not_found', { detail: 'Project not found.' });
      }
      return { mode: 'project', projectIds: [requestedProjectId], includeUnassigned: false, pmoPerspective };
    }
    return { mode: 'general', projectIds: authorized, includeUnassigned: true, pmoPerspective };
  }

  /** The caller is an active member of the System Admins group (not merely a delegate). */
  async isSystemAdmin(): Promise<boolean> {
    const rows = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT app_actor_is_system_admin() AS ok`;
    return rows[0]?.ok === true;
  }

  /**
   * May send announcements: a System Admin, or a delegate of announcements.create covering all regions (the same test
   * as ann_send). Drives the "announcements" navigation entry.
   */
  async canSendAnnouncements(): Promise<boolean> {
    const rows = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT app_actor_is_admin('announcements', 'create'::"PermissionAction")
      AND (app_actor_is_system_admin() OR app_actor_region_filter('announcements', 'create'::"PermissionAction") IS NULL) AS ok`;
    return rows[0]?.ok === true;
  }
}
