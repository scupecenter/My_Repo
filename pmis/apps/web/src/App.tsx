import { AiDesign48Connect } from '@/pages/AiDesign48Connect';
import { AiDesign48Foundation } from '@/pages/AiDesign48Foundation';
import { AiDesign48Ask29 } from '@/pages/AiDesign48Ask29';
import { DESIGN48_FOUNDATION_ROUTE } from '@/api/aiDesign48Foundation';
import { AiDesign48Domain } from '@/pages/AiDesign48Domain';
import { Pmo14Page } from '@/pages/Pmo14Page';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { setPasswordChangeHandler } from '@/api/client';
import { useMe, useSession } from '@/api/hooks';
import type { Session } from '@/api/types';
import { AnnouncementPopup } from '@/components/AnnouncementPopup';
import { Shell } from '@/components/Shell';
import { safeNext } from '@/lib/nextPath';
import { Home } from '@/components/Home';
import { Portal, guestAssignment } from '@/pages/Portal';
import { PeopleAdminLayout } from '@/components/PeopleAdmin';
import { StaffRegistry } from '@/pages/StaffRegistry';
import { Approvals } from '@/pages/Approvals';
import { Field } from '@/pages/Field';
import { Attendance } from '@/pages/Attendance';
import { Inbox } from '@/pages/Inbox';
import { LinkProposals } from '@/pages/LinkProposals';
import { StatusUpdates } from '@/pages/StatusUpdates';
import { Workload } from '@/pages/Workload';
import { PmoWbsPage } from '@/pages/PmoWbs';
import { PmoWbsComplete } from '@/pages/PmoWbsComplete';
import { Capacity } from '@/pages/Capacity';
import { PmoAllocation } from '@/pages/PmoAllocation';
import { PmoDemands } from '@/pages/PmoDemands';
import { Portfolios } from '@/pages/Portfolios';
import { PortfolioDetail } from '@/pages/PortfolioDetail';
import { Dashboard } from '@/pages/Dashboard';
import { PmoRiskPage } from '@/pages/PmoRisk';
import { Ask } from '@/pages/Ask';
import { AiGovernance52 } from '@/pages/AiGovernance52';
import { AiSearch14 } from '@/pages/AiSearch14';
import { AiPlcDraftAsk } from '@/pages/AiPlcDraftAsk';
import { Pmo } from '@/pages/Pmo';
import { EnginesHubPage } from '@/pages/EnginesHubPage';
import { PmoInitiation } from '@/pages/PmoInitiation';
import { PmoDashboard } from '@/pages/PmoDashboard';
import { PmoProjectSites } from '@/pages/PmoProjectSites';
import { PmoRegionSites } from '@/pages/PmoRegionSites';
import { Portfolio } from '@/pages/Portfolio';
import { ProjectPicker } from '@/pages/ProjectPicker';
import { PmoBenefits } from '@/pages/PmoBenefits';
import { PmoBenefitsComplete } from '@/pages/PmoBenefitsComplete';
import { PmoGates } from '@/pages/PmoGates';
import { PlcSurfaces15 } from '@/pages/PlcSurfaces15';
import { PmoPlcAutomation } from '@/pages/PmoPlcAutomation';
import { PlcCreation22 } from '@/pages/PlcCreation22';
import { PlcFoundation28 } from '@/pages/PlcFoundation28';
import { SharedDashboard } from '@/pages/SharedDashboard';
import { ManualItems } from '@/pages/ManualItems';
import { ChangePassword } from '@/pages/ChangePassword';
import { InviteAccept } from '@/pages/InviteAccept';
import { ConnectExternalAccept } from '@/pages/ConnectExternalAccept';
import { PublicIntake } from '@/pages/PublicIntake';
import { EmployeeId } from '@/pages/EmployeeId';
import { Login, USE_MOCKS } from '@/pages/Login';
import { ForgotPassword } from '@/pages/ForgotPassword';
import { ResetPassword } from '@/pages/ResetPassword';
import { MockM365, MockStepUp, StepUpDone } from '@/pages/MockM365';
import { MatrixPage } from '@/pages/Matrix';
import { MyWork } from '@/pages/MyWork';
import { DailyPlan } from '@/pages/DailyPlan';
import { Mail } from '@/pages/mail/MailPage';
import { Timesheet } from '@/pages/Timesheet';
import { RegisterPage, RegisterRecordPage } from '@/pages/Register';
import { Companies } from '@/pages/Companies';
import { CompanyPage } from '@/pages/CompanyPage';
import { RegisterBatch } from '@/pages/RegisterBatch';
import { DataHubPage } from '@/pages/DataHub';
import { ReportCenter } from '@/pages/ReportCenter';
import { AiDesign48Report22 } from '@/pages/AiDesign48Report22';
import { ReportBuilderPage } from '@/pages/ReportBuilder';
import { FinanceHubPage } from '@/pages/FinanceHub';
import { ContractLifecycle } from '@/pages/ContractLifecycle';
import { KnowledgeBase } from '@/pages/KnowledgeBase';
import { CustomRegistersHub } from './pages/CustomRegistersHub';
import { TemplatesPage } from '@/pages/Templates';
import { DataHubMapping } from '@/pages/DataHubMapping';
import { LibraryForms } from '@/pages/library/Forms';
import { LibraryTemplates } from '@/pages/library/Templates';
import { ArchiveList, LibraryArchive } from '@/pages/library/Archive';
import { LibraryMedia } from '@/pages/library/Media';
import { LibraryKnowledge } from '@/pages/library/Knowledge';
import { ReconciliationPage } from '@/pages/Reconciliation';
import { AsBuiltItems } from '@/pages/AsBuiltItems';
import { MenuGroup } from './pages/MenuGroup';
import { Warehouse } from '@/pages/Warehouse';
import { Site } from '@/pages/Site';
import { Sites } from '@/pages/Sites';
import { NewSite } from '@/pages/NewSite';
import { Absence } from '@/pages/Absence';
import { AnnouncementResults } from '@/pages/AnnouncementResults';
import { Announcements } from '@/pages/Announcements';
import { Connect } from '@/pages/Connect';
import { Delegation } from '@/pages/Delegation';
import { Groups } from '@/pages/Groups';
import { MyLabels } from '@/pages/MyLabels';
import { Assignments } from '@/pages/Assignments';
import { Profiles } from '@/pages/Profiles';
import { Roles } from '@/pages/Roles';
import { UserDetailPage } from '@/pages/UserDetail';
import { Users } from '@/pages/Users';
import { Pending } from '@/pages/Pending';
import { Profile } from '@/pages/Profile';
import { WhatsNew } from '@/pages/WhatsNew';
import { Guide } from '@/pages/Guide';
import { AiPage } from '@/pages/ai/AiPage';
import { AiDesign48ReportQal } from '@/pages/AiDesign48ReportQal';
import { AiQal22 } from '@/pages/AiQal22';
import { Wiki } from '@/pages/Wiki';
import { SecurityLog } from '@/pages/SecurityLog';
import { ActivityReport } from '@/pages/logs/ActivityReport';
import { AuditLog } from '@/pages/logs/AuditLog';
import { FieldChanges } from '@/pages/logs/FieldChanges';
import { Deployments, JobRuns } from '@/pages/logs/JobRuns';
import { OnlineSessions } from '@/pages/logs/OnlineSessions';
import { SecurityAlerts } from '@/pages/logs/SecurityAlerts';
import { MailDelivery } from '@/pages/logs/MailDelivery';
import { IntegrityRuns } from '@/pages/logs/IntegrityRuns';
import { SystemLog } from '@/pages/logs/SystemLog';
import { SettingsRoutes } from '@/pages/settings/Settings';
import { AiPlcExternal } from '@/pages/AiPlcExternal';
import { FaviconSync } from '@/components/PublicLogo';
import { ConnectManifestSync } from '@/components/ConnectManifestSync';
import { SystemFooterPage } from '@/pages/SystemFooterPage';

