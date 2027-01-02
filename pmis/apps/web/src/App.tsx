import { DESIGN48_FOUNDATION_ROUTE } from '@/api/aiDesign48Foundation';
import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { setPasswordChangeHandler } from '@/api/client';
import { currentLocale, ensureLocale } from '@/i18n';
import { loadPerfSettingsOnce } from '@/api/perfSettings';
import { useSpecialistSurfaces } from '@/api/pmoTail';
import { useMe, useSession } from '@/api/hooks';
import type { Me, Session } from '@/api/types';
import { safeNext } from '@/lib/nextPath';
import { guestAssignment } from '@/lib/guestAssignment';
import { canViewModule } from '@/lib/perm';
import { Login, USE_MOCKS } from '@/pages/Login';
import { EntityPage } from '@/pages/EntityPage';
import { ReportSettingsInsightsPage } from '@/pages/reports/ReportSettingsInsights';
import { ReportDrillDownPage } from '@/pages/ReportDrillDown';
import { ReportDesignerPage } from '@/pages/ReportDesigner';
import { PackArchivePage } from '@/pages/reports/PackArchive';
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
import { ReportBuilderPage } from '@/pages/ReportBuilder';
import { FinanceHubPage } from '@/pages/FinanceHub';
import { CustomRegistersHub } from './pages/CustomRegistersHub';
import { TemplatesPage } from '@/pages/Templates';
import { LibraryForms } from '@/pages/library/Forms';
import { LibraryTemplates } from '@/pages/library/Templates';
import { ArchiveList, LibraryArchive } from '@/pages/library/Archive';
import { LibraryMedia } from '@/pages/library/Media';
import { LibraryKnowledge } from '@/pages/library/Knowledge';
import { ReconciliationPage } from '@/pages/Reconciliation';
import { AsBuiltItems } from '@/pages/AsBuiltItems';
import { MenuGroup } from './pages/MenuGroup';
import { Warehouse } from '@/pages/Warehouse';
import { Site } from '@/pages/Site'
import { SitePlans } from './pages/plans/SitePlans';
import { PlanViewer } from './pages/plans/PlanViewer';;
import { Sites } from '@/pages/Sites';
import { NewSite } from '@/pages/NewSite';
import { Absence } from '@/pages/Absence';
import { AnnouncementResults } from '@/pages/AnnouncementResults';
import { Announcements } from '@/pages/Announcements';
import { Messages } from '@/pages/Messages';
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
import { FaviconSync } from '@/components/PublicLogo';
import { ConnectManifestSync } from '@/components/ConnectManifestSync';
import { RouteErrorBoundary, ScreenSkeleton } from '@/components/States';

/* SKILLS-FIX-20261218-18 (LCP): only Login stays in the entry chunk. Every other screen below —
   Home, Portal, the session gates (ChangePassword/EmployeeId/Pending), the signed-out screens
   (ForgotPassword/ResetPassword/InviteAccept/ConnectExternalAccept) and AnnouncementPopup — loads
   as its own chunk when first opened, inside the Suspense boundaries that already wrap every
   Routes block (Gate itself renders inside the App-level boundary), so a /login visitor no longer
   downloads nine screens they never see. Non-critical routes likewise load when opened. */
