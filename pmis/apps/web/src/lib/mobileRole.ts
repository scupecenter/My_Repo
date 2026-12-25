import {
  MOBILE_ROLE_ALLOWED_TABS,
  MOBILE_TAB_ROUTES,
  resolveMobileRoleInterfaces,
  type ConnectMobileSettings,
  type MobileRoleInterfaceSettings,
  type MobileRoleKey,
  type MobileTabKey,
} from '@/api/connectMobile';

/**
 * Role-aware mobile companion (Master decision 557, items 104-117): which of
 * the four interfaces - field, contractor, reviewer, executive - a person
 * gets, decided automatically from their role assignments and effective
 * permissions plus the Connect Mobile settings. There is no manual picker:
 * a person only ever sees the interface their own role and permissions
 * already allow, and only while an admin has enabled that interface.
 * Isolation is structural: a guest (contractor) account can only ever
 * resolve to the contractor interface, and every tab is re-checked against
 * the person's permitted menu and the employee/connect switches, so a
 * stored tab order can never widen anyone's surface.
 */

/** The slice of `Me` the decision reads; structural so tests need no schema. */
export interface MobileRolePerson {
  is_system_admin?: boolean;
  assignments?: ReadonlyArray<{
    role: { code: string };
    permission_level?: string;
    is_active_now?: boolean;
  }>;
  effective?: {
    nav?: readonly string[];
    grants?: ReadonlyArray<{ module_key: string; action: string }>;
  };
}

/** The slice of the settings contract the shell enforces (the narrow interface read). */
export type MobileInterfaceSettings = Pick<
  ConnectMobileSettings,
  'enabled' | 'killSwitch' | 'interfaces' | 'employee' | 'connect'
>;

export interface ResolvedMobileInterface {
  role: MobileRoleKey;
  config: MobileRoleInterfaceSettings;
  /** Tabs actually offered: configured order, filtered by role, permission and switches. */
  tabs: MobileTabKey[];
  /** Landing route: the configured start route when its tab survives, else the first tab. */
  startRoute: string;
}

const activeAssignments = (person: MobileRolePerson) =>
  (person.assignments ?? []).filter((a) => a.is_active_now !== false);

const isGuestPerson = (person: MobileRolePerson | undefined): boolean =>
  !!person && activeAssignments(person).some((a) => a.role.code === 'GUEST');

const roleCodes = (person: MobileRolePerson): string[] =>
  activeAssignments(person).map((a) => a.role.code.toUpperCase());

const levels = (person: MobileRolePerson): Set<string> =>
  new Set(activeAssignments(person).map((a) => (a.permission_level ?? '').toLowerCase()).filter(Boolean));

const navOf = (person: MobileRolePerson): Set<string> => new Set(person.effective?.nav ?? []);

const canViewDashboard = (person: MobileRolePerson): boolean =>
  !!person.is_system_admin ||
  (person.effective?.grants ?? []).some(
    (g) => g.action === 'view' && (g.module_key === 'dashboard' || g.module_key === '*'),
  );

/**
 * Candidate interfaces for a person, most specific first. The resolver picks
 * the first candidate an admin has enabled, so enabling only the field
 * interface never forces an executive into it, and a guest never falls
 * through to a staff interface.
 */
/**
 * The exact Master decision 557 role codes and their one interface. These
 * are matched before any heuristic below, so SITE_ENG, CW_TL, PM and the
 * rest route by their agreed code even when their nav/grants alone would
 * not reveal the interface. Order is most restrictive first: a person who
 * also holds a narrower interface never resolves to a wider one first.
 */
const EXACT_ROLE_INTERFACE: ReadonlyArray<readonly [string, MobileRoleKey]> = [
  ['CONTRACTOR_TEAM_LEADER', 'contractor'],
  ['SITE_ENG', 'field'],
  ['SITE_ENG_CW', 'field'],
  ['SITE_ENG_TE', 'field'],
  ['FIELD_TEAM_LEADER', 'field'],
  ['CW_TL', 'reviewer'],
  ['TE_TL', 'reviewer'],
  ['QC_GENERAL', 'reviewer'],
  ['QA_ASSURANCE', 'reviewer'],
  ['PM', 'executive'],
  ['PMO_MANAGER', 'executive'],
  ['SPONSOR', 'executive'],
  ['STEERING', 'executive'],
  ['STEERING_MEMBER', 'executive'],
  ['STEERING_CHAIR', 'executive'],
];