/** `/settings/...` is not a route of its own: Settings live under /admin/settings (review item 11), so the short address opens the same page instead of the placeholder. */
export function SettingsAlias() {
  const { pathname, search, hash } = useLocation();
  const rest = pathname.replace(/^\/settings\/?/, '');
  return <Navigate to={{ pathname: rest ? `/admin/settings/${rest}` : '/admin/settings/all', search, hash }} replace />;
}

/** The template mapping screen now lives in Settings > Data > Mapping (one home for settings); the old address keeps working. */
/** An old Templates-area route sent to its tab of the Data hub (the query string is kept). */
export function LegacyDataHubRedirect({ to }: { to: string }) {
  const { search } = useLocation();
  return <Navigate to={{ pathname: to, search }} replace />;
}

export function MappingRedirect() {
  const { search } = useLocation();
  return <Navigate to={{ pathname: '/data-hub/mapping', search }} replace />;
}

function Soon() {
  const { t } = useTranslation();
  return <p className="text-mute" data-testid="page-soon">{t('common.soon')}</p>;
}

/** /login, with the page asked for as ?next= when it is an internal path other than the landing page. */
function shareLoginTarget(loc: { pathname: string; search: string; hash: string }): string {
  const want = safeNext(`${loc.pathname}${loc.search}${loc.hash}`);
  return want && want !== '/' ? `/login?next=${encodeURIComponent(want)}` : '/login';
}