const StepUpProvider = lazy(() => import('@/components/StepUp').then((m) => ({ default: m.StepUpProvider })));
const ChangePreviewProvider = lazy(() => import('@/components/ChangePreview').then((m) => ({ default: m.ChangePreviewProvider })));
const AnnouncementPopup = lazy(() => import('@/components/AnnouncementPopup').then((m) => ({ default: m.AnnouncementPopup })));
const PmoSettingsDigest = lazy(() => import('@/pages/PmoSettingsDigest').then((m) => ({ default: m.PmoSettingsDigest })));
const Home = lazy(() => import('@/components/Home').then((m) => ({ default: m.Home })));
const Portal = lazy(() => import('@/pages/Portal').then((m) => ({ default: m.Portal })));
const ContractorPortal = lazy(() => import('@/pages/ContractorPortal').then((m) => ({ default: m.ContractorPortal })));
const ChangePassword = lazy(() => import('@/pages/ChangePassword').then((m) => ({ default: m.ChangePassword })));
const InviteAccept = lazy(() => import('@/pages/InviteAccept').then((m) => ({ default: m.InviteAccept })));
const ConnectExternalAccept = lazy(() => import('@/pages/ConnectExternalAccept').then((m) => ({ default: m.ConnectExternalAccept })));
const EmployeeId = lazy(() => import('@/pages/EmployeeId').then((m) => ({ default: m.EmployeeId })));
const ForgotPassword = lazy(() => import('@/pages/ForgotPassword').then((m) => ({ default: m.ForgotPassword })));
const ResetPassword = lazy(() => import('@/pages/ResetPassword').then((m) => ({ default: m.ResetPassword })));
const Pending = lazy(() => import('@/pages/Pending').then((m) => ({ default: m.Pending })));
// The signed-in shell (and its palette/panels/sidebar) loads only after sign-in, never on /login.
const Shell = lazy(() => import('@/components/Shell').then((m) => ({ default: m.Shell })));
const FieldCompanionInterface = lazy(() => import('@/components/mobile/MobileRoleInterfaces').then((m) => ({ default: m.FieldCompanionInterface })));
const ContractorCompanionInterface = lazy(() => import('@/components/mobile/MobileRoleInterfaces').then((m) => ({ default: m.ContractorCompanionInterface })));
const ContractorOnly = lazy(() => import('@/components/mobile/MobileRoleInterfaces').then((m) => ({ default: m.ContractorOnly })));
const ReviewerCompanionInterface = lazy(() => import('@/components/mobile/MobileRoleInterfaces').then((m) => ({ default: m.ReviewerCompanionInterface })));
const ExecutiveCompanionInterface = lazy(() => import('@/components/mobile/MobileRoleInterfaces').then((m) => ({ default: m.ExecutiveCompanionInterface })));
const MobileStartRedirect = lazy(() => import('@/components/mobile/MobileRoleInterfaces').then((m) => ({ default: m.MobileStartRedirect })));
const MockM365 = lazy(() => import('@/pages/MockM365').then((m) => ({ default: m.MockM365 })));
const MockStepUp = lazy(() => import('@/pages/MockM365').then((m) => ({ default: m.MockStepUp })));
const StepUpDone = lazy(() => import('@/pages/MockM365').then((m) => ({ default: m.StepUpDone })));
const AiDesign48Domain = lazy(() => import('@/pages/AiDesign48Domain').then((m) => ({ default: m.AiDesign48Domain })));
const CommitteePolicyReport = lazy(() => import('@/pages/CommitteePolicyReport').then((m) => ({ default: m.CommitteePolicyReport })));
const ProjectLinksPage = lazy(() => import('@/pages/ProjectLinks').then((m) => ({ default: m.ProjectLinksPage })));
const PmoInitiation = lazy(() => import('@/pages/PmoInitiation').then((m) => ({ default: m.PmoInitiation })));
const PlcSurfaces15 = lazy(() => import('@/pages/PlcSurfaces15').then((m) => ({ default: m.PlcSurfaces15 })));
const PmoPlcAutomation = lazy(() => import('@/pages/PmoPlcAutomation').then((m) => ({ default: m.PmoPlcAutomation })));
const PlcCreation22 = lazy(() => import('@/pages/PlcCreation22').then((m) => ({ default: m.PlcCreation22 })));
const ProjectAgilePage = lazy(() => import('@/pages/agile/ProjectAgilePage').then((m) => ({ default: m.ProjectAgilePage })));
const PlcFoundation28 = lazy(() => import('@/pages/PlcFoundation28').then((m) => ({ default: m.PlcFoundation28 })));
const AiDesign48Connect = lazy(() => import('@/pages/AiDesign48Connect').then((m) => ({ default: m.AiDesign48Connect })));
const PortfolioDetail = lazy(() => import('@/pages/PortfolioDetail').then((m) => ({ default: m.PortfolioDetail })));
const Portfolios = lazy(() => import('@/pages/Portfolios').then((m) => ({ default: m.Portfolios })));
const AiGovernance52 = lazy(() => import('@/pages/AiGovernance52').then((m) => ({ default: m.AiGovernance52 })));
const AiSearch14 = lazy(() => import('@/pages/AiSearch14').then((m) => ({ default: m.AiSearch14 })));
const AiPlcDraftAsk = lazy(() => import('@/pages/AiPlcDraftAsk').then((m) => ({ default: m.AiPlcDraftAsk })));
const PmoAllocation = lazy(() => import('@/pages/PmoAllocation').then((m) => ({ default: m.PmoAllocation })));
const KnowledgeBase = lazy(() => import('@/pages/KnowledgeBase').then((m) => ({ default: m.KnowledgeBase })));
const AiPlcExternal = lazy(() => import('@/pages/AiPlcExternal').then((m) => ({ default: m.AiPlcExternal })));
const PeopleAdminLayout = lazy(() => import('@/components/PeopleAdmin').then((m) => ({ default: m.PeopleAdminLayout })));
const StaffRegistry = lazy(() => import('@/pages/StaffRegistry').then((m) => ({ default: m.StaffRegistry })));
const Approvals = lazy(() => import('@/pages/Approvals').then((m) => ({ default: m.Approvals })));
const AutomationApprove = lazy(() => import('@/pages/AutomationSuite').then((m) => ({ default: m.AutomationApprove })));
const PendingDecisions = lazy(() => import('@/pages/PendingDecisions').then((m) => ({ default: m.PendingDecisions })));
const Field = lazy(() => import('@/pages/Field').then((m) => ({ default: m.Field })));
const AiDesign48Mobile = lazy(() => import('@/pages/AiDesign48Mobile').then((m) => ({ default: m.AiDesign48Mobile })));
const ReportCenter = lazy(() => import('@/pages/ReportCenter').then((m) => ({ default: m.ReportCenter })));
const AiDesign48Report22 = lazy(() => import('@/pages/AiDesign48Report22').then((m) => ({ default: m.AiDesign48Report22 })));
const AiDesign48Automation = lazy(() => import('@/pages/AiDesign48Automation').then((m) => ({ default: m.AiDesign48Automation })));
const AiDesign48Foundation = lazy(() => import('@/pages/AiDesign48Foundation').then((m) => ({ default: m.AiDesign48Foundation })));
const AiDesign48Ask29 = lazy(() => import('@/pages/AiDesign48Ask29').then((m) => ({ default: m.AiDesign48Ask29 })));
const AiDesign48ReportQal = lazy(() => import('@/pages/AiDesign48ReportQal').then((m) => ({ default: m.AiDesign48ReportQal })));
const AiQal22 = lazy(() => import('@/pages/AiQal22').then((m) => ({ default: m.AiQal22 })));
const Attendance = lazy(() => import('@/pages/Attendance').then((m) => ({ default: m.Attendance })));
const Inbox = lazy(() => import('@/pages/Inbox').then((m) => ({ default: m.Inbox })));
const LinkProposals = lazy(() => import('@/pages/LinkProposals').then((m) => ({ default: m.LinkProposals })));
const StatusUpdates = lazy(() => import('@/pages/StatusUpdates').then((m) => ({ default: m.StatusUpdates })));
const Workload = lazy(() => import('@/pages/Workload').then((m) => ({ default: m.Workload })));
const PmoWbsPage = lazy(() => import('@/pages/PmoWbs').then((m) => ({ default: m.PmoWbsPage })));
const PmoWbsComplete = lazy(() => import('@/pages/PmoWbsComplete').then((m) => ({ default: m.PmoWbsComplete })));
const Capacity = lazy(() => import('@/pages/Capacity').then((m) => ({ default: m.Capacity })));
const PmoDemands = lazy(() => import('@/pages/PmoDemands').then((m) => ({ default: m.PmoDemands })));
const PmoReportsPage = lazy(() => import('@/pages/PmoTailPages').then((m) => ({ default: m.PmoReportsPage })));
const ActivationCentrePage = lazy(() => import('@/pages/PmoTailPages').then((m) => ({ default: m.ActivationCentrePage })));
const SettingsTailPage = lazy(() => import('@/pages/PmoTailPages').then((m) => ({ default: m.SettingsTailPage })));
const ContentLibraryPage = lazy(() => import('@/pages/PmoTailPages').then((m) => ({ default: m.ContentLibraryPage })));
const LaunchScenariosPage = lazy(() => import('@/pages/PmoTailPages').then((m) => ({ default: m.LaunchScenariosPage })));
const Dashboard = lazy(() => import('@/pages/Dashboard').then((m) => ({ default: m.Dashboard })));
const Ask = lazy(() => import('@/pages/Ask').then((m) => ({ default: m.Ask })));
const Pmo = lazy(() => import('@/pages/Pmo').then((m) => ({ default: m.Pmo })));
const PmoRiskPage = lazy(() => import('@/pages/PmoRisk').then((m) => ({ default: m.PmoRiskPage })));
const PmoDashboard = lazy(() => import('@/pages/PmoDashboard').then((m) => ({ default: m.PmoDashboard })));
const PmoCommandCenter = lazy(() => import('@/pages/PmoCommandCenter').then((m) => ({ default: m.PmoCommandCenter })));
const PmoProjectSites = lazy(() => import('@/pages/PmoProjectSites').then((m) => ({ default: m.PmoProjectSites })));
const PmoRegionSites = lazy(() => import('@/pages/PmoRegionSites').then((m) => ({ default: m.PmoRegionSites })));
const Portfolio = lazy(() => import('@/pages/Portfolio').then((m) => ({ default: m.Portfolio })));
const ProjectPicker = lazy(() => import('@/pages/ProjectPicker').then((m) => ({ default: m.ProjectPicker })));
const PmoBenefits = lazy(() => import('@/pages/PmoBenefits').then((m) => ({ default: m.PmoBenefits })));
const PmoBenefitsComplete = lazy(() => import('@/pages/PmoBenefitsComplete').then((m) => ({ default: m.PmoBenefitsComplete })));
const PmoGates = lazy(() => import('@/pages/PmoGates').then((m) => ({ default: m.PmoGates })));
const PmoControl = lazy(() => import('@/pages/PmoControl').then((m) => ({ default: m.PmoControl })));
const PmoStrategies = lazy(() => import('@/pages/PmoStrategies').then((m) => ({ default: m.PmoStrategies })));
const SteeringCommittee = lazy(() => import('@/pages/SteeringCommittee').then((m) => ({ default: m.SteeringCommittee })));
const SharedDashboard = lazy(() => import('@/pages/SharedDashboard').then((m) => ({ default: m.SharedDashboard })));
const ManualItems = lazy(() => import('@/pages/ManualItems').then((m) => ({ default: m.ManualItems })));
const PublicIntake = lazy(() => import('@/pages/PublicIntake').then((m) => ({ default: m.PublicIntake })));
const MatrixPage = lazy(() => import('@/pages/Matrix').then((m) => ({ default: m.MatrixPage })));
const MyWork = lazy(() => import('@/pages/MyWork').then((m) => ({ default: m.MyWork })));
const DailyPlan = lazy(() => import('@/pages/DailyPlan').then((m) => ({ default: m.DailyPlan })));
const Mail = lazy(() => import('@/pages/mail/MailPage').then((m) => ({ default: m.Mail })));
const Timesheet = lazy(() => import('@/pages/Timesheet').then((m) => ({ default: m.Timesheet })));
const RegisterPage = lazy(() => import('@/pages/Register').then((m) => ({ default: m.RegisterPage })));
const RegisterRecordPage = lazy(() => import('@/pages/Register').then((m) => ({ default: m.RegisterRecordPage })));
const Companies = lazy(() => import('@/pages/Companies').then((m) => ({ default: m.Companies })));
const CompanyPage = lazy(() => import('@/pages/CompanyPage').then((m) => ({ default: m.CompanyPage })));
const RegisterBatch = lazy(() => import('@/pages/RegisterBatch').then((m) => ({ default: m.RegisterBatch })));
const DataHubPage = lazy(() => import('@/pages/DataHub').then((m) => ({ default: m.DataHubPage })));
const ReportBuilderPage = lazy(() => import('@/pages/ReportBuilder').then((m) => ({ default: m.ReportBuilderPage })));
const FinanceHubPage = lazy(() => import('@/pages/FinanceHub').then((m) => ({ default: m.FinanceHubPage })));
const PmoDashboardsPage = lazy(() => import('@/pages/PmoDashboards').then((m) => ({ default: m.PmoDashboardsPage })));
const IntegrationRoutes = lazy(() => import('./pages/integration/IntegrationLayout').then((m) => ({ default: m.IntegrationRoutes })));
const ContractLifecycle = lazy(() => import('@/pages/ContractLifecycle').then((m) => ({ default: m.ContractLifecycle })));
const Assets = lazy(() => import('@/pages/Assets').then((m) => ({ default: m.Assets })));
const AssetDetail = lazy(() => import('@/pages/AssetDetail').then((m) => ({ default: m.AssetDetail })));
const CustomRegistersHub = lazy(() => import('./pages/CustomRegistersHub').then((m) => ({ default: m.CustomRegistersHub })));
const TemplatesPage = lazy(() => import('@/pages/Templates').then((m) => ({ default: m.TemplatesPage })));
const DocumentEnginePage = lazy(() => import('@/pages/DocumentEngine').then((m) => ({ default: m.DocumentEnginePage }))); // 12703
const DataHubMapping = lazy(() => import('@/pages/DataHubMapping').then((m) => ({ default: m.DataHubMapping })));
const LibraryForms = lazy(() => import('@/pages/library/Forms').then((m) => ({ default: m.LibraryForms })));
const LibraryTemplates = lazy(() => import('@/pages/library/Templates').then((m) => ({ default: m.LibraryTemplates })));
const ArchiveList = lazy(() => import('@/pages/library/Archive').then((m) => ({ default: m.ArchiveList })));
const LibraryArchive = lazy(() => import('@/pages/library/Archive').then((m) => ({ default: m.LibraryArchive })));
const LibraryMedia = lazy(() => import('@/pages/library/Media').then((m) => ({ default: m.LibraryMedia })));
const LibraryKnowledge = lazy(() => import('@/pages/library/Knowledge').then((m) => ({ default: m.LibraryKnowledge })));
const ReconciliationPage = lazy(() => import('@/pages/Reconciliation').then((m) => ({ default: m.ReconciliationPage })));
const AsBuiltItems = lazy(() => import('@/pages/AsBuiltItems').then((m) => ({ default: m.AsBuiltItems })));
const MenuGroup = lazy(() => import('./pages/MenuGroup').then((m) => ({ default: m.MenuGroup })));
const Warehouse = lazy(() => import('@/pages/Warehouse').then((m) => ({ default: m.Warehouse })));
const Site = lazy(() => import('@/pages/Site').then((m) => ({ default: m.Site })));
const QrResolve = lazy(() => import('./pages/QrResolve').then((m) => ({ default: m.QrResolve })));
const Sites = lazy(() => import('@/pages/Sites').then((m) => ({ default: m.Sites })));
const NewSite = lazy(() => import('@/pages/NewSite').then((m) => ({ default: m.NewSite })));
const Absence = lazy(() => import('@/pages/Absence').then((m) => ({ default: m.Absence })));
const AnnouncementResults = lazy(() => import('@/pages/AnnouncementResults').then((m) => ({ default: m.AnnouncementResults })));
const Announcements = lazy(() => import('@/pages/Announcements').then((m) => ({ default: m.Announcements })));
const Connect = lazy(() => import('@/pages/Connect').then((m) => ({ default: m.Connect })));
const Delegation = lazy(() => import('@/pages/Delegation').then((m) => ({ default: m.Delegation })));
const Groups = lazy(() => import('@/pages/Groups').then((m) => ({ default: m.Groups })));
const MyLabels = lazy(() => import('@/pages/MyLabels').then((m) => ({ default: m.MyLabels })));
const Assignments = lazy(() => import('@/pages/Assignments').then((m) => ({ default: m.Assignments })));
const Profiles = lazy(() => import('@/pages/Profiles').then((m) => ({ default: m.Profiles })));
const Roles = lazy(() => import('@/pages/Roles').then((m) => ({ default: m.Roles })));
const UserDetailPage = lazy(() => import('@/pages/UserDetail').then((m) => ({ default: m.UserDetailPage })));
const Users = lazy(() => import('@/pages/Users').then((m) => ({ default: m.Users })));
const Profile = lazy(() => import('@/pages/Profile').then((m) => ({ default: m.Profile })));
const WhatsNew = lazy(() => import('@/pages/WhatsNew').then((m) => ({ default: m.WhatsNew })));
const Guide = lazy(() => import('@/pages/Guide').then((m) => ({ default: m.Guide })));
const AiPage = lazy(() => import('@/pages/ai/AiPage').then((m) => ({ default: m.AiPage })));
const Wiki = lazy(() => import('@/pages/Wiki').then((m) => ({ default: m.Wiki })));
const SecurityLog = lazy(() => import('@/pages/SecurityLog').then((m) => ({ default: m.SecurityLog })));
const ActivityReport = lazy(() => import('@/pages/logs/ActivityReport').then((m) => ({ default: m.ActivityReport })));
const AuditLog = lazy(() => import('@/pages/logs/AuditLog').then((m) => ({ default: m.AuditLog })));
const FieldChanges = lazy(() => import('@/pages/logs/FieldChanges').then((m) => ({ default: m.FieldChanges })));
const Deployments = lazy(() => import('@/pages/logs/JobRuns').then((m) => ({ default: m.Deployments })));
const JobRuns = lazy(() => import('@/pages/logs/JobRuns').then((m) => ({ default: m.JobRuns })));
const OnlineSessions = lazy(() => import('@/pages/logs/OnlineSessions').then((m) => ({ default: m.OnlineSessions })));
const SecurityAlerts = lazy(() => import('@/pages/logs/SecurityAlerts').then((m) => ({ default: m.SecurityAlerts })));
const MailDelivery = lazy(() => import('@/pages/logs/MailDelivery').then((m) => ({ default: m.MailDelivery })));
const IntegrityRuns = lazy(() => import('@/pages/logs/IntegrityRuns').then((m) => ({ default: m.IntegrityRuns })));
const SystemLog = lazy(() => import('@/pages/logs/SystemLog').then((m) => ({ default: m.SystemLog })));
const SettingsRoutes = lazy(() => import('@/pages/settings/Settings').then((m) => ({ default: m.SettingsRoutes })));
const SystemFooterPage = lazy(() => import('@/pages/SystemFooterPage').then((m) => ({ default: m.SystemFooterPage })));