export function mobileRoleCandidates(person: MobileRolePerson | undefined): MobileRoleKey[] {
  if (!person) return [];
  if (isGuestPerson(person)) return ['contractor'];
  const codes = roleCodes(person);
  const exact: MobileRoleKey[] = [];
  for (const [code, role] of EXACT_ROLE_INTERFACE) {
    if (codes.includes(code) && !exact.includes(role)) exact.push(role);
  }
  if (exact.length) {
    // An agreed code decides the interface, and heuristics never widen it:
    // a contractor identity stays isolated, and no narrower exact role is
    // ever offered a wider interface. The one fall-through is downwards:
    // an executive who also holds review/approve authority over approvals
    // may use the narrower reviewer interface while the executive one is
    // disabled, instead of being forced into an unrelated interface. The
    // fall-through applies only when executive is the sole exact role: a
    // narrower exact role (field, reviewer, contractor) already decides,
    // and reviewer must never widen it.
    if (exact.length === 1 && exact[0] === 'executive') {
      const lv = levels(person);
      const decides = lv.has('review') || lv.has('approve') ||
        (person.effective?.grants ?? []).some(
          (g) => g.action === 'review' || g.action === 'approve');
      if (decides && navOf(person).has('approvals') && !exact.includes('reviewer')) {
        exact.push('reviewer');
      }
    }
    return exact;
  }
  const has = (...needles: string[]) => codes.some((c) => needles.some((n) => c.includes(n)));
  // A contractor/vendor role is isolated to the read-only portal interface,
  // exactly like a guest, even when the account is not a guest account.
  if (has('CONTRACTOR', 'VENDOR', 'SUBCONTRACTOR')) return ['contractor'];
  const nav = navOf(person);
  const lv = levels(person);
  const grants = person.effective?.grants ?? [];
  const decides = lv.has('review') || lv.has('approve') ||
    grants.some((g) => g.action === 'review' || g.action === 'approve');
  const out: MobileRoleKey[] = [];
  const push = (r: MobileRoleKey) => { if (!out.includes(r)) out.push(r); };
  if (
    has('EXECUTIVE', 'STEERING', 'DIRECTOR', 'CEO', 'COO', 'PMO_HEAD', 'HEAD_OF_PMO') ||
    person.is_system_admin ||
    (canViewDashboard(person) && nav.has('approvals') && (lv.has('approve') || decides))
  ) push('executive');
  if (has('REVIEWER', 'APPROVER', 'QC', 'QA_', 'QUALITY') || (nav.has('approvals') && decides)) push('reviewer');
  if (
    has('FIELD', 'TECHNICIAN', 'RIGGER', 'INSTALLER', 'SITE_TEAM') ||
    nav.has('my_work') || nav.has('sites') || nav.has('field')
  ) push('field');
  if (nav.has('approvals')) push('reviewer');
  if (nav.has('dashboard') || canViewDashboard(person)) push('executive');
  return out;
}

/** Whether one tab may be offered to this person under these settings. */
function mobileTabPermitted(
  tab: MobileTabKey,
  person: MobileRolePerson,
  settings: MobileInterfaceSettings,
): boolean {
  const nav = navOf(person);
  const admin = !!person.is_system_admin;
  const emp = settings.employee;
  const con = settings.connect;
  if (isGuestPerson(person)) return tab === 'portal';
  switch (tab) {
    case 'portal':
      return mobileRoleCandidates(person).includes('contractor');
    case 'field':
      return (admin || nav.has('my_work') || nav.has('field')) && emp.fieldFormsEnabled !== false;
    case 'my_work':
      return (admin || nav.has('my_work')) && emp.tasksEnabled !== false;
    case 'sites':
      return (admin || nav.has('sites')) && emp.sitesEnabled !== false;
    case 'inbox':
      return (admin || nav.has('inbox')) && emp.notificationsInboxEnabled !== false;
    case 'approvals':
      return (admin || nav.has('approvals')) && emp.approvalsEnabled !== false;
    case 'dashboard':
      return (admin || nav.has('dashboard')) && emp.dashboardEnabled !== false;
    case 'steering_committee':
      return canViewDashboard(person) && emp.dashboardEnabled !== false;
    case 'connect':
      return (admin || nav.has('messages') || nav.has('mail')) && con.chatEnabled !== false;
    case 'attendance':
      return admin || nav.has('my_work');
  }
}

/** The server-resolved interface ids (GET /connect-mobile/interface) and their settings keys. */
const SERVER_INTERFACE_ROLE: Readonly<Record<string, MobileRoleKey>> = {
  field_internal: 'field',
  contractor_external: 'contractor',
  leaders_reviewers: 'reviewer',
  executive: 'executive',
};