function Gate() {
  const s = useSession();
  if (s.isLoading) return null;
  const session = s.data;
  // an authenticated share link: after sign-in the person lands on the same page (their own role and permissions still apply)
  if (!session?.authenticated) return <Navigate to={shareLoginTarget(window.location)} replace />;
  // The announcement pop-up (ADR 0013) shows for every signed-in person, also on the screens below that stand alone.
  return <><AnnouncementPopup />{gated(session)}</>;
}

function gated(session: Session) {
  // A temporary password is waiting: this screen is the only one reachable, whatever the URL.
  if (session.must_change_password) return <ChangePassword forced />;
  if (session.needs_employee_id) return <EmployeeId />;
  if (session.status === 'pending_assignment') return <Pending session={session} />;
  return <GuestOrStaff />;
}

/**
 * One definition for the two routes both trees carry. The guest and staff
 * trees are mutually exclusive (GuestOrStaff renders exactly one), so the
 * path is owned once here and reused, never declared twice.
 */
const changePasswordRoute = <Route path="change-password" element={<ChangePassword />} />;
const wildcardRoute = (element: ReactNode) => <Route path="*" element={element} />;

/** A guest account sees only the calm read-only portal (spec `docs/spec/client-readonly-portal.md`); the staff shell never renders for it. */
function GuestOrStaff() {
  const me = useMe(true);
  if (me.isLoading || !me.data) return null;
  if (guestAssignment(me.data)) {
    return (
      <Routes>
        <Route path="portal" element={<Portal me={me.data} />} />
        {changePasswordRoute}
        {wildcardRoute(<Navigate to="/portal" replace />)}
      </Routes>
    );
  }
  return staffRoutes();
}