/** `/settings/...` is not a route of its own: Settings live under /admin/settings (review item 11), so the short address opens the same page instead of the placeholder. */
export function SettingsAlias() {
  const { pathname, search, hash } = useLocation();
  const rest = pathname.replace(/^\/settings\/?/, '');
  return <Navigate to={{ pathname: rest ? `/admin/settings/${rest}` : '/admin/settings/all', search, hash }} replace />;
}

/** Dismantle is a Site Hub sub-menu (project execution, like CW), not an independent register: its old register address opens the Hub with the Dismantle
 * scope on. A record link (`?record=`) still opens that record page, so existing links and relations keep working. */
function DismantleRedirect() {
  const { search } = useLocation();
  const record = new URLSearchParams(search).get('record');
  // Creating a record stays the same form (the drawer), reached from the site's Dismantle tab; only the independent list presentation is gone.
  if (record === 'new') return <RegisterPage registerKey="dismantle" />;
  return <Navigate to={record ? `/registers/dismantle/records/${record}` : '/sites?layout=hub&scope=dismantle'} replace />;
}

/** The template mapping screen now lives in Settings > Data > Mapping (one home for settings); the old address keeps working. */
/** An old Templates-area route sent to its tab of the Data hub (the query string is kept). */
export function LegacyDataHubRedirect({ to }: { to: string }) {
  const { search } = useLocation();
  return <Navigate to={{ pathname: to, search }} replace />;
}