/**
 * Resolve the active interface, or null for the legacy shell. `surface` is
 * the caller's mobile surface decision (native app, or the phone tab bar on
 * the web); the desktop shell never resolves an interface.
 *
 * `serverInterface` is the server's decision from the caller's active
 * role assignments: when present (including null for no interface) it is
 * the only candidate, so the shell can never widen an employee into a
 * higher role's interface than the server granted. The person slice is
 * still read to filter that interface's tabs by permission. Only a
 * caller with no server answer at all falls back to local candidates.
 */
export function resolveMobileInterface(input: {
  person: MobileRolePerson | undefined;
  settings: MobileInterfaceSettings | undefined;
  surface: boolean;
  serverInterface?: string | null;
}): ResolvedMobileInterface | null {
  const { person, settings, surface, serverInterface } = input;
  if (!surface || !person || !settings) return null;
  if (!settings.enabled || settings.killSwitch) return null;
  const interfaces = resolveMobileRoleInterfaces(settings.interfaces);
  const serverRole = serverInterface
    ? SERVER_INTERFACE_ROLE[serverInterface]
    : undefined;
  const candidates: MobileRoleKey[] =
    serverInterface === undefined
      ? mobileRoleCandidates(person)
      : serverRole
        ? [serverRole]
        : [];
  for (const role of candidates) {
    const config = interfaces[role];
    if (!config.enabled) continue;
    const tabs = config.tabOrder.filter(
      (t) => MOBILE_ROLE_ALLOWED_TABS[role].includes(t) && mobileTabPermitted(t, person, settings),
    );
    if (!tabs.length) continue;
    const startTab = tabs.find((t) => MOBILE_TAB_ROUTES[t] === config.startRoute);
    return { role, config, tabs, startRoute: startTab ? config.startRoute : MOBILE_TAB_ROUTES[tabs[0]!] };
  }
  return null;
}

/**
 * Heavy desktop surfaces that never open inside the native app: the settings
 * engine, roles/people administration, WBS, Gantt, P6/Primavera, BOQ and
 * tenders. The same screens stay fully available on the web.
 */
const HEAVY_NATIVE_PATTERNS: readonly RegExp[] = [
  /^\/admin\/settings(\/|$)/,
  /^\/settings(\/|$)/,
  /^\/admin\/(roles|users|groups|matrix|delegation|profiles|assignments|staff-registry)(\/|$)/,
  /(^|\/)(pmo-)?wbs(\/|$)/,
  /(^|\/)gantt(\/|$)/,
  /(^|\/)(p6|primavera)(\/|$)/,
  /^\/registers\/(contract_boq|tenders)(\/|$)/,
  /(^|\/)(boq|tenders)(\/|$)/,
];

export const isHeavyNativeRoute = (pathname: string): boolean =>
  HEAVY_NATIVE_PATTERNS.some((re) => re.test(pathname));

/** Employee/connect switch governing one menu key on mobile; unlisted keys are not gated here. */
export function mobileNavGateOpen(key: string, settings: MobileInterfaceSettings): boolean {
  const emp = settings.employee;
  const con = settings.connect;
  switch (key) {
    case 'my_work': return emp.tasksEnabled !== false;
    case 'daily_plan': return emp.dailyPlanEnabled !== false;
    case 'timesheet': return emp.myDayEnabled !== false;
    case 'approvals': return emp.approvalsEnabled !== false;
    case 'inbox': return emp.notificationsInboxEnabled !== false;
    case 'sites': return emp.sitesEnabled !== false;
    case 'field': return emp.fieldFormsEnabled !== false;
    case 'dashboard':
    case 'steering_committee':
    case 'pmo_dashboards':
    case 'pmo': return emp.dashboardEnabled !== false;
    case 'messages': return con.chatEnabled !== false;
    case 'mail': return con.emailInEnabled !== false || con.emailOutEnabled !== false;
    case 'announcements': return emp.announcementsEnabled !== false;
    case 'knowledge_base': return emp.knowledgeEnabled !== false;
    case 'absence': return emp.absenceRequestsEnabled !== false;
    default:
      return key.startsWith('registers.') || key === 'contractors' || key === 'quality' || key === 'issues'
        ? emp.registersEnabled !== false
        : true;
  }
}

/**
 * The menu the native shell may show: heavy routes removed, and the
 * employee/connect switches enforced. On the web (or while the module is
 * off) the menu is returned untouched.
 */
export function filterNavForMobile<T extends { key: string; to: string }>(
  items: readonly T[],
  settings: MobileInterfaceSettings | undefined,
  native: boolean,
): T[] {
  if (!native) return [...items];
  return items.filter((n) => {
    if (isHeavyNativeRoute(n.to)) return false;
    if (!settings || !settings.enabled || settings.killSwitch) return true;
    return mobileNavGateOpen(n.key, settings);
  });
}