function staffRoutes() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Home />} />
        <Route path="ai/design48/ask29" element={<AiDesign48Ask29 />} />
        {changePasswordRoute}
        <Route path="profile" element={<Profile />} />
        <Route path="whats-new" element={<WhatsNew />} />
          <Route path="ai" element={<AiPage />} />
        <Route path="ai/plc-external" element={<AiPlcExternal />} />
        <Route path="guide" element={<Guide />} />
            <Route path="ai/design48/connect" element={<AiDesign48Connect />} />
            <Route path={DESIGN48_FOUNDATION_ROUTE.slice(1)} element={<AiDesign48Foundation />} />
            <Route path="ai/design48/domain" element={<AiDesign48Domain />} />
            <Route path="ai/design48/pmo14" element={<Pmo14Page />} />
        <Route path="wiki" element={<Wiki />} />
        <Route path="wiki/:id" element={<Wiki />} />
        <Route path="my-work" element={<MyWork />} />
        <Route path="my-work/daily-plan" element={<DailyPlan />} />
        <Route path="mail" element={<Mail />} />
        <Route path="my-work/timesheet" element={<Timesheet />} />
        <Route path="approvals" element={<Approvals />} />
        <Route path="inbox" element={<Inbox />} />
        <Route path="link-proposals" element={<LinkProposals />} />
        <Route path="field" element={<Field />} />
        <Route path="attendance" element={<Attendance />} />
        <Route path="workload" element={<Workload />} />
        <Route path="pmo-wbs" element={<PmoWbsPage />} />
        <Route path="pmo-wbs/complete" element={<PmoWbsComplete />} />
        <Route path="capacity" element={<Capacity />} />
        <Route path="pmo/allocation" element={<PmoAllocation />} />
        <Route path="pmo-demands" element={<PmoDemands />} />
        <Route path="portfolios" element={<Portfolios />} />
        <Route path="portfolios/:id" element={<PortfolioDetail />} />
        <Route path="companies" element={<Companies />} />
        <Route path="companies/:id" element={<CompanyPage />} />
        <Route path="reports/contractors" element={<Navigate to="/companies?tab=ranking" replace />} />
        <Route path="status-updates" element={<StatusUpdates />} />
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="pmo/risks" element={<PmoRiskPage />} />
        <Route path="ask" element={<Ask />} />
        <Route path="ai/governance" element={<AiGovernance52 />} />
        <Route path="ai/search-knowledge" element={<AiSearch14 />} />
        <Route path="ai/plc-draft-ask" element={<AiPlcDraftAsk />} />
        <Route path="ai/design48/report-qal" element={<AiDesign48ReportQal />} />
        <Route path="ai/qal" element={<AiQal22 />} />
        <Route path="ask/shared/:token" element={<Ask />} />
        <Route path="pmo" element={<Pmo />} />
        <Route path="settings/engines-hub" element={<EnginesHubPage />} />
        <Route path="pmo/initiation" element={<PmoInitiation />} />
        <Route path="pmo/foundation" element={<PmoDashboard />} />
        <Route path="pmo/projects/:projectId" element={<PmoProjectSites />} />
        <Route path="pmo/regions/:regionId" element={<PmoRegionSites />} />
        <Route path="portfolio" element={<Portfolio />} />
        <Route path="projects" element={<ProjectPicker />} />
        <Route path="pmo/benefits" element={<PmoBenefits />} />
        <Route path="pmo/benefits/complete" element={<PmoBenefitsComplete />} />
        <Route path="pmo/gates" element={<PmoGates />} />
        <Route path="pmo/plc-surfaces" element={<PlcSurfaces15 />} />
        <Route path="pmo/plc-automation" element={<PmoPlcAutomation />} />
        <Route path="pmo/plc-creation" element={<PlcCreation22 />} />
        <Route path="pmo/plc-foundation" element={<PlcFoundation28 />} />
        <Route path="dashboard/shared/:token" element={<SharedDashboard />} />
        <Route path="dashboard/manual-items" element={<ManualItems />} />
        <Route path="sites" element={<Sites />} />
        <Route path="sites/new" element={<NewSite />} />
        <Route path="sites/:siteId" element={<Site />} />
        <Route path="menu/:id" element={<MenuGroup />} />
        <Route path="registers/:key" element={<RegisterPage />} />
        {/* V5: a record on its own page (the person chose so in Settings > Screens > Records) */}
        <Route path="registers/:key/records/:id" element={<RegisterRecordPage />} />
        <Route path="warehouse" element={<Warehouse />} />
        <Route path="as-built/items" element={<AsBuiltItems />} />
        <Route path="registers/:key/batches/:batchId" element={<RegisterBatch />} />
        <Route path="data-hub" element={<DataHubPage />} />
        <Route path="reports" element={<ReportBuilderPage />} />
        <Route path="reports/center" element={<ReportCenter />} />
        <Route path="reports/ai-report22" element={<AiDesign48Report22 />} />
        <Route path="finance-hub" element={<FinanceHubPage />} />
        <Route path="contract-lifecycle" element={<ContractLifecycle />} />
        <Route path="knowledge-base" element={<KnowledgeBase />} />
        <Route path="custom-registers" element={<CustomRegistersHub />} />
        <Route path="data-hub/templates" element={<TemplatesPage />} />
        <Route path="data-hub/master-import" element={<ReconciliationPage />} />
        <Route path="data-hub/mapping" element={<DataHubMapping />} />
        {/* decision 4: the old routes of the three screens now live under the Data hub */}
        <Route path="templates" element={<Navigate to="/data-hub/templates" replace />} />
        {/* W5: Library (Forms and Archive) */}
        <Route path="library" element={<Navigate to="/library/forms" replace />} />
        <Route path="library/forms" element={<LibraryForms />} />
        <Route path="library/templates" element={<LibraryTemplates />} />
        <Route path="library/archive" element={<LibraryArchive />} />
        <Route path="library/media" element={<LibraryMedia />} />
        <Route path="library/knowledge" element={<LibraryKnowledge />} />
        <Route path="library/archive/:docCode" element={<ArchiveList />} />
        <Route path="templates/batches/:batchId" element={<RegisterBatch />} />
        <Route path="templates/master-import" element={<LegacyDataHubRedirect to="/data-hub/master-import" />} />
        <Route path="templates/mapping" element={<MappingRedirect />} />
        <Route path="absence" element={<Absence />} />
        <Route path="connect" element={<Navigate to="/connect/chat" replace />} />
        <Route path="connect/chat" element={<Connect />} />
        <Route path="connect/chat/:threadId" element={<Connect />} />
        <Route path="connect/meetings" element={<Connect />} />
        <Route path="connect/meetings/:meetingId" element={<Connect />} />
        {/* M1 (0.15.8056): the old addresses land on Connect > Chat. */}
        <Route path="messages" element={<Navigate to="/connect/chat" replace />} />
        <Route path="messages/:threadId" element={<MessagesRedirect />} />
        <Route path="admin/announcements" element={<Announcements />} />
        <Route path="admin/announcements/:id" element={<AnnouncementResults />} />
        <Route element={<PeopleAdminLayout />}>
          <Route path="admin/users" element={<Users />} />
          <Route path="admin/users/:userId" element={<UserDetailPage />} />
          <Route path="admin/online" element={<Users />} />
          <Route path="admin/assignments" element={<Assignments />} />
          <Route path="admin/staff-registry" element={<StaffRegistry />} />
          <Route path="admin/roles" element={<Roles />} />
          <Route path="admin/profiles" element={<Profiles />} />
          <Route path="admin/groups" element={<Groups />} />
          <Route path="admin/delegation" element={<Delegation />} />
          <Route path="admin/matrix" element={<MatrixPage />} />
        </Route>
        <Route path="my-labels" element={<MyLabels />} />
        <Route path="admin/settings/*" element={<SettingsRoutes />} />
        <Route path="admin/security-log" element={<SecurityLog />} />
        <Route path="audit" element={<AuditLog />} />
        <Route path="admin/logs/field-changes" element={<FieldChanges />} />
        <Route path="admin/logs/online" element={<OnlineSessions />} />
        <Route path="admin/logs/alerts" element={<SecurityAlerts />} />
        <Route path="admin/logs/job-runs" element={<JobRuns />} />
        <Route path="admin/logs/deployments" element={<Deployments />} />
        <Route path="admin/logs/activity-report" element={<ActivityReport />} />
        <Route path="admin/logs/mail" element={<MailDelivery />} />
        <Route path="admin/logs/system" element={<SystemLog />} />
        <Route path="admin/logs/integrity" element={<IntegrityRuns />} />
        <Route path="settings/*" element={<SettingsAlias />} />
        {wildcardRoute(<Soon />)}
      </Route>
    </Routes>
  );
}