/** The steering committee moved out of PMO to its own top-level address (12340); the old PMO address keeps working. */
function SteeringCommitteeAlias() {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: '/steering-committee', search, hash }} replace />;
}

/**
 * 143: internal/development surfaces (design48, plc-*, qal, complete, ask29, ai-report22)
 * are specialist-only: they stay reachable for a System Admin (links and tests keep working) and
 * are hidden from every other staff user, who lands on the functional door instead. They were
 * never menu entries; this closes the direct-link door too. External contractors never reach
 * staffRoutes at all (GuestOrStaff), so AI/Ask stays fully hidden from them.
 */
function SpecialistGate({ to, children }: { to: string; children: ReactNode }) {
  const me = useMe(true);
  const specialist = useSpecialistSurfaces();
  if (me.isLoading || !me.data) return <ScreenSkeleton />;
  // PMO-25: system.specialist_surfaces defaults off — routes redirect for all
  // users until an admin enables them; then System Admins only, as before.
  if (specialist.data && specialist.data.enabled !== true) return <Navigate to={to} replace />;
  if (!me.data.is_system_admin) return <Navigate to={to} replace />;
  return <>{children}</>;
}
const spec = (to: string, el: ReactNode) => <SpecialistGate to={to}>{el}</SpecialistGate>;

/** A functional AI surface linked for ai.view holders (Ask draft): gated by that grant, not System Admin. */
function AiViewGate({ to, children }: { to: string; children: ReactNode }) {
  const me = useMe(true);
  if (me.isLoading || !me.data) return <ScreenSkeleton />;
  if (!canViewModule(me.data, 'ai')) return <Navigate to={to} replace />;
  return <>{children}</>;
}

/** An old settings door landing on its canonical home, keeping the query string and hash. */
function DoorRedirect({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: to, search, hash }} replace />;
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
  // SKILLS-FIX-20261218-18: entering the signed-in area is when the full language catalogue is
  // needed; load it now (the core painted /login already). Fire-and-forget: screens re-render
  // with the full strings the moment the chunk lands.
  useEffect(() => { void ensureLocale(currentLocale()).catch(() => undefined); }, []);
  const s = useSession();
  if (s.isLoading) return <ScreenSkeleton testid="gate-loading" />;
  const session = s.data;
  // an authenticated share link: after sign-in the person lands on the same page (their own role and permissions still apply)
  if (!session?.authenticated) return <Navigate to={shareLoginTarget(window.location)} replace />;
  // The announcement pop-up (ADR 0013) shows for every signed-in person, also on the screens below that stand alone.
  // Step-up and change-preview mount here, signed-in only and lazy (SKILLS-FIX-20261218-18): their
  // dialog/two-factor code is not part of what a /login visitor downloads.
  return (
    <Suspense fallback={<ScreenSkeleton testid="gate-loading" />}>
      <StepUpProvider><ChangePreviewProvider><AnnouncementPopup />{gated(session)}</ChangePreviewProvider></StepUpProvider>
    </Suspense>
  );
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
  useEffect(() => { if (me.data) void loadPerfSettingsOnce(); }, [me.data]);
  if (me.isLoading || !me.data) return <ScreenSkeleton testid="gate-loading" />;
  // 12730: a contractors/vendors account is routed by its company binding to the one
  // portal workspace automatically (one sign-in, no internal/external selector).
  if ((me.data as { external_portal?: unknown }).external_portal) {
    return (
      <RouteErrorBoundary><Suspense fallback={<ScreenSkeleton />}>
      <Routes>
        <Route path="portal" element={<ContractorPortal me={me.data} />} />
        {changePasswordRoute}
        {wildcardRoute(<Navigate to="/portal" replace />)}
      </Routes>
      </Suspense></RouteErrorBoundary>
    );
  }
  if (guestAssignment(me.data)) {
    return (
      <RouteErrorBoundary><Suspense fallback={<ScreenSkeleton />}>
      <Routes>
        <Route path="portal" element={<ContractorCompanionInterface><Portal me={me.data} /></ContractorCompanionInterface>} />
        {changePasswordRoute}
        {wildcardRoute(<Navigate to="/portal" replace />)}
      </Routes>
      </Suspense></RouteErrorBoundary>
    );
  }
  return staffRoutes(me.data);
}