/** The old /messages/:threadId address keeps its thread when it lands on Connect > Chat. */
function MessagesRedirect() {
  const { threadId } = useParams();
  return <Navigate to={threadId ? `/connect/chat/${threadId}` : '/connect/chat'} replace />;
}

export function App() {
  const qc = useQueryClient();
  // Any API call that answers 403 password_change_required sends the user to the change-password screen.
  useEffect(() => {
    setPasswordChangeHandler(() => qc.setQueryData<Session>(['session'], (s) => (s && !s.must_change_password ? { ...s, must_change_password: true } : s)));
    return () => setPasswordChangeHandler(null);
  }, [qc]);
  return (
    <>
    <FaviconSync />
    <ConnectManifestSync />
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/legal/:key" element={<SystemFooterPage />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/invite/:token" element={<InviteAccept />} />
      <Route path="/connect/accept/:token" element={<ConnectExternalAccept />} />
      <Route path="/intake/:token" element={<PublicIntake />} />
      <Route path="/step-up-done" element={<StepUpDone />} />
      {USE_MOCKS && <Route path="/mock-m365" element={<MockM365 />} />}
      {USE_MOCKS && <Route path="/mock-m365/step-up" element={<MockStepUp />} />}
      <Route path="/*" element={<Gate />} />
    </Routes>
    </>
  );
}