function staffRoutes(me: Me) {
  return (
    <RouteErrorBoundary><Suspense fallback={<ScreenSkeleton />}>
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<MobileStartRedirect><Home /></MobileStartRedirect>} />
        <Route path="ai/design48/ask29" element={spec('/ask', <AiDesign48Ask29 />)} />
        {changePasswordRoute}
        <Route path="profile" element={<Profile />} />
        <Route path="whats-new" element={<WhatsNew />} />
          <Route path="ai" element={<AiPage />} />
        <Route path="ai/plc-external" element={spec('/ai', <AiPlcExternal />)} />
        <Route path="guide" element={<Guide />} />
            <Route path="ai/design48/automation" element={spec('/ai', <AiDesign48Automation />)} />
            <Route path="ai/design48/mobile" element={spec('/ai', <AiDesign48Mobile />)} />
            <Route path="perf/settings" element={<DoorRedirect to="/admin/settings/screens/perf" />} />
            <Route path="ai/design48/connect" element={spec('/ai', <AiDesign48Connect />)} />
            <Route path={DESIGN48_FOUNDATION_ROUTE.slice(1)} element={spec('/ai', <AiDesign48Foundation />)} />
            <Route path="ai/design48/domain" element={spec('/ai', <AiDesign48Domain />)} />
            <Route path="ai/design48/pmo14" element={<DoorRedirect to="/pmo/benefits/complete" />} />
        <Route path="wiki" element={<Wiki />} />
        <Route path="wiki/:id" element={<Wiki />} />
        <Route path="my-work" element={<MyWork />} />
        <Route path="my-work/daily-plan" element={<DailyPlan />} />
        <Route path="mail" element={<Mail />} />
        <Route path="my-work/timesheet" element={<Timesheet />} />
        <Route path="approvals" element={<ReviewerCompanionInterface><Approvals /></ReviewerCompanionInterface>} />
        <Route path="automation-suite/approve" element={<AutomationApprove />} />
        <Route path="approvals/requests" element={<PendingDecisions />} />
        <Route path="inbox" element={<Inbox />} />
        <Route path="link-proposals" element={<LinkProposals />} />
        <Route path="field" element={<FieldCompanionInterface><Field /></FieldCompanionInterface>} />
        <Route path="attendance" element={<Attendance />} />
        <Route path="workload" element={<Workload />} />
        <Route path="pmo-wbs" element={<PmoWbsPage />} />
        <Route path="pmo-wbs/complete" element={spec('/pmo-wbs', <PmoWbsComplete />)} />
        <Route path="capacity" element={<Capacity />} />
        <Route path="pmo/allocation" element={<PmoAllocation />} />
        <Route path="pmo-demands" element={<PmoDemands />} />
        <Route path="portfolios" element={<Portfolios />} />
        <Route path="portfolios/:id" element={<PortfolioDetail />} />
        <Route path="companies" element={<Companies />} />
        <Route path="companies/:id" element={<CompanyPage />} />
        <Route path="reports/contractors" element={<Navigate to="/companies?tab=ranking" replace />} />
        <Route path="status-updates" element={<StatusUpdates />} />
        <Route path="dashboard" element={<ExecutiveCompanionInterface><Dashboard /></ExecutiveCompanionInterface>} />
        <Route path="portal" element={<ContractorOnly me={me} fallback={<Soon />}><ContractorCompanionInterface><Portal me={me} /></ContractorCompanionInterface></ContractorOnly>} />
        <Route path="dashboard/pmo-settings-digest" element={<PmoSettingsDigest />} />
        <Route path="pmo/dashboards" element={<PmoDashboardsPage />} />
        <Route path="pmo/risks" element={<PmoRiskPage />} />
        <Route path="pmo/reports" element={<PmoReportsPage />} />
        <Route path="pmo/library" element={<ContentLibraryPage />} />
        <Route path="pmo/launch-scenarios" element={<LaunchScenariosPage />} />
        <Route path="admin/settings/activation-centre" element={<ActivationCentrePage />} />
        <Route path="admin/settings/module-settings" element={<SettingsTailPage />} />
        <Route path="ask" element={<Ask />} />
        <Route path="ai/governance" element={<AiGovernance52 />} />
        <Route path="ai/search-knowledge" element={<AiSearch14 />} />
        <Route path="ai/plc-draft-ask" element={<AiViewGate to="/ask"><AiPlcDraftAsk /></AiViewGate>} />
        <Route path="ai/design48/report-qal" element={spec('/ai', <AiDesign48ReportQal />)} />
        <Route path="ai/qal" element={spec('/ai', <AiQal22 />)} />
        <Route path="ask/shared/:token" element={<Ask />} />
        <Route path="pmo" element={<Pmo />} />
        <Route path="settings/engines-hub" element={<DoorRedirect to="/admin/settings/data/engines-hub" />} />
        <Route path="pmo/initiation" element={<PmoInitiation />} />
        <Route path="pmo/foundation" element={<PmoDashboard />} />
        <Route path="pmo/command-center" element={<PmoCommandCenter />} />
        {/* 145: PMO project sites; /projects/:id is the project register-links page — different screens, both kept. */}
        <Route path="pmo/projects/:projectId" element={<PmoProjectSites />} />
        <Route path="pmo/regions/:regionId" element={<PmoRegionSites />} />
        {/* 145: /portfolio is the leadership rollup; /portfolios are the named groupings — different screens, both kept. */}
        <Route path="portfolio" element={<Portfolio />} />
        <Route path="projects" element={<ProjectPicker />} />
        <Route path="pmo/benefits" element={<PmoBenefits />} />
        <Route path="pmo/benefits/complete" element={spec('/pmo/benefits', <PmoBenefitsComplete />)} />
        <Route path="pmo/gates" element={<PmoGates />} />
        <Route path="pmo/control/:tab" element={<PmoControl />} />
        <Route path="pmo/strategies" element={<PmoStrategies />} />
        <Route path="steering-committee" element={<SteeringCommittee />} />
        <Route path="pmo/steering-committee" element={<SteeringCommitteeAlias />} />
        <Route path="pmo/plc-surfaces" element={spec('/pmo', <PlcSurfaces15 />)} />
        <Route path="pmo/plc-automation" element={spec('/pmo', <PmoPlcAutomation />)} />
        <Route path="pmo/plc-creation" element={<PlcCreation22 />} />
        <Route path="pmo/plc-foundation" element={spec('/pmo', <PlcFoundation28 />)} />
        <Route path="dashboard/shared/:token" element={<SharedDashboard />} />
        <Route path="dashboard/manual-items" element={<ManualItems />} />
        <Route path="sites" element={<Sites />} />
        <Route path="sites/new" element={<NewSite />} />
        <Route path="sites/:siteId" element={<Site />} />
        <Route path="qr/:token" element={<QrResolve />} />
        <Route path="entities/:kind/:id" element={<EntityPage />} />
        <Route path="sites/:siteId/plans" element={<SitePlans />} />
        <Route path="plans/:sheetId" element={<PlanViewer />} />
        <Route path="menu/:id" element={<MenuGroup />} />
        <Route path="registers/dismantle" element={<DismantleRedirect />} />
        <Route path="registers/:key" element={<RegisterPage />} />
        {/* V5: a record on its own page (the person chose so in Settings > Screens > Records) */}
        <Route path="registers/:key/records/:id" element={<RegisterRecordPage />} />
        <Route path="warehouse" element={<Warehouse />} />
        <Route path="as-built/items" element={<AsBuiltItems />} />
        <Route path="registers/:key/batches/:batchId" element={<RegisterBatch />} />
        <Route path="data-hub" element={<DataHubPage />} />
        <Route path="reports" element={<ReportBuilderPage />} />
        <Route path="reports/committee-policy" element={<CommitteePolicyReport />} />
        <Route path="projects/:id" element={<ProjectLinksPage />} />
        <Route path="projects/:id/agile" element={<ProjectAgilePage />} />
        <Route path="reports/center" element={<ReportCenter />} />
        <Route path="reports/ai-report22" element={spec('/reports/center', <AiDesign48Report22 />)} />
        <Route path="reports/settings-insights" element={<ReportSettingsInsightsPage />} />
        <Route path="reports/drill/:kind/:id" element={<ReportDrillDownPage />} />
        <Route path="reports/designer/:reportKey" element={<ReportDesignerPage />} />
        <Route path="reports/packs" element={<PackArchivePage />} />
        <Route path="finance-hub" element={<FinanceHubPage />} />
        <Route path="integration/*" element={<IntegrationRoutes />} />
        <Route path="contract-lifecycle" element={<ContractLifecycle />} />
        <Route path="assets" element={<Assets />} />
        <Route path="assets/:id" element={<AssetDetail />} />
        <Route path="knowledge-base" element={<KnowledgeBase />} />
        <Route path="custom-registers" element={<CustomRegistersHub />} />
        <Route path="data-hub/templates" element={<TemplatesPage />} />
        <Route path="data-hub/document-engine" element={<DocumentEnginePage />} />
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
        {/* 99962: the Control Tower is a section of the existing Automation screen (decision 520); old links land there. */}
        <Route path="admin/settings/automation-tower" element={<Navigate to="/admin/settings/alerts/automation" replace />} />
        <Route path="admin/logs/deployments" element={<Deployments />} />
        <Route path="admin/logs/activity-report" element={<ActivityReport />} />
        <Route path="admin/logs/mail" element={<MailDelivery />} />
        <Route path="admin/logs/system" element={<SystemLog />} />
        <Route path="admin/logs/integrity" element={<IntegrityRuns />} />
        <Route path="settings/*" element={<SettingsAlias />} />
        {wildcardRoute(<Soon />)}
      </Route>
    </Routes>
    </Suspense></RouteErrorBoundary>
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
    <RouteErrorBoundary><Suspense fallback={<ScreenSkeleton />}>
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
    </Suspense></RouteErrorBoundary>
    </>
  );
}
