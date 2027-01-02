import { threadCfg } from './commentThreads';
import { customRegistersList } from './handlers.customRegisters';
import { ocrEnabledNow, ocrVersionNow } from './handlers.documents';
import { isSafeTileTemplate } from '@/lib/tileMap';
import { isFooterContactEmail } from '@/lib/systemFooter';
import { PERF_DEFAULTS } from '@/lib/perf';
/** SSO (migration 9632): single sign-on with Microsoft 365 / Entra ID, in memory, off by default. Secrets are write-only and never stored here. */
export const sso: {
  enabled: boolean; tenant_id: string; oidc_enabled: boolean; saml_enabled: boolean; jit_provision: boolean;
  allowed_domains: string[]; oidc_client_id: string; oidc_scopes: string; client_secret_set: boolean;
  saml_entity_id: string; saml_idp_sso_url: string; saml_idp_entity_id: string; saml_nameid_format: string; saml_idp_cert_set: boolean;
  saml_available: boolean; saml_idp_metadata_url: string; saml_idp_metadata_xml_set: boolean; saml_acs_url: string;
  saml_require_signed_assertions: boolean; saml_clock_skew_seconds: number; saml_email_attribute: string;
  saml_display_name_attribute: string; saml_groups_attribute: string; saml_group_sync_enabled: boolean;
  saml_group_mapping: Array<{ idp_group: string; local_group: string }>; saml_jit_enabled: boolean;
  oidc_group_sync_enabled: boolean; oidc_group_mapping: Array<{ idp_group: string; local_group: string }>;
  oidc_client_secret_expires_at: string; oidc_issuer_url: string; saml_idp_slo_url: string;
  saml_jit_require_allowed_domain: boolean; saml_button_text_en: string; saml_button_text_ar: string;
  ldap_enabled: boolean; ldap_url: string; ldap_start_tls: boolean; ldap_bind_dn: string; ldap_bind_password_set: boolean;
  ldap_ca_certificate_set: boolean; ldap_ca_certificate_expires_at: string | null;
  ldap_base_dn: string; ldap_user_filter: string; ldap_username_attribute: string; ldap_email_attribute: string;
  ldap_display_name_attribute: string; ldap_group_base_dn: string; ldap_group_filter: string;
  ldap_timeout_ms: number; ldap_tls_reject_unauthorized: boolean;
  ldap_bind_mode: 'search' | 'direct'; ldap_direct_bind_dn: string;
  ldap_group_sync_enabled: boolean; ldap_group_name_attribute: string;
  enforce_sso: boolean; link_consent_required: boolean; scim_enabled: boolean;
  is_set: boolean;
  version: number; updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
} = {
  enabled: false, tenant_id: '', oidc_enabled: false, saml_enabled: false, jit_provision: false,
  allowed_domains: [], oidc_client_id: '', oidc_scopes: 'openid profile email offline_access', client_secret_set: false,
  saml_entity_id: '', saml_idp_sso_url: '', saml_idp_entity_id: '',
  saml_nameid_format: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', saml_idp_cert_set: false,
  saml_available: true, saml_idp_metadata_url: '', saml_idp_metadata_xml_set: false, saml_acs_url: '',
  saml_require_signed_assertions: true, saml_clock_skew_seconds: 300, saml_email_attribute: 'email',
  saml_display_name_attribute: 'displayName', saml_groups_attribute: 'groups', saml_group_sync_enabled: false,
  saml_group_mapping: [], saml_jit_enabled: false, saml_jit_require_allowed_domain: true,
  oidc_group_sync_enabled: false, oidc_group_mapping: [], oidc_client_secret_expires_at: '', oidc_issuer_url: '', saml_idp_slo_url: '',
  saml_button_text_en: 'Sign in with SAML', saml_button_text_ar: 'تسجيل الدخول عبر SAML',
  ldap_enabled: false, ldap_url: '', ldap_start_tls: true, ldap_bind_dn: '', ldap_bind_password_set: false, ldap_ca_certificate_set: false, ldap_ca_certificate_expires_at: null,
  ldap_base_dn: '', ldap_user_filter: '(sAMAccountName={username})', ldap_username_attribute: 'sAMAccountName',
  ldap_email_attribute: 'mail', ldap_display_name_attribute: 'displayName', ldap_group_base_dn: '',
  ldap_group_filter: '(member={dn})', ldap_timeout_ms: 5000, ldap_tls_reject_unauthorized: true,
  ldap_bind_mode: 'search', ldap_direct_bind_dn: '', ldap_group_sync_enabled: false, ldap_group_name_attribute: 'cn',
  enforce_sso: false, link_consent_required: true, scim_enabled: false,
  is_set: false,
  version: 1, updated_at: null, updated_by: null,
};
/** The off-by-default SSO preset the delete returns to (nothing deleted revives). */
const SSO_DEFAULTS = JSON.parse(JSON.stringify(sso)) as typeof sso;
/** Identity completion (9633) mock state: SAML IdPs and link consent, in memory. */
export const samlIdps: Array<Record<string, unknown> & { id: string; label: string; entity_id: string; enabled: boolean; version: number; button_text_en: string; button_text_ar: string }> = [];
const ssoLinkAllowed = new Map<string, { oidc: boolean; saml: boolean; ldap: boolean }>();
const ssoLinked = new Map<string, Array<{ provider: string; saml_idp_id: string | null; external_id: string }>>();
const m365View = () => ({
  config: {
    enabled: sso.enabled, tenant_id: sso.tenant_id,
    issuer_template: 'https://login.microsoftonline.com/{tenant}/v2.0',
    oidc_enabled: sso.oidc_enabled, saml_enabled: sso.saml_enabled, scim_enabled: sso.scim_enabled,
    jit_provision: sso.jit_provision, allowed_domains: sso.allowed_domains,
  },
  version: sso.version, updated_at: sso.updated_at, can_edit: true,
});
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { ContractorRulesInput, Holiday, NotificationPolicyInput, SecurityLogEntry, SlaTaskRule, TeamScopeMatch, TeamScopeMatchInput } from '@/api/types';
import { tripoliToday } from '@/lib/today';
import { sblock, accountKeyOf, capacityPlan, fieldFormRows, fieldForms, cred, db, identity, loginBgSlots, loginPage, loginPagePublic, putUiAssetBytes, save, stepUpValid, uiAssetBytesOf, viewer, aiConfig, aiCalls, aiAskSessions, aiSemantic, aiSemanticState, aiVisual, aiVisualRows, type AiAskSessionRec, type FieldFormQcPointRec, type FieldFormRow } from './db';
import { isBrand } from '@/lib/brands';
import { APPEARANCE_OPTIONS } from '../lib/appearance';
import { guard, page, problem, stepUp } from './handlers';
import { byId, uid } from './ids';
import { STAFF } from './staff';
import { SITE_COUNT, mapItem, siteIdOf, siteIndex, siteMeta } from './sites';
import type { TableDisplaySetting } from '@/api/display';
import { type UiFeaturesSetting } from '@/api/uiFeatures';
import { connectMobileValue, resolveConnectMobileSettings } from '@/api/connectMobile';
import { CATALOGUE, COMPLETENESS, MAIL_KIND_CATALOGUE, MISMATCH, GATES, MILESTONES, OPEN_TASKS, TASK_DEFS, type SlaSetRec, type WeightRec } from './settingsData';
import type { SettingsSystem } from '@/api/settingsSystem';
import { newDeviceState } from './newDevice';
import { passkeyDto, passkeyState, type MockPasskey } from './passkeys';
import {
  settingsState,
  B,
  DdeState,
  DDE,
  TODAY,
  C,
  flowConfig,
  TD,
  UF,
  pmoAllocSettings,
  SM,
  PTM,
  CR,
  PERF_DEFAULT,
  ALERT_RULES,
  AutomationFlowRow,
  AUTOMATION_FLOWS,
  AUTOMATION_CATALOGUE,
  pmfSettingsView,
  PmfSource,
  PmfEntry,
  pmfEntryStatus,
  pmfRecon,
  notificationIntelligence,
  CF,
  MEASURES,
  scoreOf,
  FL_RANGES,
  flEnv,
  SC_DEFAULTS,
  SC_RUN,
  scOut,
  PERF_ROWS,
  GECOL_HLC_COUNTS,
  validateContractorRules,
  isAdmin,
  targetPolicy,
  targetPolicyView,
  FieldFormsBody,
  formKindOk,
  QcKind,
  qcQuality,
  qcFailed,
  buildQcPoints,
  qcPointsOf,
  qcStateOf,
  needAdmin,
  fields,
  reasonErr,
  tag,
  SV_CATALOGUE,
  svState,
  svOut,
  ver,
  SC_SCOPES,
  scRows,
  regItems,
  regBody,
  scOwner,
  PMO_TYPE_VALUES,
  PmoType,
  PMO_TYPE_GOV,
  pmoTypeView,
  ref,
  me,
  int,
  headerAliases,
  body,
  slaOut,
  slaSummary,
  wOut,
  canon,
  wCanon,
  dateErrs,
  calEngine,
  Cat,
  validateScopeMatch,
  matchRules,
  validateSlaRules,
  slaPreview,
  WeightInput,
  validateWeightInput,
  weightErrors,
  contrib,
  progress,
  CC,
  AL,
  MP,
  MK,
  locks,
  OPS_CATALOGUE,
  opsLimits,
  opsView,
  training,
  trainingView,
  whLots,
  whLotsView,
  locksView,
  sblockView,
  viewLog,
  viewLogView,
  secPages,
  secPagesView,
  emailIn,
  emailInView,
  emailInDrafts,
  dlocks,
  dlocksView,
  support,
  SupportGrant,
  supportGrants,
  SUPPORT_RIGHTS,
  guestCfg,
  GuestRow,
  guestRows,
  GUEST_MODULES,
  guestView,
  extGatewayCfg,
  extGatewayView,
  guestDto,
  newDeviceView,
  passkeyView,
  supportView,
  supportDto,
  FIN_ROLES,
  finReaders,
  financeReadersView,
  productName,
  productNameView,
  identityView,
  clientBranding,
  clientTrial,
  trialDerived,
  clientSetupView,
  FOOTER_KEYS,
  systemFooter,
  systemFooterView,
  CARD_FIELDS,
  loginPageView,
  NL,
  navView,
  cleanNavLayout,
  IM,
  TN,
  tplNoticeView,
  importsView,
  MERGE,
  mergeView,
  MATCH,
  EXCEL_SEC,
  excelSecView,
  matchView,
  policyView,
  confirmation,
  summary,
  changed,
  validatePolicy,
  CwItem,
  dashView,
  snapView,
  tabView,
  cxView,
  RAG_CAT,
  mpProjects,
  mpView,
  mpDirectory,
  ragView,
  RAG2_CAT,
  rag2View,
  fcView,
  WdmRow,
  WxCfg,
  wxDays,
  csView,
  askPublic,
  askView,
  fmView,
  portfolioSettingsView,
  exceptionSettingsView,
  insightView,
  insightGate,
  PMO_ROLLUP,
  PMO_PORTFOLIOS_ROLLUP,
  bandsView,
  inView,
  ObDest,
  obView,
  chView,
  MockGoal,
  goalsView,
  goalsProgress,
  SLA_TASKS,
  slaCounts,
  BIN,
  MATRIX_COVERAGE,
  MockPm,
  pmView,
  DR,
  dupRowsView,
  tokCfg,
  TOKEN_SCOPES,
  TokRow,
  tokRows,
  tokView,
  tokDto,
  BI,
  BI_DATASETS,
  MaskedField,
  MASK,
  maskView,
  biView,
  BIO,
  biOdataView,
  coverageDoors,
  coverageView,
  MpaReq,
  MpaRel,
  mpaCompat,
  mpaRelView,
  mpaMe,
  mpaExpire,
  PmoPathFlowRow,
  PP,
  ppTicks,
  ppFlows,
  ppKinds,
  ppGovernance,
  ppAreas,
  PmoMockConnector,
  pmoConnectors,
  pmoConnectorView,
  pmoConnectorsView,
  PMO_WIRING_MODULES,
  PMO_WIRING_LINKS,
  pmoWiringChecks,
  pmoWiringView,
  pmoErrorStatesView,
  PmoBaselineVersionRow,
  PmoFinancialPeriodRow,
  PmoScenarioRefRow,
  PmoScenarioRow,
  PmoPersonRateRow,
  PmoCostMatchRow,
  PB,
  pbCounters,
  pbStatus,
  savedAiAnswers,
  PF,
  apiPerfState,
  apiPerfView,
  SalesReadinessRun,
  SalesReadinessStep,
  SalesReadinessBackupRow,
  SalesReadinessRestoreRow,
  SalesReadinessSlaHours,
  SalesReadinessCaseRow,
  SR,
  srStatus,
  setORCHESTRATION,
  setGOVERNANCE,
  setPmfSettings,
  setPmfSources,
  setPmfRates,
  setPmfClasses,
  setPmfEntries,
  setFbud,
  setPerf,
  setMapGoogleKey,
  setMapGoogleKeyVersion,
  setPC,
  setScoreCfg,
  setScoreAdj,
  setCustomF,
  setFrozen,
  setEnginesState,
  setFlState,
  setCmPushKeys,
  setMcState,
  setScState,
  setPmoTypeState,
  setPmoLimitsState,
  setReminderDays,
  setSecPagesBy,
  setDashState,
  setCwState,
  setFileSources,
  setLinkTypes,
  setEntityKinds,
  setSnapState,
  setTabState,
  setCxState,
  setRagState,
  setMultiProject,
  setPortfolioState,
  setRag2State,
  setFcState,
  setWdmState,
  setWxState,
  setCsState,
  setFmState,
  setExceptionState,
  setInsightState,
  setBandsState,
  setShwState,
  setInState,
  setObState,
  setChState,
  setGoalsState,
  setPmState,
  setMpaSettings,
  setCmState,
  setAskState,
} from './handlers.settings.state';
export { cleanNavLayout, customWidgetItems, flowConfig, getUiFeaturesSection, outboundRecipientChannels, resetMarketplaceApprovalsMock, resetRegItems, resolveSpec, validateContractorRules, validatePolicy, validateScopeMatch, whLotsEnabled } from './handlers.settings.state';

/** SSO (migration 9632): the read view of the SSO settings; the callback paths are fixed, the full redirect URIs need the app URL (null in the mock). */
const ssoView = () => ({ ...sso, saml_available: true,
  callback_paths: { oidc: '/api/v1/auth/sso/oidc/callback', saml_acs: '/api/v1/auth/sso/saml/acs', saml_metadata: '/api/v1/auth/sso/saml/metadata', saml_login: '/api/v1/auth/sso/saml/sign-in', saml_logout: '/api/v1/auth/sso/saml/sign-out', scim_users: '/api/v1/scim/v2/Users', scim_groups: '/api/v1/scim/v2/Groups', ldap_login: '/api/v1/auth/sso/ldap/sign-in', oidc_logout: '/api/v1/auth/sso/oidc/sign-out', saml_slo: '/api/v1/auth/sso/saml/slo' },
  scim: { enabled: false, has_token: false }, redirect_uris: null, can_edit: isAdmin() });
/** DIRECT-ACT-48: the PMO export settings with the PDF engine activation, kept like the API door. */
let pmoExportState = { default_format: 'pdf', pdf_orientation: 'portrait', site_row_cap: 1500, bulk_max_sites: 50, include_cover: true, notify_on_done: false, pdf_engine_enabled: true, pdf_chromium_path: null as string | null, pdf_no_sandbox: false, updated_at: null as string | null, updated_by: null as { id: string; display_name: string; employee_id: string | null } | null, version: 1, can_edit: true };
const pmoExportView = () => ({ ...pmoExportState });
/** 0.15.10182 (migration 10182): the settings of the Settings; the seed until an admin saves. */
const sysStore: SettingsSystem = { notify: { enabled: false, channel: 'in_app', sensitive: ['security', 'identity', 'mail-policy', 'retention', 'pmo'] }, version: 1 };
const SYS = () => sysStore;

// C2-9: the settings sidebar state of the signed-in user (mock of GET/PUT /settings/ui-prefs).
let settingsSidebarState: { settings_sidebar: Record<string, unknown>; version: number } = { settings_sidebar: {}, version: 1 };

/** 9985 Connect Mobile activation mock state (google-services.json, iOS signing, release build), write-only like the API door. */
let cmActivation = { google_services_configured: false, ios_certificate_configured: false, ios_profile_configured: false, build_token_configured: false };
let cmBuild = { enabled: false, owner: '', repo: '', ref: 'main', server_url: '', android_workflow: 'mobile-android.yml', ios_workflow: 'mobile-ios.yml', token_configured: false, can_edit: true };
const cmPushKeysView = () => ({ ...settingsState.cmPushKeys, ...cmActivation });

/** On-prem pull updater (items 118-123, migration 97031) and support centre (items 124-129, migration 9704) mock state; off by default like the API doors. */
const updaterMock = {
  settings: { mode: 'off', feed_url: '', maintenance_window: { days: [] as number[], start: '01:00', end: '05:00' },
    require_backup: true, allow_airgapped_import: true, signing_public_key: '', current_version: '', approved_version: '' } as Record<string, unknown>,
  runs: [] as Record<string, unknown>[],
};
const updaterMockView = () => ({ settings: updaterMock.settings, report_token_set: false, runs: updaterMock.runs, pending_events: 0 });
const supportCentreMock = {
  company_name: '', company_email: '', company_phone: '', company_whatsapp: '', working_hours: '', portal_url: '', emergency_note: '',
  ticketing_enabled: false, delivery_mode: 'email', include_diagnostics_default: false, max_attachment_mb: 5,
};
const supportTicketsMock: Record<string, unknown>[] = [];
const supportTicketMock = (b: Record<string, unknown>) => {
  const n = supportTicketsMock.length + 1; const now = new Date().toISOString();
  return { id: `st-${n}`, ref: `TKT-${new Date().getFullYear()}-${String(n).padStart(4, '0')}`,
    title: b.title ?? '', body: b.body ?? '', category: b.category ?? 'other', priority: b.priority ?? 'P3', state: 'draft',
    delivery_mode: b.delivery_mode ?? 'email', include_diagnostics: Boolean(b.include_diagnostics), diagnostics: b.diagnostics ?? null,
    created_at: now, updated_at: now, sent_at: null, attachments: [] as Record<string, unknown>[], deliveries: [] as Record<string, unknown>[] };
};

/** Settings > Data > Backup (audit P14 gap 12): read-only status; the Drive copy is off by default and has never run in the mock. */
/** Storage driver change requests (P15 gap #13, migration 9637): the mock keeps the local-disk status and the requests in memory. */
const sdStatus = { driver: 'local', variant: 'local', endpoint: null, bucket: null, region: null, local_dir: './storage', access_key_set: false, secret_key_set: false, configured_from: 'local', switchable_at_runtime: true, valid: true, problems: [] };
interface SdReq { id: string; requested_driver: 'local' | 's3'; endpoint: string | null; bucket: string | null; region: string | null; local_dir: string | null; reason: string; status: 'pending' | 'applied' | 'withdrawn'; created_at: string; requested_by: string; requester_name: string; decided_by: string | null; decider_name: string | null; decided_at: string | null; decision_reason: string | null; applied_by: string | null; applier_name: string | null; applied_at: string | null; row_version: number }
const sdRequests: SdReq[] = [];
let sdSeq = 0;
const sdTargetErrs = (b: Record<string, unknown>): { path: string; code: string }[] => {
  const errs: { path: string; code: string }[] = [];
  const str = (k: string) => (typeof b[k] === 'string' && (b[k] as string).trim() !== '' ? (b[k] as string).trim() : null);
  const driver = b.driver, endpoint = str('endpoint'), bucket = str('bucket'), region = str('region'), localDir = str('local_dir');
  if (driver !== 'local' && driver !== 's3') errs.push({ path: '/driver', code: 'invalid' });
  else if (driver === 's3') {
    if (!endpoint || !/^https?:\/\//.test(endpoint)) errs.push({ path: '/endpoint', code: 'invalid' });
    if (!bucket || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) errs.push({ path: '/bucket', code: 'invalid' });
    if (region && !/^[a-z]{2}-[a-z]+-[0-9]+$/.test(region)) errs.push({ path: '/region', code: 'invalid' });
    if (localDir) errs.push({ path: '/local_dir', code: 'invalid' });
  } else {
    if (endpoint) errs.push({ path: '/endpoint', code: 'invalid' });
    if (bucket) errs.push({ path: '/bucket', code: 'invalid' });
    if (region) errs.push({ path: '/region', code: 'invalid' });
  }
  return errs;
};
let spState = { download_link_ttl_minutes: 15, download_link_one_time: false, auto_delete_enabled: false, retention_days: 0, purge_batch: 200, version: 0, updated_at: null as string | null, updated_by: null as { id: string; display_name: string } | null, ranges: { download_link_ttl_minutes: [1, 1440], retention_days: [0, 3650], purge_batch: [1, 1000] } };
let storageState = { enabled: false, endpoint: '', bucket: '', region: 'us-east-1', access_key: '', has_secret: false,
  version: 0, updated_at: null as string | null, updated_by: null as { id: string; display_name: string; employee_id: string | null } | null,
  effective: { driver: 'local' as string, source: 'local' as string, bucket: null as string | null, endpoint: null as string | null } };
let backupActState = { enabled: false, destination: 'local' as string, schedule_hour: 2, retention_copies: 14,
  endpoint: '', bucket: '', region: 'us-east-1', access_key: '', has_secret: false, version: 0,
  updated_at: null as string | null, updated_by: null as string | null,
  last_run: null as Record<string, unknown> | null, last_restore: null as Record<string, unknown> | null,
  restore_drill_available: true, restore_drill_detail: 'The application database role may create the isolated scratch database the restore drill needs.',
  pitr_enabled: false, pitr_repo1: '', pitr_repo2: '', pitr_weekly_repo: '', pitr_monthly_repo: '',
  pitr_s3_access_key: '', pitr_has_s3_secret: false, pitr_sftp_host_fingerprints: {} as Record<string, string>,
  pitr_provisioned: null as Record<string, unknown> | null, last_pitr_run: null as Record<string, unknown> | null,
  files_enabled: false, files_repository: '', files_s3_access_key: '',
  files_has_password: false, files_has_s3_secret: false, files_sftp_host_fingerprint: '',
  files_provisioned: null as Record<string, unknown> | null,
  last_files_run: null as Record<string, unknown> | null };
const archiveState = [
  { domain: 'notifications', enabled: false, retention_days: 365, archive_before_delete: true, legal_hold: false, schedule_enabled: false, schedule_hour: 3, version: 1, updated_at: null as string | null, updated_by: null as string | null, last_run: null as Record<string, unknown> | null, archived_total: 0 },
  { domain: 'mail', enabled: false, retention_days: 90, archive_before_delete: true, legal_hold: false, schedule_enabled: false, schedule_hour: 3, version: 1, updated_at: null as string | null, updated_by: null as string | null, last_run: null as Record<string, unknown> | null, archived_total: 0 },
  { domain: 'audit', enabled: false, retention_days: 365, archive_before_delete: true, legal_hold: false, schedule_enabled: false, schedule_hour: 3, version: 1, updated_at: null as string | null, updated_by: null as string | null, last_run: null as Record<string, unknown> | null, archived_total: 0 },
];
const backupView = () => ({
  version: 0,
  drive: { enabled: false, keep_copies: 7, updated_at: null, updated_by: null },
  base: {
    schedule: [
      { name: 'db-basebackup', when: 'Daily 02:00', run: 'pgBackRest full backup', optional: false, source: 'settings' },
      { name: 'db-basebackup-weekly', when: 'Sunday 02:00', run: 'pgBackRest weekly copy', optional: true, source: 'settings' },
      { name: 'db-basebackup-monthly', when: 'Day 1 of the month 02:00', run: 'pgBackRest monthly copy', optional: true, source: 'settings' },
      { name: 'files-backup', when: 'Daily 02:00', run: 'restic stored-files snapshot', optional: false, source: 'settings' },
      { name: 'db-check', when: 'Every 15 minutes', run: 'WAL archive and backup age check', optional: false, source: 'settings' },
    ],
    retention_full: { daily: 14, weekly: 8, monthly: 12, source: 'settings' },
    objectives: { rpo_minutes: 15, rto_hours: 4, wal_archive_minutes: 5, source: 'settings' },
    last_success: { at: '2026-10-25T00:05:00.000Z', mode: 'full', type: 'full', repos: '1', source: 'pitr' },
    last_job: { name: 'db_basebackup', started_at: '2026-10-25T00:00:00.000Z', finished_at: '2026-10-25T00:05:00.000Z', outcome: 'ok', error: null },
    within_24h: true,
  },
  drive_copy: {
    last_job: null,
    last_log_at: null,
    ever_succeeded: false,
    provisioning: 'never_run',
    required: [
      { code: 'folder', screen: 'Settings > Backup > Activation: Drive folder id', label_en: 'Drive folder id (entered on screen)', label_ar: 'معرّف مجلد Drive (يُدخل من الشاشة)' },
      { code: 'sa_key', screen: 'Settings > Backup > Activation: service account email + sealed private key', label_en: 'Service account email and sealed private key (entered on screen)', label_ar: 'بريد حساب الخدمة والمفتاح الخاص المختوم (يُدخلان من الشاشة)' },
      { code: 'schedule', screen: 'Settings > Backup > Activation: schedule hour, retention, enable/delete', label_en: 'Schedule, retention, activation and delete (on screen)', label_ar: 'الجدولة والاحتفاظ والتفعيل والحذف (من الشاشة)' },
    ],
  },
  alerts: { missing_window_hours: 24, missing_rule: 'backup_missing', late_rule: 'backup_late', check_every_hours: 6 },
});

let mpPackages: { key: string; kind: string; name_en: string; name_ar: string | null; version: string; enabled: boolean; register_key: string | null; installed_at: string }[] = [];
let mpPackagesVersion = 0;
let mpReadOnly = false;
export const setMarketplaceReadOnly = (v: boolean) => { mpReadOnly = v; };
let mpExternalSuspended = { suspended: false, version: 0 };
let updFeedSecretConfigured = false;
export const settingsHandlers = [
  // Engine package H (9930-9934): settings screen status and registries, off by default.
  http.get(`${B}/engines/status`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ search: { settings: { enabled: false }, corpora: 0, entries: 0 }, scoring: { settings: { enabled: false }, profiles: 0, history: 0 }, contract: { settings: { enabled: false }, schemas: 0 }, labels: { settings: { enabled: false }, labels: 0, missing_arabic: 0 }, attachments: { settings: { enabled: false }, profiles: 0, attachments: 0 }, can_write: isAdmin() }); }),
  http.get(`${B}/engines/search/corpora`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settings: { enabled: false }, items: [] }); }),
  http.get(`${B}/engines/scoring/profiles`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settings: { enabled: false }, items: [] }); }),
  http.get(`${B}/engines/contracts/schemas`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settings: { enabled: false }, items: [] }); }),
  http.get(`${B}/engines/labels`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settings: { enabled: false }, items: [], missing_arabic: 0 }); }),
  http.get(`${B}/engines/attachments/profiles`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settings: { enabled: false }, items: [] }); }),
  http.get(`${B}/settings/api-perf`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(apiPerfView()); }),
  // Safe-performance settings (PERF-20261213): the screen reads its stored
  // settings from /perf/settings; without this handler the read never
  // answers in tests and the screen stays on its loading skeleton.
  http.get(`${B}/perf/settings`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [], settingsKey: 'perf.settings', settings: PERF_DEFAULTS, defaults: PERF_DEFAULTS, layers: [], scopes: ['global', 'tenant', 'project', 'role', 'user'], operations: [], outOfScope: [] }); }),
  http.put(`${B}/settings/api-perf`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(b.reason as string | undefined); if (r) return r;
    const settings = { ...b }; delete settings.reason;
    Object.assign(apiPerfState.settings, settings);
    return HttpResponse.json(apiPerfState.settings);
  }),
  http.post(`${B}/settings/api-perf/alerts/:id/ack`, async ({ params, request }) => {
    const b = await body<{ reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const a = apiPerfState.alerts.find((x) => x.id === params.id);
    if (a) a.status = 'acknowledged';
    return HttpResponse.json(apiPerfView());
  }),
  http.get(`${B}/settings/coverage`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(coverageView()); }),
  http.post(`${B}/settings/coverage/backend-doors`, async ({ request }) => {
    const b = await body<{ door?: string; kind?: string; ui_route?: string; label_en?: string; label_ar?: string; reason?: string }>(request);
    if (!b.door?.trim() || !b.label_en?.trim() || !b.label_ar?.trim() || !['api', 'sql', 'job'].includes(b.kind ?? '')) return fields({ path: '/door', code: 'required' });
    const row = { door: b.door.trim(), kind: b.kind!, ui_route: b.ui_route?.trim() || null, label_en: b.label_en.trim(), label_ar: b.label_ar.trim() };
    const i = coverageDoors.findIndex((d) => d.door === row.door);
    if (i >= 0) coverageDoors[i] = row; else coverageDoors.push(row);
    return HttpResponse.json({ backend: coverageView().backend });
  }),
  http.get(`${B}/import-header-aliases`, ({ request }) => {
    const g = guard(); if (g) return g;
    const reg = new URL(request.url).searchParams.get('register');
    return HttpResponse.json({ items: headerAliases.filter((x) => !reg || x.register === reg), can_edit: isAdmin() });
  }),
  http.put(`${B}/import-header-aliases`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ register?: string; template_header?: string; alias?: string; is_active?: boolean; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!(b.alias ?? '').trim() || !(b.register ?? '').trim() || !(b.template_header ?? '').trim()) return fields({ path: '/alias', code: 'required' });
    const row = { register: b.register!.trim(), template_header: b.template_header!.trim(), alias: b.alias!.trim().toLowerCase(), label: b.alias!.trim(), is_active: b.is_active ?? true };
    const i = headerAliases.findIndex((x) => x.register === row.register && x.alias === row.alias);
    if (i >= 0) headerAliases[i] = row; else headerAliases.push(row);
    return HttpResponse.json(row);
  }),
  http.get(`${B}/settings/comment-threads`, () => { const g = guard(); if (g) return g; const j = { ...threadCfg, can_edit: isAdmin() }; return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/comment-threads`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; notify_parent_author?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'notify_parent_author', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (typeof b.notify_parent_author !== 'boolean') errs.push({ path: '/notify_parent_author', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, threadCfg.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (threadCfg.enabled === b.enabled && threadCfg.notify_parent_author === b.notify_parent_author) return problem(409, 'invalid_transition', 'These are already the comment thread settings in force.');
    const v = viewer()!;
    Object.assign(threadCfg, { enabled: b.enabled as boolean, notify_parent_author: b.notify_parent_author as boolean, version: threadCfg.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = { ...threadCfg, can_edit: isAdmin() };
    return HttpResponse.json(j, tag(j.version));
  }),
  // ------------------------------------------------------------------ 0.15.731: personal API tokens
  http.get(`${B}/settings/api-tokens`, () => { const g = needAdmin(); if (g) return g; const j = tokView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/api-tokens`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; max_days?: unknown; max_per_user?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'max_days', 'max_per_user', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (typeof b.max_days !== 'number' || !Number.isInteger(b.max_days) || b.max_days < 1 || b.max_days > 365) errs.push({ path: '/max_days', code: 'invalid' });
    if (typeof b.max_per_user !== 'number' || !Number.isInteger(b.max_per_user) || b.max_per_user < 1 || b.max_per_user > 50) errs.push({ path: '/max_per_user', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 900) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, tokCfg.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const v = viewer()!;
    Object.assign(tokCfg, { enabled: b.enabled, max_days: b.max_days, max_per_user: b.max_per_user, version: tokCfg.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = tokView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/me/api-tokens`, ({ request }) => {
    const g = guard(); if (g) return g;
    const all = new URL(request.url).searchParams.get('all') === '1';
    if (all && !isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const me = uid(viewer()?.employee_id ?? '9999');
    return HttpResponse.json({ enabled: tokCfg.enabled, max_days: tokCfg.max_days, scopes: TOKEN_SCOPES, items: [...tokRows].reverse().filter((k) => all || k.owner_id === me).map(tokDto) });
  }),
  http.post(`${B}/me/api-tokens`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await body<{ name?: unknown; scopes?: unknown; days?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['name', 'scopes', 'days', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 80) errs.push({ path: '/name', code: 'invalid' });
    if (!Array.isArray(b.scopes) || b.scopes.length === 0 || !b.scopes.every((x) => TOKEN_SCOPES.includes(x as string))) errs.push({ path: '/scopes', code: 'not_allowed' });
    if (typeof b.days !== 'number' || !Number.isInteger(b.days) || b.days < 1 || b.days > tokCfg.max_days) errs.push({ path: '/days', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!stepUpValid()) return stepUp();
    if (!tokCfg.enabled) return problem(409, 'invalid_transition', 'API tokens are switched off.');
    const me = uid(viewer()?.employee_id ?? '9999');
    if (tokRows.filter((k) => k.owner_id === me && !k.revoked_at && new Date(k.expires_at) > new Date()).length >= tokCfg.max_per_user) return problem(409, 'invalid_transition', 'The limit of active tokens is reached.');
    const now = new Date();
    const secret = `pmt_mock${now.getTime()}Xq9`;
    const row: TokRow = { id: `tk-${tokRows.length + 1}-${now.getTime()}`, owner_id: me, name: (b.name as string).trim(), prefix: secret.slice(0, 8), scopes: b.scopes as string[],
      expires_at: new Date(now.getTime() + (b.days as number) * 86_400_000).toISOString(), created_at: now.toISOString(), last_used_at: null, revoked_at: null, revoke_reason: null };
    tokRows.push(row);
    return HttpResponse.json({ token: tokDto(row), secret }, { status: 201 });
  }),
  http.post(`${B}/me/api-tokens/:id/revoke`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const b = await body<{ reason?: string } & Record<string, unknown>>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    const me = uid(viewer()?.employee_id ?? '9999');
    const r = tokRows.find((x) => x.id === params.id && (x.owner_id === me || isAdmin()));
    if (!r) return problem(404, 'not_found', 'No such token');
    if (r.revoked_at) return problem(409, 'invalid_transition', 'The token is already ended.');
    r.revoked_at = new Date().toISOString(); r.revoke_reason = (b.reason ?? '').trim();
    return HttpResponse.json(tokDto(r));
  }),
  // ------------------------------------------------------------------ migration 1701: the BI feed
  http.get(`${B}/settings/bi-feed`, () => { const g = needAdmin(); if (g) return g; const j = biView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/bi-feed`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; row_cap?: unknown; daily_calls?: unknown; owner_ids?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'row_cap', 'daily_calls', 'owner_ids', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (typeof b.row_cap !== 'number' || !Number.isInteger(b.row_cap) || b.row_cap < 100 || b.row_cap > 5000) errs.push({ path: '/row_cap', code: 'invalid' });
    if (typeof b.daily_calls !== 'number' || !Number.isInteger(b.daily_calls) || b.daily_calls < 0 || b.daily_calls > 100000) errs.push({ path: '/daily_calls', code: 'invalid' });
    if (!Array.isArray(b.owner_ids) || b.owner_ids.length > 20 || !b.owner_ids.every((x) => typeof x === 'string')) errs.push({ path: '/owner_ids', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 900) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, BI().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const v = viewer()!;
    Object.assign(BI(), { enabled: b.enabled, row_cap: b.row_cap, daily_calls: b.daily_calls, owner_ids: b.owner_ids, version: BI().version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name } });
    const j = biView();
    return HttpResponse.json(j, tag(j.version));
  }),
  // ------------------------------------------------------------------ migration 9789: the per-dataset OData allowlist of the BI feed (ERP-SET-Odata-001)
  http.get(`${B}/settings/bi-odata`, () => { const g = needAdmin(); if (g) return g; const j = biOdataView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/bi-odata`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ datasets?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['datasets', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (!Array.isArray(b.datasets) || b.datasets.length > 200 || !b.datasets.every((x) => typeof x === 'string' && (x as string).trim() !== '' && (x as string).length <= 100) || new Set(b.datasets as string[]).size !== (b.datasets as string[]).length) errs.push({ path: '/datasets', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 900) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, BIO().version); if (p) return p;
    const v = viewer()!;
    Object.assign(BIO(), { datasets: b.datasets, version: BIO().version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name } });
    const j = biOdataView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/bi/datasets`, () => {
    const g = guard(); if (g) return g;
    if (!BI().enabled) return problem(409, 'invalid_transition', 'The BI feed is switched off (Settings > Data > BI feed).');
    const me = uid(viewer()?.employee_id ?? '9999');
    if (!BI().owner_ids.includes(me)) return problem(403, 'action_forbidden', 'This account is not an owner of the BI feed.');
    return HttpResponse.json({ datasets: BI_DATASETS, row_cap: BI().row_cap, daily_budget: BI().daily_calls, daily_used: 0 });
  }),
  http.get(`${B}/settings/updater/mobile-summary`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ surface: 'mobile', connector: 'updater_support', read_only: true, enabled: false, host_configured: false, feed_configured: false, support_centre_configured: false, cases_total: 0, cases_open: 0, cases_breached: 0, cases_resolved: 0, last_case_at: null }); }),
  http.get(`${B}/settings/updater/report-center`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ surface: 'report_center', connector: 'updater_support', read_only: true, enabled: false, host_configured: false, feed_configured: false, support_centre_configured: false, totals: { cases: 0, open: 0, breached: 0, resolved: 0 }, by_status: [], by_severity: [], recent: [] }); }),
  http.get(`${B}/settings/marketplace/packages`, () => { const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ items: mpPackages, version: mpPackagesVersion }); }),
  http.post(`${B}/settings/marketplace/packages/test`, () => { const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ ok: true, detail: 'Valid package; ready to install.' }); }),
  http.post(`${B}/settings/marketplace/packages/install`, () => { const g = needAdmin(); if (g) return g;
    mpPackages = [{ key: 'demo-pack', kind: 'language_pack', name_en: 'Demo pack', name_ar: null, version: '1.0.0',
      enabled: true, register_key: null, installed_at: new Date().toISOString() }];
    mpPackagesVersion += 1;
    return HttpResponse.json({ installed: mpPackages[0], version: mpPackagesVersion }); }),
  http.put(`${B}/settings/marketplace/packages/:key/enabled`, async ({ request, params }) => { const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { enabled?: boolean };
    mpPackages = mpPackages.map((x) => x.key === params.key ? { ...x, enabled: b.enabled === true } : x);
    mpPackagesVersion += 1;
    return HttpResponse.json({ key: String(params.key), enabled: b.enabled === true, version: mpPackagesVersion }); }),
  http.delete(`${B}/settings/marketplace/packages/:key`, ({ params }) => { const g = needAdmin(); if (g) return g;
    mpPackages = mpPackages.filter((x) => x.key !== params.key); mpPackagesVersion += 1;
    return HttpResponse.json({ key: String(params.key), wiped: true, version: mpPackagesVersion }); }),
  http.get(`${B}/settings/marketplace/packages/:key/translations`, ({ params }) => { const g = guard(); if (g) return g;
    const pkg = mpPackages.find((x) => x.key === params.key && x.kind === 'language_pack' && x.enabled);
    if (!pkg) return problem(404, 'not_found', 'This language pack is not installed or is off.');
    return HttpResponse.json({ code: 'fr', name: pkg.name_en, dir: 'ltr', translations: { 'nav.home': 'Accueil' } }); }),
  // 0.15.5070 (FT-32, slice 1): the app marketplace catalogue, read only. The mock mirrors the merge of the API over the mock world.
  http.get(`${B}/settings/marketplace`, () => {
    const g = needAdmin(); if (g) return g;
    const op = ['view', 'create', 'edit', 'delete', 'approve', 'export', 'import', 'download_documents', 'view_audit'];
    const mods: { key: string; name_en: string; screens?: { key: string; name_en: string }[]; actions: string[] }[] = [
      { key: 'sites', name_en: 'Sites', screens: [{ key: 'sites.documents', name_en: 'Site documents' }], actions: op },
      { key: 'approvals', name_en: 'Approvals', actions: ['view', 'approve', 'view_audit'] },
      { key: 'my_work', name_en: 'My Work', actions: ['view'] },
      { key: 'dashboard', name_en: 'Dashboard', actions: ['view', 'export'] },
      { key: 'procurement', name_en: 'Procurement (PR/PO/WO)', actions: op },
      { key: 'warehouse', name_en: 'Warehouse', actions: op },
      { key: 'quality', name_en: 'Quality', actions: op },
      { key: 'issues', name_en: 'Issue Log', actions: op },
      { key: 'risks', name_en: 'Risk Register', actions: op },
      { key: 'reports', name_en: 'Reports', actions: ['view', 'export'] },
      { key: 'admin', name_en: 'Administration', screens: [{ key: 'admin.users', name_en: 'Users and roles' }, { key: 'admin.roles', name_en: 'Roles and permission profiles' }], actions: ['view', 'create', 'edit', 'delete', 'administer'] },
    ];
    type MpCard = { external: boolean; suspended: boolean; permissions_en: string; permissions_ar: string; data_policy_en: string; data_policy_ar: string; depends_on: string[]; approval_en: string; approval_ar: string; security_en: string; security_ar: string; rollback_en: string; rollback_ar: string; release_en: string; release_ar: string; key: string; kind: string; name_en: string; name_ar: string | null; summary_en: string | null; summary_ar: string | null; state: 'on' | 'off' | 'restricted'; gated: boolean; switchable: boolean; settings_link: string | null; can_edit: boolean; owner_right: 'admin.settings:edit' | 'fields:edit' | 'system_admin' | null; audience_en: string | null; audience_ar: string | null; version: number | null; compat_en: string | null; compat_ar: string | null; last_change: { at: string; by: string; action: string } | null; actions: string[] | null };
    const cards: MpCard[] = [];
    const mpExtras = (external: boolean, depends_on: string[], suspended = false) => ({ external, suspended, permissions_en: 'Permission needed to change it: its owner right.', permissions_ar: 'الصلاحية اللازمة لتغييره هي حق مالكه.', data_policy_en: 'Uninstall = disable/hide through the owner; all data is kept, never deleted.', data_policy_ar: 'إلغاء التثبيت = تعطيل/إخفاء عبر المالك؛ كل البيانات محفوظة ولا تحذف أبدًا.', depends_on, approval_en: 'Approval: the owner right installs or removes it with reason and audit; a System Admin separately controls the external kill switch.', approval_ar: 'الموافقة: حق المالك يثبت أو يزيل مع السبب والتدقيق؛ ومدير النظام يتحكم منفصلا في مفتاح إيقاف الخارجي.', security_en: 'Built-in part; SAST, secrets and dependency vulnerability scans gate every release. External options are OFF by default.', security_ar: 'جزء مدمج؛ فحوص SAST والأسرار وثغرات الاعتماديات بوابة لكل إصدار. الخيارات الخارجية موقوفة افتراضيًا.', rollback_en: 'Rollback is the reverse switch through the same owning route, with reason, If-Match and audit.', rollback_ar: 'التراجع هو عكس المفتاح عبر المسار المالك نفسه، مع السبب وIf-Match والتدقيق.', release_en: 'Built-in release; changes are recorded in the CHANGELOG.', release_ar: 'إصدار مدمج؛ التغييرات مسجلة في سجل التغييرات.' });
    const BUILTIN = { compat_en: 'Built into this system; nothing to install.', compat_ar: 'مدمج في هذا النظام؛ لا يحتاج تثبيتًا.' };
    const modsAr: Record<string, string> = { sites: 'ماستر المواقع', approvals: 'الموافقات', my_work: 'عملي', dashboard: 'لوحة المؤشرات', procurement: 'المشتريات', warehouse: 'المخزن', quality: 'ضبط الجودة', issues: 'سجل المشاكل', risks: 'سجل المخاطر', admin: 'الإدارة' };
    for (const m of mods) cards.push({ key: `module:${m.key}`, kind: 'module', name_en: m.name_en, name_ar: modsAr[m.key] ?? null, summary_en: m.screens?.length ? `Screens: ${m.screens.map((x) => x.name_en).join(', ')}.` : 'A built-in module.', summary_ar: m.screens?.length ? `الشاشات: ${m.screens.map((x) => x.name_en).join(', ')}.` : 'وحدة مدمجة.', state: 'restricted', gated: true, switchable: false, settings_link: '/admin/roles', can_edit: false, owner_right: null, audience_en: `People with a ${m.name_en} grant.`, audience_ar: `من لديهم صلاحية «${modsAr[m.key] ?? m.name_en}».`, version: null, ...BUILTIN, last_change: null, actions: m.actions, ...mpExtras(false, []) });
    for (const r of customRegistersList()) {
      const live = r.enabled && r.is_active;
      cards.push({ key: `register:${r.module_key}`, kind: 'custom_register', name_en: r.name_en, name_ar: r.name_ar, summary_en: 'A custom register.', summary_ar: 'سجل مخصص.', state: live ? 'restricted' : 'off', gated: true, switchable: true, settings_link: '/admin/settings/registers/custom', can_edit: !mpReadOnly, owner_right: 'fields:edit', audience_en: 'People with a grant on its module.', audience_ar: 'من لديهم صلاحية على وحدته.', version: r.version, ...BUILTIN, last_change: { at: r.created_at ?? new Date().toISOString(), by: 'System Admin', action: r.enabled ? 'register_enable' : 'register_create' }, actions: null, ...mpExtras(false, []) });
    }
    const uiNames: Record<string, [string, string]> = { avatars: ['Avatars', 'الصور الرمزية'], new_badge: ['New badge', 'شارة «جديد»'] };
    for (const [section, v] of Object.entries(UF().sections as unknown as Record<string, Record<string, unknown>>)) {
      const enabled = typeof v?.enabled === 'boolean' ? v.enabled : true;
      const known = uiNames[section];
      cards.push({ key: `ui:${section}`, kind: 'ui_feature', name_en: known?.[0] ?? section.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' '), name_ar: known?.[1] ?? null, summary_en: null, summary_ar: null, state: enabled ? 'on' : 'off', gated: false, switchable: true, settings_link: '/admin/settings/screens/interface', can_edit: !mpReadOnly, owner_right: 'admin.settings:edit', audience_en: 'Everyone signed in.', audience_ar: 'كل من سجّل دخوله.', version: UF().version, ...BUILTIN, last_change: UF().version > 0 ? { at: '2026-12-06T06:00:00.000Z', by: 'System Admin', action: 'ui_features_update' } : null, actions: null, ...mpExtras(false, []) });
    }
    const switches: [string, string, string, string, string, string, string, string, boolean, number, 'admin.settings:edit' | 'system_admin', string][] = [
      ['weather', 'Weather overlay', 'تراكب الطقس', 'A weather forecast per site on the map and the site page.', 'توقّع الطقس لكل موقع على الخريطة وصفحة الموقع.', 'Everyone signed in.', 'كل من سجّل دخوله.', '/admin/settings/screens/weather', settingsState.wxState.enabled, settingsState.wxState.version, 'admin.settings:edit', 'weather_config_update'],
      ['ocr', 'Scanned-document text (OCR)', 'قراءة نص المستندات الممسوحة (OCR)', 'Reads the text of scanned documents so search finds them.', 'تقرأ نص المستندات الممسوحة ضوئيًّا ليجدها البحث.', 'Everyone who searches documents.', 'كل من يبحث في المستندات.', '/admin/settings/documents/search', ocrEnabledNow(), ocrVersionNow(), 'system_admin', 'document_ocr_update'],
      ['outbound', 'Outbound integrations', 'التكاملات الصادرة', 'Sends notices to outside systems (webhooks, Slack or Teams).', 'ترسل التنبيهات إلى الأنظمة الخارجية (webhooks وSlack وTeams).', 'The connected outside systems.', 'الأنظمة الخارجية الموصولة.', '/admin/settings/alerts/outbound', settingsState.obState.enabled, settingsState.obState.version, 'admin.settings:edit', 'outbound_enabled_update'],
    ];
    for (const [key, name, nameAr, sumEn, sumAr, audEn, audAr, link, onState, ver, right, action] of switches) cards.push({ key: `switch:${key}`, kind: 'module_switch', name_en: name, name_ar: nameAr, summary_en: sumEn, summary_ar: sumAr, state: onState ? 'on' : 'off', gated: false, switchable: true, settings_link: link, can_edit: !mpReadOnly, owner_right: right, audience_en: audEn, audience_ar: audAr, version: ver, ...BUILTIN, last_change: ver > 0 ? { at: '2026-12-06T06:00:00.000Z', by: 'System Admin', action } : null, actions: null, ...mpExtras(key !== 'ocr', key === 'weather' ? ['module:sites'] : key === 'ocr' ? ['module:library'] : [], mpExternalSuspended.suspended) });
    cards.push({ key: 'switch:external', kind: 'module_switch', name_en: 'External access', name_ar: 'الوصول الخارجي', summary_en: 'Suspends every external-facing part at once (the weather overlay and the outbound integrations).', summary_ar: 'يعلّق كل الأجزاء الخارجية دفعة واحدة (تراكب الطقس والتكاملات الصادرة).', state: mpExternalSuspended.suspended ? 'off' : 'on', gated: false, switchable: false, settings_link: null, can_edit: !mpReadOnly, owner_right: 'system_admin', audience_en: 'System Admin only.', audience_ar: 'مشرف النظام فقط.', version: mpExternalSuspended.version, ...BUILTIN, last_change: null, actions: null, ...mpExtras(false, [], false) });
    for (const pkg of mpPackages) cards.push({ key: `package:${pkg.key}`, kind: 'package', name_en: pkg.name_en, name_ar: pkg.name_ar, summary_en: `Installed from file, version ${pkg.version} (${pkg.kind}).`, summary_ar: `مثبت من ملف، الإصدار ${pkg.version} (${pkg.kind}).`, state: pkg.enabled ? 'on' : 'off', gated: false, switchable: true, settings_link: '/admin/settings/screens/marketplace', can_edit: !mpReadOnly, owner_right: 'system_admin', audience_en: 'Everyone signed in.', audience_ar: 'كل من سجّل دخوله.', version: null, compat_en: 'Installed package; no code runs from the file.', compat_ar: 'حزمة مثبتة؛ لا كود يعمل من الملف.', last_change: null, actions: null, ...mpExtras(false, []) } as MpCard);
    const onCount = cards.filter((c) => c.state === 'on').length;
    const restrictedCount = cards.filter((c) => c.state === 'restricted').length;
    return HttpResponse.json({ cards, counts: { total: cards.length, on: onCount, off: cards.length - onCount - restrictedCount, restricted: restrictedCount }, external_suspended: { ...mpExternalSuspended, can_edit: !mpReadOnly } });
  }),
  http.get(`${B}/settings/marketplace/external-suspended`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ...mpExternalSuspended, can_edit: !mpReadOnly }, tag(mpExternalSuspended.version)); }),
  http.put(`${B}/settings/marketplace/external-suspended`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = ver(request, mpExternalSuspended.version); if (p) return p;
    const b = await body<{ suspended?: boolean; reason?: string }>(request);
    if (typeof b.suspended !== 'boolean' || (b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'suspended and a reason are required');
    mpExternalSuspended = { suspended: b.suspended, version: mpExternalSuspended.version + 1 };
    return HttpResponse.json({ ...mpExternalSuspended, can_edit: !mpReadOnly }, tag(mpExternalSuspended.version));
  }),
  http.get(`${B}/settings/updater/config`, () => { const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ updater_feed: { enabled: false, host: '', feed_url: '', support_centre_url: '', support_link: { usable: false, url: null }, secret_configured: updFeedSecretConfigured, fingerprint: 'mockfingerprint0' } }); }),
  http.put(`${B}/settings/updater/config`, async ({ request }) => { const g = needAdmin(); if (g) return g;
    const b = await body<{ updater_feed?: { secret?: string; clear_secret?: boolean }; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (b.updater_feed?.secret) updFeedSecretConfigured = true;
    if (b.updater_feed?.clear_secret) updFeedSecretConfigured = false;
    return HttpResponse.json({ updater_feed: { enabled: false, host: '', feed_url: '', support_centre_url: '', support_link: { usable: false, url: null }, secret_configured: updFeedSecretConfigured, fingerprint: 'mockfingerprint0' } }); }),
  http.post(`${B}/settings/updater/feed/test`, () => { const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ ok: false, detail: 'feed host/url not configured in Settings', fingerprint: 'mockfingerprint0' }); }),
  http.post(`${B}/settings/updater/feed/check`, () => { const g = needAdmin(); if (g) return g;
    return problem(422, 'validation_failed', 'updater.feed is off in Settings.'); }),
  http.post(`${B}/settings/updater/feed/apply`, () => { const g = needAdmin(); if (g) return g;
    return problem(422, 'validation_failed', 'updater.feed is off in Settings.'); }),
  http.get(`${B}/settings/updater/support-link`, () => { const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ enabled: false, usable: false, url: null }); }),
  http.post(`${B}/settings/updater/wipe`, async ({ request }) => { const g = needAdmin(); if (g) return g;
    const b = await body<{ key?: string }>(request); updFeedSecretConfigured = false;
    return HttpResponse.json({ key: b.key ?? 'updater.feed', deleted: true, enabled: false }); }),
  http.get(`${B}/settings/marketplace/remote`, () => { const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ enabled: false, catalog_url: '', version: 0, config_fingerprint: 'mockfingerprint0' }); }),
  http.put(`${B}/settings/marketplace/remote`, async ({ request }) => { const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    return HttpResponse.json({ enabled: false, catalog_url: '', version: 1, config_fingerprint: 'mockfingerprint0' }); }),
  http.post(`${B}/settings/marketplace/remote/test`, () => { const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ ok: false, detail: 'not configured', fingerprint: 'mockfingerprint0' }); }),
  http.post(`${B}/settings/marketplace/remote/browse`, () => { const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ items: [] }); }),
  http.delete(`${B}/settings/marketplace/remote`, () => { const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ deleted: true, row_deleted: false }); }),
  http.post(`${B}/settings/marketplace/remote/install`, () => { const g = needAdmin(); if (g) return g;
    return problem(422, 'validation_failed', 'remote catalog is off'); }),
  http.get(`${B}/settings/masked-fields`, () => { const g = needAdmin(); if (g) return g; const j = maskView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/masked-fields`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ fields?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['fields', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    const fs = Array.isArray(b.fields) ? (b.fields as MaskedField[]) : [];
    if (!Array.isArray(b.fields) || fs.length > 200) errs.push({ path: '/fields', code: 'invalid' });
    fs.forEach((f, i) => {
      if (typeof f?.field !== 'string' || !/^[a-z][a-z0-9_]{0,59}$/.test(f.field)) errs.push({ path: `/fields/${i}/field`, code: 'invalid' });
      if (!['ai', 'feed', 'both'].includes(f?.scope)) errs.push({ path: `/fields/${i}/scope`, code: 'invalid' });
    });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 900) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, MASK().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (JSON.stringify(MASK().fields) === JSON.stringify(fs)) return problem(409, 'invalid_transition', 'This is already the masking list in force.');
    const v = viewer()!;
    Object.assign(MASK(), { fields: fs.map((f) => ({ field: f.field, scope: f.scope, note_en: f.note_en ?? '', note_ar: f.note_ar ?? '' })), version: MASK().version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name } });
    const j = maskView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/recycle-bin`, () => { const g = guard(); if (g) return g; return HttpResponse.json(BIN, tag(BIN.version)); }),
  http.get(`${B}/recycle-bin/documents`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ retention_days: BIN.retention_days, items: [{ id: '00000000-0000-4000-8000-0000000000d1', slot_id: '00000000-0000-4000-8000-0000000000d2', original_name: 'site-survey-v2.pdf', version: 2, size_bytes: 120400, site_id: '00000000-0000-4000-8000-0000000000d3', site_code: 'TR101', doc_type_code: 'A1', doc_type_name_en: 'Site survey', doc_type_name_ar: 'مسح الموقع', withdrawn_at: '2026-11-28T10:00:00.000Z', withdrawn_by: null, withdrawn_by_name: 'Demo user', restorable_until: '2027-02-26T10:00:00.000Z' }] }); }),
  http.get(`${B}/recycle-bin/sites`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ retention_days: BIN.retention_days, items: [{ id: '00000000-0000-4000-8000-0000000000e1', site_code: 'TR199', name: 'Tripoli Port duplicate (synthetic)', name_ar: null, kept_site_id: '00000000-0000-4000-8000-0000000000e2', kept_site_code: 'TR101', kept_name: 'Tripoli Port (synthetic)', kept_name_ar: null, merged_at: '2026-11-29T10:00:00.000Z', merged_by: null, merged_by_name: 'Demo user' }] }); }),
  http.post(`${B}/recycle-bin/documents/:id/restore`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json()) as { reason?: string }; if ((b.reason ?? '').trim().length < 3) return HttpResponse.json({ code: 'validation_failed', errors: [{ path: '/reason', code: 'required' }] }, { status: 422 }); return HttpResponse.json({ slot_status: 'uploaded', file_id: '00000000-0000-4000-8000-0000000000d1' }); }),
  http.put(`${B}/recycle-bin/retention`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json()) as { retention_days: number }; BIN.retention_days = b.retention_days; BIN.version += 1; return HttpResponse.json({ retention_days: BIN.retention_days, version: BIN.version }, tag(BIN.version)); }),
  http.post(`${B}/recycle-bin/:id/restore`, ({ params }) => { const g = guard(); if (g) return g; const i = BIN.items.findIndex((x) => x.id === params.id); if (i < 0) return HttpResponse.json({ code: 'not_found' }, { status: 404 }); const [r] = BIN.items.splice(i, 1); return HttpResponse.json({ id: r!.id, register_key: r!.register_key, state: 'entry', version: r!.version + 1 }); }),
  http.get(`${B}/matrix/levels`, () => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Forbidden');
    return HttpResponse.json({
      fixed_levels: 2,
      levels: [{ level: 1, kind: 'entry', label_en: 'Data Entry', label_ar: 'إدخال البيانات' }, { level: 2, kind: 'approve', label_en: 'Data Reviewer and Approver', label_ar: 'مراجع ومعتمد البيانات' }],
      tasks: { kind: 'task', label_en: 'Workflow tasks', label_ar: 'مهام سير العمل', rows: 12, entry: { any_one: 6, all_members: 0 }, approve: { any_one: 5, all_members: 1 } },
      registers: [{ register_key: 'procurement', name_en: 'Procurement', name_ar: 'المشتريات', enabled: true, entry: { any_one: 1, all_members: 0 }, approve: { any_one: 0, all_members: 1 } }],
    });
  }),
  http.get(`${B}/matrix/simulate`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url); const kind = u.searchParams.get('kind') === 'register' ? 'register' : 'task'; const code = u.searchParams.get('code') ?? '';
    const person = (n: string, via: string | string[]) => ({ user_id: '00000000-0000-4000-8000-0000000000a1', name: n, email: `${n.toLowerCase().replace(/ /g, '.')}@example.test`, via });
    return HttpResponse.json({ site: { id: u.searchParams.get('site_id'), site_code: 'S-1', name: 'Demo', region_id: 1 }, kind, code, name_en: code, name_ar: null, module: 'sites',
      levels: [
        { level_code: 'L1', source: 'region', task_specific: true, rule: 'any_one', holders: [person('Sara Ali', 'role: Field engineer')], fallback: [] },
        { level_code: 'L2', source: 'default', task_specific: false, rule: null, holders: [], fallback: [person('Admin One', 'system_admin')] },
      ] });
  }),
  http.get(`${B}/matrix/coverage`, () => { const g = guard(); if (g) return g; return HttpResponse.json(MATRIX_COVERAGE); }),
  // ------------------------------------------------------------------ preventive-maintenance schedules (contract 0.15.161)
  http.get(`${B}/settings/pm-schedules`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pmView(), tag(settingsState.pmState.version)); }),
  http.put(`${B}/settings/pm-schedules`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { schedules: MockPm[] };
    setPmState({ ...settingsState.pmState, version: settingsState.pmState.version + 1, schedules: b.schedules.map((x) => ({ ...x, last_generated_at: settingsState.pmState.schedules.find((o) => o.id === x.id)?.last_generated_at, last_record_id: settingsState.pmState.schedules.find((o) => o.id === x.id)?.last_record_id })), updated_at: new Date().toISOString() });
    return HttpResponse.json(pmView(), tag(settingsState.pmState.version));
  }),
  http.post(`${B}/pm-schedules/:id/generate`, ({ params }) => {
    const g = guard(); if (g) return g;
    const x = settingsState.pmState.schedules.find((o) => o.id === params.id);
    if (!x) return problem(404, 'not_found', 'Schedule not found');
    const today = tripoliToday();
    if (x.active === false || x.next_due > today) return problem(409, 'invalid_transition', 'This schedule is not due.');
    let d = new Date(`${x.next_due}T00:00:00Z`);
    while (d.toISOString().slice(0, 10) <= today) { if (x.unit === 'week') d = new Date(d.getTime() + 7 * x.every * 86400000); else d.setUTCMonth(d.getUTCMonth() + x.every); }
    x.next_due = d.toISOString().slice(0, 10); x.last_generated_at = new Date().toISOString(); x.last_record_id = crypto.randomUUID();
    setPmState({ ...settingsState.pmState, version: settingsState.pmState.version + 1 });
    return HttpResponse.json({ record_id: x.last_record_id, register_key: x.register_key, next_due: x.next_due }, { status: 201 });
  }),
  // ------------------------------------------------------------------ dashboard settings (F20, contract 0.15.24)
  // ------------------------------------------------------------------ 0.15.367: the target policy (manual override of the typed dashboard targets, off by default)
  http.get(`${B}/settings/dashboard-target-policy`, () => { const g = guard(); if (g) return g; const j = targetPolicyView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/dashboard-target-policy`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ manual_override?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['manual_override', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.manual_override !== 'boolean') errs.push({ path: '/manual_override', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, targetPolicy.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (targetPolicy.manual_override === b.manual_override) return problem(409, 'invalid_transition', 'This is already the target policy.');
    const v = viewer()!;
    Object.assign(targetPolicy, { manual_override: b.manual_override as boolean, version: targetPolicy.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = targetPolicyView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/settings/dashboard/flow`, () => { const g = guard(); if (g) return g; const j = flowConfig(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/dashboard/flow`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await request.json() as { enabled: boolean; weeks: number; task_series: boolean; reason: string };
    const cur = flowConfig();
    if (request.headers.get('if-match') !== `"${cur.version}"`) return problem(412, 'precondition_failed', 'The configuration changed');
    if (typeof b.enabled !== 'boolean' || typeof b.task_series !== 'boolean' || !Number.isInteger(b.weeks) || b.weeks < 2 || b.weeks > 26 || !b.reason || b.reason.trim().length < 3) return problem(422, 'validation_failed', 'Invalid Flow configuration');
    Object.assign(cur, { enabled: b.enabled, weeks: b.weeks, task_series: b.task_series, version: cur.version + 1 });
    return HttpResponse.json(cur, tag(cur.version));
  }),
  http.get(`${B}/settings/dashboard`, () => { const g = guard(); if (g) return g; return HttpResponse.json(dashView(), tag(settingsState.dashState.version)); }),
  http.put(`${B}/settings/dashboard`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { targets: typeof settingsState.dashState.targets; thresholds: typeof settingsState.dashState.thresholds; tabs: typeof settingsState.dashState.tabs };
    setDashState({ ...settingsState.dashState, version: settingsState.dashState.version + 1, targets: b.targets, thresholds: b.thresholds, tabs: b.tabs, updated_at: new Date().toISOString() });
    return HttpResponse.json(dashView(), tag(settingsState.dashState.version));
  }),
  // ------------------------------------------------------------------ link types and record links (FR-2, contract 0.15.922)
  http.get(`${B}/link-types`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: settingsState.linkTypes }); }),
  http.patch(`${B}/settings/link-types/:code`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const cur = settingsState.linkTypes.find((k) => k.code === params.code);
    if (!cur) return problem(404, 'not_found', 'Unknown link type');
    const p = ver(request, cur.version); if (p) return p;
    const b = (await request.json()) as { reason?: string; name_en?: string; name_ar?: string | null; is_active?: boolean; sort_order?: number };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (b.name_en !== undefined && b.name_en.trim().length < 2) errs.push({ path: '/name_en', code: 'invalid' });
    if (errs.length) return fields(...errs);
    const next = { ...cur, name_en: b.name_en?.trim() ?? cur.name_en, name_ar: b.name_ar === undefined ? cur.name_ar : (b.name_ar?.trim() || null), is_active: b.is_active ?? cur.is_active, sort_order: b.sort_order ?? cur.sort_order, version: cur.version + 1 };
    setLinkTypes(settingsState.linkTypes.map((k) => (k.code === cur.code ? next : k)));
    return HttpResponse.json(next, tag(next.version));
  }),
  http.get(`${B}/record-links`, ({ request }) => { const g = guard(); if (g) return g; const u = new URL(request.url); return HttpResponse.json({ kind: u.searchParams.get('kind') ?? '', id: u.searchParams.get('id') ?? '', items: [], hidden: 0 }); }),
  // ------------------------------------------------------------------ file sources and record files (FR-4, contract 0.15.923)
  http.get(`${B}/file-sources`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: settingsState.fileSources }); }),
  http.patch(`${B}/settings/file-sources/:source`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const cur = settingsState.fileSources.find((k) => k.source === params.source);
    if (!cur) return problem(404, 'not_found', 'Unknown file source');
    const p = ver(request, cur.version); if (p) return p;
    const b = (await request.json()) as { reason?: string; name_en?: string; name_ar?: string | null; is_active?: boolean; sort_order?: number };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (b.name_en !== undefined && b.name_en.trim().length < 2) errs.push({ path: '/name_en', code: 'invalid' });
    if (errs.length) return fields(...errs);
    const next = { ...cur, name_en: b.name_en?.trim() ?? cur.name_en, name_ar: b.name_ar === undefined ? cur.name_ar : (b.name_ar?.trim() || null), is_active: b.is_active ?? cur.is_active, sort_order: b.sort_order ?? cur.sort_order, version: cur.version + 1 };
    setFileSources(settingsState.fileSources.map((k) => (k.source === cur.source ? next : k)));
    return HttpResponse.json(next, tag(next.version));
  }),
  http.get(`${B}/files`, ({ request }) => { const g = guard(); if (g) return g; const u = new URL(request.url); return HttpResponse.json({ kind: u.searchParams.get('kind') ?? '', id: u.searchParams.get('id') ?? '', items: [], hidden: 0 }); }),
  // ------------------------------------------------------------------ entity kinds (FR-1, contract 0.15.921)
  http.get(`${B}/entity-kinds`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: settingsState.entityKinds }); }),
  http.patch(`${B}/settings/entity-kinds/:kind`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const cur = settingsState.entityKinds.find((k) => k.kind === params.kind);
    if (!cur) return problem(404, 'not_found', 'Unknown entity kind');
    const p = ver(request, cur.version); if (p) return p;
    const b = (await request.json()) as { reason?: string; name_en?: string; name_ar?: string | null; is_active?: boolean; sort_order?: number };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (b.name_en !== undefined && b.name_en.trim().length < 2) errs.push({ path: '/name_en', code: 'invalid' });
    if (errs.length) return fields(...errs);
    const next = { ...cur, name_en: b.name_en?.trim() ?? cur.name_en, name_ar: b.name_ar === undefined ? cur.name_ar : (b.name_ar?.trim() || null), is_active: b.is_active ?? cur.is_active, sort_order: b.sort_order ?? cur.sort_order, version: cur.version + 1 };
    setEntityKinds(settingsState.entityKinds.map((k) => (k.kind === cur.kind ? next : k)));
    return HttpResponse.json(next, tag(next.version));
  }),
  http.get(`${B}/settings/dashboard/custom-widgets`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...settingsState.cwState }, tag(settingsState.cwState.version)); }),
  http.put(`${B}/settings/dashboard/custom-widgets`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.cwState.version); if (p) return p;
    const b = (await request.json()) as { items?: CwItem[]; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (String(b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (!Array.isArray(b.items) || b.items.length > 30) errs.push({ path: '/items', code: 'invalid' });
    (b.items ?? []).forEach((w, i) => { if (!/^custom_[0-9]{1,6}$/.test(w.code) || !w.name_en?.trim()) errs.push({ path: `/items/${i}`, code: 'invalid' }); });
    if (errs.length) return fields(...errs);
    setCwState({ ...settingsState.cwState, version: settingsState.cwState.version + 1, items: b.items!, updated_at: new Date().toISOString() });
    return HttpResponse.json({ ...settingsState.cwState }, tag(settingsState.cwState.version));
  }),
  // ------------------------------------------------------------------ weekly snapshot day (contract 0.15.430, settings review gap 3)
  http.get(`${B}/settings/dashboard/snapshot-schedule`, () => { const g = guard(); if (g) return g; return HttpResponse.json(snapView(), tag(settingsState.snapState.version)); }),
  http.put(`${B}/settings/dashboard/snapshot-schedule`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.snapState.version); if (p) return p;
    const b = (await request.json()) as { weekday?: number; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (!Number.isInteger(b.weekday) || b.weekday! < 0 || b.weekday! > 6) errs.push({ path: '/weekday', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    setSnapState({ ...settingsState.snapState, version: settingsState.snapState.version + 1, weekday: b.weekday!, updated_at: new Date().toISOString() });
    return HttpResponse.json(snapView(), tag(settingsState.snapState.version));
  }),
  // ------------------------------------------------------------------ CW and TE tab activities (contract 0.15.1220)
  http.get(`${B}/settings/dashboard/tab-activities`, () => { const g = guard(); if (g) return g; return HttpResponse.json(tabView(), tag(settingsState.tabState.version)); }),
  http.put(`${B}/settings/dashboard/tab-activities`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.tabState.version); if (p) return p;
    const b = (await request.json()) as { cw?: string[]; te?: string[]; reason?: string };
    const ok = (a?: string[]) => Array.isArray(a) && a.length >= 1 && a.length <= 30 && new Set(a).size === a.length && a.every((c) => /^[A-Z][0-9]{1,3}$/.test(c));
    const errs: { path: string; code: string }[] = [];
    if (!ok(b.cw)) errs.push({ path: '/cw', code: 'invalid' });
    if (!ok(b.te)) errs.push({ path: '/te', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    setTabState({ ...settingsState.tabState, version: settingsState.tabState.version + 1, cw: b.cw!, te: b.te!, updated_at: new Date().toISOString() });
    return HttpResponse.json(tabView(), tag(settingsState.tabState.version));
  }),
  // ------------------------------------------------------------------ site-complexity weighting switch (contract 0.15.4682)
  http.get(`${B}/settings/dashboard/site-complexity-weighting`, () => { const g = guard(); if (g) return g; return HttpResponse.json(cxView(), tag(settingsState.cxState.version)); }),
  http.put(`${B}/settings/dashboard/site-complexity-weighting`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.cxState.version); if (p) return p;
    const b = (await request.json()) as { enabled?: boolean; min_coefficient?: number; max_coefficient?: number; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (b.min_coefficient !== undefined && !(b.min_coefficient >= 0.05 && b.min_coefficient <= 1)) errs.push({ path: '/min_coefficient', code: 'out_of_range' });
    if (b.max_coefficient !== undefined && !(b.max_coefficient >= 1 && b.max_coefficient <= 20)) errs.push({ path: '/max_coefficient', code: 'out_of_range' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    setCxState({ ...settingsState.cxState, version: settingsState.cxState.version + 1, enabled: b.enabled!, min_coefficient: b.min_coefficient ?? settingsState.cxState.min_coefficient, max_coefficient: b.max_coefficient ?? settingsState.cxState.max_coefficient, updated_at: new Date().toISOString() });
    return HttpResponse.json(cxView(), tag(settingsState.cxState.version));
  }),
  // ------------------------------------------------------------------ progress figure colours (contract 0.15.432, settings review gap 5)
  // ------------------------------------------------------------------ inbound integrations (contract 0.15.4084, gap 12): off by default
  http.get(`${B}/settings/integrations/inbound`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(inView()); }),
  http.post(`${B}/settings/integrations/inbound/sources`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown> & { code?: string; label?: string; register_key?: string; reason?: string };
    if (!/^[a-z][a-z0-9_-]{2,39}$/.test(b.code ?? '')) return fields({ path: '/code', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    setInState({ sources: [...settingsState.inState.sources, { id: `e0000000-0000-4000-8000-00000000000${settingsState.inState.sources.length + 1}`, code: b.code!, label: b.label ?? '', register_key: b.register_key ?? '', record_type: null, site_id: null, field_map: (b.field_map as { from: string; to: string }[]) ?? [], enabled: false, dry_run: true, daily_cap: 200, rate_per_min: 60, ip_allowlist: [], pull_url: null, pull_interval_min: 60, pull_last_at: null, pull_token: false, archived: false, mode: 'create_draft', match_field: null, pending_proposals: 0, rev: 1, keys: [], today: { accepted: 0, dry_run: 0, rejected: 0, retry: 0 } }] });
    return HttpResponse.json(inView());
  }),
  http.put(`${B}/settings/integrations/inbound/sources/:id`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown> & { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    setInState({ sources: settingsState.inState.sources.map((x) => (x.id === params.id ? { ...x, enabled: b.enabled === true, dry_run: b.dry_run !== false, label: (b.label as string) ?? x.label, rev: x.rev + 1 } : x)) });
    return HttpResponse.json(inView());
  }),
  http.post(`${B}/settings/integrations/inbound/sources/:id/archive`, async ({ params }) => {
    const g = needAdmin(); if (g) return g;
    setInState({ sources: settingsState.inState.sources.map((x) => (x.id === params.id ? { ...x, archived: true } : x)) });
    return HttpResponse.json(inView());
  }),
  http.post(`${B}/settings/integrations/inbound/sources/:id/keys`, async ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const keyId = `ik_${String(settingsState.inState.sources.reduce((n, x) => n + x.keys.length, 1)).padStart(16, '0')}`;
    setInState({ sources: settingsState.inState.sources.map((x) => (x.id === params.id ? { ...x, keys: [...x.keys, { key_id: keyId, status: 'active' as const, created_at: new Date().toISOString(), expires_at: null, last_used_at: null }] } : x)) });
    return HttpResponse.json({ key_id: keyId, secret: 'demo-secret-shown-once', overview: inView() });
  }),
  http.post(`${B}/settings/integrations/inbound/keys/:keyId/revoke`, async ({ params }) => {
    const g = needAdmin(); if (g) return g;
    setInState({ sources: settingsState.inState.sources.map((x) => ({ ...x, keys: x.keys.map((k) => (k.key_id === params.keyId ? { ...k, status: 'revoked' as const } : k)) })) });
    return HttpResponse.json(inView());
  }),
  http.put(`${B}/settings/integrations/inbound/sources/:id/pull`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { pull_url?: string | null; pull_interval_min?: number; pull_token?: string | null; clear_token?: boolean; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (b.pull_url !== null && b.pull_url !== undefined && !/^https:\/\//.test(b.pull_url)) return fields({ path: '/pull_url', code: 'invalid' });
    setInState({ sources: settingsState.inState.sources.map((x) => (x.id === params.id ? { ...x, pull_url: b.pull_url ?? null, pull_interval_min: b.pull_interval_min ?? x.pull_interval_min, pull_token: b.clear_token ? false : b.pull_token ? true : x.pull_token, rev: x.rev + 1 } : x)) });
    return HttpResponse.json(inView());
  }),
  http.put(`${B}/settings/integrations/inbound/sources/:id/retry-policy`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown> & { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    setInState({ sources: settingsState.inState.sources.map((x) => (x.id === params.id ? { ...x,
      retry_policy_enabled: b.retry_policy_enabled === true,
      retry_max_attempts: (b.retry_max_attempts as number) ?? x.retry_max_attempts ?? 5,
      retry_backoff_base_seconds: (b.retry_backoff_base_seconds as number) ?? x.retry_backoff_base_seconds ?? 60,
      retry_backoff_multiplier: (b.retry_backoff_multiplier as number) ?? x.retry_backoff_multiplier ?? 3,
      retry_backoff_max_seconds: (b.retry_backoff_max_seconds as number) ?? x.retry_backoff_max_seconds ?? 1620,
      retry_jitter_percent: (b.retry_jitter_percent as number) ?? x.retry_jitter_percent ?? 0,
      retry_dead_letter_enabled: b.retry_dead_letter_enabled !== false,
      retry_alert_enabled: b.retry_alert_enabled === true,
      retry_alert_on: (b.retry_alert_on as 'dead' | 'retry' | 'both') ?? x.retry_alert_on ?? 'dead',
      rev: x.rev + 1 } : x)) });
    return HttpResponse.json(inView());
  }),
  http.post(`${B}/settings/integrations/inbound/sources/:id/mode`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { mode?: string; match_field?: string | null; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (b.mode === 'propose_change' && !b.match_field) return fields({ path: '/match_field', code: 'invalid' });
    setInState({ sources: settingsState.inState.sources.map((x) => (x.id === params.id ? { ...x, mode: b.mode === 'propose_change' ? 'propose_change' as const : 'create_draft' as const, match_field: b.mode === 'propose_change' ? b.match_field ?? null : null } : x)) });
    return HttpResponse.json(inView());
  }),
  http.get(`${B}/settings/integrations/inbound/sources/:id/proposals`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  http.post(`${B}/settings/integrations/inbound/proposals/:id/decide`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ status: 'declined' }); }),
  http.get(`${B}/settings/integrations/inbound/sources/:id/files`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  http.post(`${B}/settings/integrations/inbound/files/:id/discard`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ status: 'discarded' }); }),
  http.post(`${B}/settings/integrations/inbound/files/:id/attach`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ status: 'attached' }); }),
  http.get(`${B}/settings/integrations/inbound/sources/:id/requests`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  http.post(`${B}/settings/integrations/inbound/sources/:id/preview`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { body?: Record<string, unknown> };
    return HttpResponse.json({ mapped: b.body ?? {}, errors: [], register_key: 'issues' });
  }),
  // ------------------------------------------------------------------ outbound notifications (contract 0.15.475, D8): off by default
  http.get(`${B}/settings/integrations/outbound`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(obView(), tag(settingsState.obState.version)); }),
  http.put(`${B}/settings/integrations/outbound/enabled`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.obState.version); if (p) return p;
    const b = (await request.json()) as { enabled?: boolean; reason?: string };
    if (typeof b.enabled !== 'boolean' || (b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    setObState({ ...settingsState.obState, version: settingsState.obState.version + 1, enabled: b.enabled });
    return HttpResponse.json(obView(), tag(settingsState.obState.version));
  }),
  http.post(`${B}/settings/integrations/outbound/destinations`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { kind?: string; label?: string; target?: string; secret?: string; format?: string; events?: string[]; registers?: string[]; active?: boolean; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (b.kind === 'webhook' && !(b.target ?? '').startsWith('https://')) errs.push({ path: '/target', code: 'invalid' });
    if (b.kind === 'webhook' && (b.secret ?? '').length < 16) errs.push({ path: '/secret', code: 'required' });
    if (b.kind === 'chat' && !/^https:\/\/(hooks\.slack\.com|[^/]+\.webhook\.office\.com|[^/]+\.logic\.azure\.com)\//.test(b.target ?? '')) errs.push({ path: '/target', code: 'invalid' });
    if (b.kind === 'chat' && (b.events ?? []).some((e) => e !== 'approval_due' && e !== 'sla_escalation')) errs.push({ path: '/events', code: 'invalid' });
    if (!(b.events ?? []).length) errs.push({ path: '/events', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (b.kind === 'chat') {
      const host = (() => { try { const u = new URL(b.target ?? ''); return u.protocol === 'https:' && !u.username && !u.password && !u.port ? u.hostname : ''; } catch { return ''; } })();
      const slack = host === 'hooks.slack.com';
      const teams = /(\.webhook\.office\.com|\.logic\.azure\.com|\.environment\.api\.powerplatform\.com)$/.test(host);
      if (!slack && !teams) errs.push({ path: '/target', code: 'invalid' });
      else if (b.format && b.format !== (slack ? 'slack' : 'teams')) errs.push({ path: '/target', code: 'invalid' });
    }
    if (errs.length) return fields(...errs);
    setObState({ ...settingsState.obState, destinations: [...settingsState.obState.destinations, { id: `d0000000-0000-4000-8000-00000000000${settingsState.obState.destinations.length + 1}`, kind: b.kind as ObDest['kind'], label: b.label ?? '', format: b.kind === 'chat' ? (new URL(b.target ?? 'https://x').hostname === 'hooks.slack.com' ? 'slack' : 'teams') : 'signed', target: b.kind === 'chat' ? `https://${new URL(b.target ?? 'https://x').hostname}/\u2026` : (b.target ?? ''), has_secret: b.kind === 'webhook' || b.kind === 'chat', events: b.events ?? [], registers: b.registers ?? [], active: b.active !== false, archived_at: null, updated_at: new Date().toISOString(), queued: 0, dead: 0 }] });
    return HttpResponse.json(obView());
  }),
  http.put(`${B}/settings/integrations/outbound/destinations/:id`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { label?: string; target?: string; events?: string[]; registers?: string[]; active?: boolean; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    setObState({ ...settingsState.obState, destinations: settingsState.obState.destinations.map((d) => (d.id === params.id ? { ...d, registers: b.registers ?? d.registers, label: b.label ?? d.label, target: b.target ?? d.target, events: b.events ?? d.events, active: b.active ?? d.active } : d)) });
    return HttpResponse.json(obView());
  }),
  http.post(`${B}/settings/integrations/outbound/destinations/:id/archive`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    setObState({ ...settingsState.obState, destinations: settingsState.obState.destinations.map((d) => (d.id === params.id ? { ...d, active: false, archived_at: new Date().toISOString() } : d)) });
    return HttpResponse.json(obView());
  }),
  http.get(`${B}/settings/integrations/outbound/channels`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(chView()); }),
  http.post(`${B}/settings/integrations/outbound/channels/custom`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { reason?: string; secret?: string; definition?: Record<string, unknown> & { key?: string; sender?: string; templates?: Record<string, string>; max_attempts?: number; backoff_minutes?: number[]; auth?: string } };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    const def = b.definition ?? {};
    if (!/^custom_[a-z][a-z0-9_]{1,39}$/.test(def.key ?? '') || settingsState.chState.some((c) => c.channel === def.key)) return fields({ path: '/key', code: 'invalid' });
    if (def.auth !== 'none' && !b.secret) return fields({ path: '/secret', code: 'required' });
    setChState([...settingsState.chState, { channel: def.key!, enabled: false, provider: 'custom', definition: def, sender: def.sender ?? '', has_key: !!b.secret, to_recipient: false, templates: def.templates ?? {}, max_attempts: def.max_attempts ?? 3, backoff_minutes: def.backoff_minutes ?? [1, 5, 30], version: 1, updated_at: new Date().toISOString(), queued: 0, held: 0, sent_24h: 0, dead_24h: 0, last_error: null }]);
    return HttpResponse.json(chView());
  }),
  http.put(`${B}/settings/integrations/outbound/channels/:key`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { enabled?: boolean; sender?: string; secret?: string; clear_key?: boolean; to_recipient?: boolean; templates?: Record<string, string>; max_attempts?: number; backoff_minutes?: number[]; reason?: string };
    const cur = settingsState.chState.find((c) => c.channel === params.key);
    if (!cur) return problem(404, 'not_found', 'No such channel');
    const errs: { path: string; code: string }[] = [];
    const hasKey = b.clear_key ? false : cur.has_key || !!b.secret;
    if (b.enabled && cur.channel !== 'mock' && (cur.definition as { auth?: string } | undefined)?.auth !== 'none' && !hasKey) errs.push({ path: '/secret', code: 'required' });
    if (b.enabled && (cur.channel === 'whatsapp' || cur.channel === 'sms') && !(b.sender ?? '').trim()) errs.push({ path: '/sender', code: 'required' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    setChState(settingsState.chState.map((c) => (c.channel === params.key ? { ...c, enabled: !!b.enabled, sender: (b.sender ?? '').trim(), has_key: hasKey, to_recipient: typeof b.to_recipient === "boolean" ? b.to_recipient : c.to_recipient, templates: b.templates ?? {}, max_attempts: b.max_attempts ?? c.max_attempts, backoff_minutes: b.backoff_minutes ?? c.backoff_minutes, version: c.version + 1 } : c)));
    return HttpResponse.json(chView());
  }),
  http.post(`${B}/settings/integrations/outbound/destinations/:id/test`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    const d = settingsState.obState.destinations.find((x) => x.id === params.id);
    if (!d) return problem(404, 'not_found', 'No such destination');
    const ch = settingsState.chState.find((c) => c.channel === d.kind);
    if (!settingsState.obState.enabled || (ch && !ch.enabled)) return fields({ path: '/channel', code: 'off' });
    return HttpResponse.json({ delivery_id: 'e0000000-0000-4000-8000-000000000001' });
  }),
  http.post(`${B}/settings/integrations/outbound/deliveries/:id/requeue`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    return HttpResponse.json({ id: params.id, status: 'queued' });
  }),
  http.get(`${B}/settings/integrations/outbound/deliveries`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  // ------------------------------------------------------------------ curve source (contract 0.15.1190)
  http.get(`${B}/settings/dashboard/curve-source`, () => { const g = guard(); if (g) return g; return HttpResponse.json(csView(), tag(settingsState.csState.version)); }),
  http.put(`${B}/settings/dashboard/curve-source`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.csState.version); if (p) return p;
    const b = (await request.json()) as { source?: string; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (b.source !== 'snapshots' && b.source !== 'tasks' && b.source !== 'tasks_reports') errs.push({ path: '/source', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    setCsState({ ...settingsState.csState, version: settingsState.csState.version + 1, source: b.source!, updated_at: new Date().toISOString() });
    return HttpResponse.json(csView(), tag(settingsState.csState.version));
  }),
  http.get(`${B}/dashboard/progress-curve`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ source: settingsState.csState.source, reports_applied: false, points: settingsState.csState.source === 'snapshots' ? [] : [{ date: '2026-11-15', progress_pct: 10, planned_pct: 12 }, { date: '2026-11-22', progress_pct: 14, planned_pct: 18 }, { date: '2026-11-29', progress_pct: 19, planned_pct: 24 }] }); }),
  // ------------------------------------------------------------------ forecast method (contract 0.15.474, phase 5)
  http.get(`${B}/settings/dashboard/forecast-method`, () => { const g = guard(); if (g) return g; return HttpResponse.json(fmView(), tag(settingsState.fmState.version)); }),
  http.put(`${B}/settings/dashboard/forecast-method`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.fmState.version); if (p) return p;
    const b = (await request.json()) as { method?: string; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (b.method !== 'mean' && b.method !== 'linear') errs.push({ path: '/method', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    setFmState({ ...settingsState.fmState, version: settingsState.fmState.version + 1, method: b.method!, updated_at: new Date().toISOString() });
    return HttpResponse.json(fmView(), tag(settingsState.fmState.version));
  }),
  http.get(`${B}/settings/rag-thresholds`, () => { const g = guard(); if (g) return g; return HttpResponse.json(rag2View(), tag(settingsState.rag2State.version)); }),
  http.put(`${B}/settings/rag-thresholds`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.rag2State.version); if (p) return p;
    const b = (await request.json()) as { items?: Record<string, { enabled?: unknown; green?: unknown; amber?: unknown }>; reason?: string };
    const errs: { path: string; code: string }[] = [];
    const saved: typeof settingsState.rag2State.saved = { ...settingsState.rag2State.saved };
    for (const [k, it] of Object.entries(b.items ?? {})) {
      const c = RAG2_CAT.find((x) => x.code === k);
      if (!c) { errs.push({ path: `/items/${k}`, code: 'unknown_key' }); continue; }
      if (!it || typeof it.enabled !== 'boolean' || typeof it.green !== 'number' || typeof it.amber !== 'number') { errs.push({ path: `/items/${k}`, code: 'invalid' }); continue; }
      if (it.green < c.min || it.green > c.max || it.amber < c.min || it.amber > c.max) errs.push({ path: `/items/${k}`, code: 'invalid' });
      else if (c.direction === 'lower' ? it.green > it.amber : it.green < it.amber) errs.push({ path: `/items/${k}`, code: 'invalid_order' });
      else saved[k] = { enabled: it.enabled, green: it.green, amber: it.amber };
    }
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    setRag2State({ version: settingsState.rag2State.version + 1, saved, updated_at: new Date().toISOString() });
    return HttpResponse.json(rag2View(), tag(settingsState.rag2State.version));
  }),
  http.get(`${B}/settings/dashboard/progress-rag`, () => { const g = guard(); if (g) return g; return HttpResponse.json(ragView(), tag(settingsState.ragState.version)); }),
  http.put(`${B}/settings/dashboard/progress-rag`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.ragState.version); if (p) return p;
    const b = (await request.json()) as { items?: Record<string, { enabled?: unknown; green?: unknown; amber?: unknown }>; reason?: string };
    const errs: { path: string; code: string }[] = [];
    const saved: typeof settingsState.ragState.saved = {};
    for (const c of RAG_CAT) {
      const it = b.items?.[c.code];
      if (!it || typeof it.enabled !== 'boolean' || typeof it.green !== 'number' || typeof it.amber !== 'number') { errs.push({ path: `/items/${c.code}`, code: 'required' }); continue; }
      if (it.green < c.min || it.green > c.max || it.amber < c.min || it.amber > c.max) errs.push({ path: `/items/${c.code}`, code: 'invalid' });
      else if (it.green < it.amber) errs.push({ path: `/items/${c.code}`, code: 'invalid_order' });
      else saved[c.code] = { enabled: it.enabled, green: it.green, amber: it.amber };
    }
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    setRagState({ version: settingsState.ragState.version + 1, saved, updated_at: new Date().toISOString() });
    return HttpResponse.json(ragView(), tag(settingsState.ragState.version));
  }),
  // ------------------------------------------------------------------ portfolio rollup (PMO-01, reusing #1938/#1945/#2488/#3488/#3096)
  http.get(`${B}/settings/dashboard/portfolio`, () => { const g = guard(); if (g) return g; return HttpResponse.json(portfolioSettingsView(), tag(settingsState.portfolioState.version)); }),
  http.put(`${B}/settings/dashboard/portfolio`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.portfolioState.version); if (p) return p;
    const b = (await request.json()) as { enabled?: boolean; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    setPortfolioState({ ...settingsState.portfolioState, version: settingsState.portfolioState.version + 1, enabled: b.enabled!, updated_at: new Date().toISOString() });
    return HttpResponse.json(portfolioSettingsView(), tag(settingsState.portfolioState.version));
  }),
  http.get(`${B}/settings/dashboard/portfolio-exceptions`, () => { const g = guard(); if (g) return g; return HttpResponse.json(exceptionSettingsView(), tag(settingsState.exceptionState.version)); }),
  http.put(`${B}/settings/dashboard/portfolio-exceptions`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.exceptionState.version); if (p) return p;
    const b = (await request.json()) as Record<string, unknown> & { reason?: string };
    const errs: { path: string; code: string }[] = [];
    const num = (k: string, lo: number, hi: number) => { if (typeof b[k] !== 'number' || (b[k] as number) < lo || (b[k] as number) > hi) errs.push({ path: `/${k}`, code: 'invalid' }); };
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    num('spi_threshold', 0.5, 1); num('lag_pp_threshold', 0, 100); num('site_lag_pp_threshold', 0, 100);
    num('decision_window_days', 1, 90); num('max_items', 1, 50); num('freshness_warn_days', 0, 90); num('perf_p95_budget_ms', 50, 5000);
    if (b.ordering !== 'severity' && b.ordering !== 'next_date' && b.ordering !== 'lag') errs.push({ path: '/ordering', code: 'invalid' });
    if (typeof b.include_regions !== 'boolean') errs.push({ path: '/include_regions', code: 'required' });
    if (typeof b.include_unassigned !== 'boolean') errs.push({ path: '/include_unassigned', code: 'required' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    setExceptionState({ ...settingsState.exceptionState, enabled: b.enabled as boolean, spi_threshold: b.spi_threshold as number, lag_pp_threshold: b.lag_pp_threshold as number, site_lag_pp_threshold: b.site_lag_pp_threshold as number, decision_window_days: b.decision_window_days as number, max_items: b.max_items as number, ordering: b.ordering as typeof settingsState.exceptionState.ordering, include_regions: b.include_regions as boolean, include_unassigned: b.include_unassigned as boolean, freshness_warn_days: b.freshness_warn_days as number, perf_p95_budget_ms: b.perf_p95_budget_ms as number, version: settingsState.exceptionState.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(exceptionSettingsView(), tag(settingsState.exceptionState.version));
  }),
  http.get(`${B}/settings/dashboard/portfolio-insight`, () => { const g = guard(); if (g) return g; return HttpResponse.json(insightView(), tag(settingsState.insightState.version)); }),
  http.put(`${B}/settings/dashboard/portfolio-insight`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.insightState.version); if (p) return p;
    const b = (await request.json()) as Record<string, unknown> & { reason?: string };
    if (typeof b.enabled !== 'boolean' || (b.reason ?? '').trim().length < 3) return fields({ path: '/enabled', code: 'required' });
    const settings = { ...b }; delete settings.reason;
    setInsightState({ settings: { ...settingsState.insightState.settings, ...settings } as typeof settingsState.insightState.settings, version: settingsState.insightState.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(insightView(), tag(settingsState.insightState.version));
  }),
  http.get(`${B}/portfolio/insight`, () => { const g = guard() ?? insightGate(); if (g) return g; return HttpResponse.json({ settings: settingsState.insightState.settings, stakeholder_engagements: [{ code: 'STK-1', title_en: 'Ministry', title_ar: 'الوزارة' }], benchmark_metrics: [{ code: 'BM-1', title_en: 'SPI', title_ar: null }], telecom_capabilities: [{ code: 'CAP-1', title_en: 'Radio access', title_ar: null }], site_coverage_profiles: [{ code: 'COV-1', title_en: 'Tripoli 4G', title_ar: null }], lesson_project_links: [{ code: 'LES-1', title_en: 'Early permits', title_ar: null }] }); }),
  http.get(`${B}/portfolio/insight/stakeholder-engagement`, () => { const g = guard() ?? insightGate(); if (g) return g; return HttpResponse.json({ overdue_actions: 1, by_sentiment: { supportive: 1 }, quadrants: { manage_closely: 1, keep_satisfied: 0, keep_informed: 0, monitor: 0 } }); }),
  http.get(`${B}/portfolio/insight/benchmark`, () => { const g = guard() ?? insightGate(); if (g) return g; return HttpResponse.json({ metric_code: 'spi', period: '2026-12', median: 0.9, best: 1, higher_is_better: true, rows: [] }); }),
  http.get(`${B}/portfolio/insight/capability-map`, () => { const g = guard() ?? insightGate(); if (g) return g; return HttpResponse.json({ target_maturity: 3, domains: [{ domain: 'radio_access', capabilities: 1, avg_maturity: 2, avg_target: 3, below_target: 1 }] }); }),
  http.get(`${B}/portfolio/insight/contractor-360`, () => { const g = guard() ?? insightGate(); if (g) return g; return HttpResponse.json({ contractors: [{ party_id: 'party-1', name: 'North Build', score: 86.7, issues_open: 1, snags_overdue: 0, contracts_active: 1 }] }); }),
  http.get(`${B}/portfolio/insight/coverage-layer`, () => { const g = guard() ?? insightGate(); if (g) return g; return HttpResponse.json({ layer: [{ site_code: 'BG105', name: 'Tripoli', name_ar: null, technology: '4G', status: 'on_air', radius_km: 5 }] }); }),
  http.get(`${B}/portfolio/insight/lessons`, () => { const g = guard() ?? insightGate(); if (g) return g; return HttpResponse.json({ project_ref: 'north', lessons: [] }); }),
  http.post(`${B}/portfolio/insight/:kind`, async ({ request }) => { const g = needAdmin() ?? insightGate(); if (g) return g; const b = (await request.json()) as { code?: string; title_en?: string; reason?: string }; if (!b.code || !b.title_en || (b.reason ?? '').trim().length < 3) return fields({ path: '/code', code: 'required' }); return HttpResponse.json({ id: 'insight-1', version: 1 }); }),
  http.get(`${B}/portfolio/rollup`, () => { const g = guard(); if (g) return g; if (!settingsState.portfolioState.enabled) return problem(404, 'not_found', 'The portfolio rollup is off.'); return HttpResponse.json(PMO_ROLLUP); }),
  http.get(`${B}/project-portfolios/rollup`, () => { const g = guard(); if (g) return g; return HttpResponse.json(PMO_PORTFOLIOS_ROLLUP); }),
  // ------------------------------------------------------------------ Multi Project (contract 0.15.7226)
  http.get(`${B}/projects`, () => { const g = guard(); if (g) return g; return HttpResponse.json(mpDirectory()); }),
  http.put(`${B}/projects/default`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { code?: string };
    if (!mpProjects.some((p) => p.code === b.code)) return fields({ path: '/code', code: 'invalid' });
    setMultiProject({ ...settingsState.multiProject, default_project_code: b.code as string });
    return HttpResponse.json(mpDirectory());
  }),
  http.get(`${B}/settings/multi-project`, () => { const g = guard(); if (g) return g; return HttpResponse.json(mpView(), tag(settingsState.multiProject.version)); }),
  http.put(`${B}/settings/multi-project`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.multiProject.version); if (p) return p;
    const b = (await request.json()) as Record<string, unknown>;
    const errs: { path: string; code: string }[] = [];
    for (const k of ['enabled', 'picker_after_login', 'switcher_visible', 'allow_cross_project_links', 'portfolio_readonly']) if (typeof b[k] !== 'boolean') errs.push({ path: `/${k}`, code: 'required' });
    if (typeof b.default_project_code !== 'string' || !mpProjects.some((x) => x.code === b.default_project_code)) errs.push({ path: '/default_project_code', code: 'invalid' });
    if (String(b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    setMultiProject({
      enabled: b.enabled as boolean, picker_after_login: b.picker_after_login as boolean, switcher_visible: b.switcher_visible as boolean,
      default_project_code: b.default_project_code as string, allow_cross_project_links: b.allow_cross_project_links as boolean,
      portfolio_readonly: b.portfolio_readonly as boolean, isolation: typeof b.isolation === 'boolean' ? b.isolation : settingsState.multiProject.isolation, version: settingsState.multiProject.version + 1, updated_at: new Date().toISOString(),
    });
    return HttpResponse.json(mpView(), tag(settingsState.multiProject.version));
  }),
  // ------------------------------------------------------------------ change log of the dashboard and goals settings (contract 0.15.433, settings review gap 6)
  http.get(`${B}/settings/change-log`, ({ request }) => {
    const g = guard(); if (g) return g;
    const scope = new URL(request.url).searchParams.get('scope');
    if (scope !== 'dashboard' && scope !== 'goals') return fields({ path: '/scope', code: 'invalid' });
    return HttpResponse.json({
      scope,
      items: [{ id: 2, at: '2026-11-27T10:00:00Z', action: scope === 'goals' ? 'goals_update' : 'dashboard_settings_update', setting: scope === 'goals' ? 'dashboard.goals' : 'dashboard.settings',
        reason: 'Quarterly review', actor: { id: '00000000-0000-0000-0000-000000000001', display_name: 'Admin', employee_id: '0001' }, changes: [{ field: 'target', before: 10, after: 12 }] }],
    });
  }),
  // ------------------------------------------------------------------ forecast window (contract 0.15.431, settings review gap 4)
  http.get(`${B}/settings/dashboard/forecast-window`, () => { const g = guard(); if (g) return g; return HttpResponse.json(fcView(), tag(settingsState.fcState.version)); }),
  http.put(`${B}/settings/dashboard/forecast-window`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.fcState.version); if (p) return p;
    const b = (await request.json()) as { weeks?: number; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (!Number.isInteger(b.weeks) || b.weeks! < 2 || b.weeks! > 12) errs.push({ path: '/weeks', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    setFcState({ ...settingsState.fcState, version: settingsState.fcState.version + 1, weeks: b.weeks!, updated_at: new Date().toISOString() });
    return HttpResponse.json(fcView(), tag(settingsState.fcState.version));
  }),
  // ------------------------------------------------------------------ default warranty months (contract 0.15.1366, GR-4)
  http.get(`${B}/settings/warranty-default-months`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...settingsState.wdmState }, tag(settingsState.wdmState.version)); }),
  http.put(`${B}/settings/warranty-default-months`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.wdmState.version); if (p) return p;
    const b = (await request.json()) as { rows?: WdmRow[]; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    const seen = new Set<string>();
    (b.rows ?? []).forEach((r, i) => {
      if (!Number.isInteger(r.months) || r.months < 1 || r.months > 240) errs.push({ path: `/rows/${i}/months`, code: 'invalid' });
      if (!r.contractor && !r.scope) errs.push({ path: `/rows/${i}`, code: 'invalid' });
      const k = `${r.contractor ?? ''}|${r.scope ?? ''}`;
      if (seen.has(k)) errs.push({ path: `/rows/${i}`, code: 'duplicate' });
      seen.add(k);
    });
    if (!Array.isArray(b.rows) || b.rows.length > 200) errs.push({ path: '/rows', code: 'invalid' });
    if (errs.length) return fields(...errs);
    setWdmState({ ...settingsState.wdmState, version: settingsState.wdmState.version + 1, rows: b.rows!, updated_at: new Date().toISOString() });
    return HttpResponse.json({ ...settingsState.wdmState }, tag(settingsState.wdmState.version));
  }),
  // ------------------------------------------------------------------ weather overlay (contract 0.15.2770, N-136)
  http.get(`${B}/settings/weather`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ...settingsState.wxState }, tag(settingsState.wxState.version)); }),
  http.put(`${B}/settings/weather`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.wxState.version); if (p) return p;
    const b = (await request.json()) as Partial<WxCfg> & { reason?: string };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'invalid' });
    if (b.provider !== 'open_meteo' && b.provider !== 'met_no') errs.push({ path: '/provider', code: 'invalid' });
    const range: Record<string, [number, number]> = { days: [1, 7], refresh_minutes: [60, 1440], rain_mm: [1, 500], wind_kmh: [10, 300], heat_c: [20, 60] };
    for (const [k, [lo, hi]] of Object.entries(range)) { const v = (b as Record<string, unknown>)[k]; if (!Number.isInteger(v) || (v as number) < lo || (v as number) > hi) errs.push({ path: `/${k}`, code: 'invalid' }); }
    if (errs.length) return fields(...errs);
    setWxState({ ...settingsState.wxState, enabled: b.enabled!, provider: b.provider!, days: b.days!, refresh_minutes: b.refresh_minutes!, rain_mm: b.rain_mm!, wind_kmh: b.wind_kmh!, heat_c: b.heat_c!, version: settingsState.wxState.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json({ ...settingsState.wxState }, tag(settingsState.wxState.version));
  }),
  http.get(`${B}/weather/forecast`, () => {
    const g = guard(); if (g) return g;
    const head = { enabled: settingsState.wxState.enabled, provider: settingsState.wxState.provider, days: settingsState.wxState.days, thresholds: { rain_mm: settingsState.wxState.rain_mm, wind_kmh: settingsState.wxState.wind_kmh, heat_c: settingsState.wxState.heat_c } };
    if (!settingsState.wxState.enabled) return HttpResponse.json({ ...head, sites: [] });
    const sites = Array.from({ length: SITE_COUNT }, (_, i) => ({ i, m: mapItem(i) })).filter((x) => x.m.overall_status !== 'cancelled' && x.m.has_coordinates)
      .map((x) => ({ site_id: x.m.id, provider: settingsState.wxState.provider, fetched_at: new Date().toISOString(), days: wxDays(x.i) }));
    return HttpResponse.json({ ...head, sites });
  }),
  http.get(`${B}/warranty-dlp/default-months`, ({ request }) => {
    const g = guard(); if (g) return g;
    const c = new URL(request.url).searchParams.get('contractor');
    const hit = c ? settingsState.wdmState.rows.find((r) => r.contractor === c && !r.scope) : undefined;
    return HttpResponse.json(hit ? { months: hit.months, source: 'contractor' } : { months: null, source: null });
  }),
  http.get(`${B}/settings/dashboard/site-health-weights`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...settingsState.shwState }, tag(settingsState.shwState.version)); }),
  http.put(`${B}/settings/dashboard/site-health-weights`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.shwState.version); if (p) return p;
    const b = (await request.json()) as Record<string, number | string>;
    const errs: { path: string; code: string }[] = [];
    for (const k of ['tasks', 'docs', 'snags', 'delay']) if (!Number.isInteger(b[k]) || (b[k] as number) < 0 || (b[k] as number) > 100) errs.push({ path: `/${k}`, code: 'invalid' });
    if (!errs.length && ['tasks', 'docs', 'snags', 'delay'].every((k) => b[k] === 0)) errs.push({ path: '/tasks', code: 'all_zero' });
    if (String(b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    setShwState({ ...settingsState.shwState, version: settingsState.shwState.version + 1, tasks: b.tasks as number, docs: b.docs as number, snags: b.snags as number, delay: b.delay as number, updated_at: new Date().toISOString() });
    return HttpResponse.json({ ...settingsState.shwState }, tag(settingsState.shwState.version));
  }),
  // ------------------------------------------------------------------ health index bands (contract 0.15.435, settings review gap 8)
  http.get(`${B}/settings/dashboard/health-bands`, () => { const g = guard(); if (g) return g; return HttpResponse.json(bandsView(), tag(settingsState.bandsState.version)); }),
  http.put(`${B}/settings/dashboard/health-bands`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.bandsState.version); if (p) return p;
    const b = (await request.json()) as { green?: number; amber?: number; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (!Number.isInteger(b.green) || b.green! < 1 || b.green! > 100) errs.push({ path: '/green', code: 'invalid' });
    if (!Number.isInteger(b.amber) || b.amber! < 0 || b.amber! > 99) errs.push({ path: '/amber', code: 'invalid' });
    if (!errs.length && b.green! <= b.amber!) errs.push({ path: '/green', code: 'invalid_order' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    setBandsState({ ...settingsState.bandsState, version: settingsState.bandsState.version + 1, green: b.green!, amber: b.amber!, updated_at: new Date().toISOString() });
    return HttpResponse.json(bandsView(), tag(settingsState.bandsState.version));
  }),
  // ------------------------------------------------------------------ goals (contract 0.15.160)
  http.get(`${B}/settings/goals`, () => { const g = guard(); if (g) return g; return HttpResponse.json(goalsView(), tag(settingsState.goalsState.version)); }),
  http.put(`${B}/settings/goals`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { goals: MockGoal[] };
    setGoalsState({ ...settingsState.goalsState, version: settingsState.goalsState.version + 1, goals: b.goals, updated_at: new Date().toISOString() });
    return HttpResponse.json(goalsView(), tag(settingsState.goalsState.version));
  }),
  http.get(`${B}/goals/progress`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ goals: goalsProgress() }); }),
  // ------------------------------------------------------------------ calendar
  http.get(`${B}/settings/holidays`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url).searchParams, year = u.get('year'), tent = u.get('tentative');
    const items = C().holidays.filter((h) => (!year || h.date.startsWith(year)) && (tent === null || h.tentative === (tent === 'true'))).sort((a, b) => a.date.localeCompare(b.date));
    return HttpResponse.json({ items, summary: summary() });
  }),
  http.get(`${B}/settings/calendars`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [{ id: uid('1001'), code: 'LY', name: 'Libya', weekend_days: C().weekend.days, is_default: true, holidays: C().holidays.map((h) => ({ date: h.date, name: h.name_en })), holiday_table_empty: false }] }); }),
  http.post(`${B}/settings/holidays`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ date?: string; name_en?: string; kind?: string; tentative?: boolean; name_ar?: string; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date ?? '')) errs.push({ path: '/date', code: 'required' });
    if ((b.name_en ?? '').trim().length < 2) errs.push({ path: '/name_en', code: 'min_length' });
    if (b.kind !== 'national' && b.kind !== 'religious') errs.push({ path: '/kind', code: 'required' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (C().holidays.some((h) => h.date === b.date)) return problem(409, 'duplicate', 'A holiday exists on this date', { errors: [{ path: '/date', code: 'duplicate' }] });
    const h = { id: crypto.randomUUID(), calendar_code: 'LY', date: b.date!, name_en: b.name_en!.trim(), name_ar: b.name_ar ?? null, kind: b.kind as 'national', tentative: !!b.tentative, confirmed_at: null, confirmed_by: null, version: 1 } as Holiday;
    C().holidays.push(h); save();
    return HttpResponse.json({ holiday: h, affected_open_tasks: 12, recalculation_job_id: null }, { status: 201 });
  }),
  http.post(`${B}/settings/holidays/import`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const form = await request.formData().catch(() => null);
    if (String(form?.get('reason') ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    const f = form?.get('file'); // checked by size, not name: jsdom files lose their name through undici
    if (!f || typeof f === 'string' || !f.size) return problem(422, 'template_rejected', 'Not an approved template', { reason: 'tpl_missing' } as never);
    const rows = (await f.text()).split(/\r?\n/).slice(1).map((l) => l.split(',')).filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c[0]) && !C().holidays.some((h) => h.date === c[0]));
    rows.forEach((c, i) => C().holidays.push({ id: crypto.randomUUID(), calendar_code: 'LY', date: c[0], name_en: c[1] ?? `Imported ${i}`, name_ar: c[2] ?? null, kind: c[3] === 'religious' ? 'religious' : 'national', tentative: c[4] === 'yes', confirmed_at: null, confirmed_by: null, version: 1 } as Holiday));
    save();
    return HttpResponse.json({ id: crypto.randomUUID(), template_id: 'TPL-HOLIDAYS', template_version: 1, status: 'applied', counts: { create: rows.length, update: 0, unchanged: 0, error: 0 }, affected_open_tasks: 12, version: 1 }, { status: 202 });
  }),
  http.patch(`${B}/settings/holidays/:id`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const h = C().holidays.find((x) => x.id === params.id); if (!h) return problem(404, 'not_found', 'Holiday not found');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, h.version); if (p) return p;
    const { reason, ...patch } = await body<Partial<Holiday> & { reason?: string }>(request);
    const r = reasonErr(reason); if (r) return r;
    if (patch.name_en !== undefined && patch.name_en.trim().length < 2) return fields({ path: '/name_en', code: 'min_length' });
    if (patch.date && C().holidays.some((x) => x.id !== h.id && x.date === patch.date)) return problem(409, 'duplicate', 'A holiday exists on this date', { errors: [{ path: '/date', code: 'duplicate' }] });
    Object.assign(h, patch, { version: h.version + 1 }); save();
    return changed(h);
  }),
  http.delete(`${B}/settings/holidays/:id`, ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const h = C().holidays.find((x) => x.id === params.id); if (!h) return problem(404, 'not_found', 'Holiday not found');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    if (!stepUpValid()) return stepUp();
    const r = reasonErr(new URL(request.url).searchParams.get('reason') ?? ''); if (r) return r;
    const p = ver(request, h.version); if (p) return p;
    C().holidays = C().holidays.filter((x) => x.id !== h.id); save();
    return changed(h);
  }),
  http.post(`${B}/settings/holidays/:id/confirm`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const h = C().holidays.find((x) => x.id === params.id); if (!h) return problem(404, 'not_found', 'Holiday not found');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, h.version); if (p) return p;
    const b = await body<{ date?: string; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!h.tentative) return problem(409, 'invalid_transition', 'Already confirmed');
    Object.assign(h, { tentative: false, date: b.date ?? h.date, confirmed_at: new Date().toISOString(), confirmed_by: me(), version: h.version + 1 }); save();
    return changed(h);
  }),
  // 0.14.2 (Q440): confirm or withdraw the official calendar
  // 0.15.849 (B-025): days before a tentative holiday that the daily job reminds the System Admins
  http.get(`${B}/settings/calendar/reminder-days`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ reminder_days: settingsState.reminderDays }); }),
  http.put(`${B}/settings/calendar/reminder-days`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reminder_days?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['reminder_days', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (!Number.isInteger(b.reminder_days) || (b.reminder_days as number) < 1 || (b.reminder_days as number) > 90) errs.push({ path: '/reminder_days', code: 'out_of_range' });
    if (errs.length) return fields(...errs);
    setReminderDays(b.reminder_days as number);
    return HttpResponse.json({ reminder_days: settingsState.reminderDays });
  }),
  // 0.15.3150 (ENG-28): the switch of the shared calendar engine
  http.get(`${B}/settings/calendar/engine`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...calEngine, can_edit: true }, tag(calEngine.version)); }),
  http.put(`${B}/settings/calendar/engine`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, calEngine.version); if (p) return p;
    const b = await body<{ enabled?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (errs.length) return fields(...errs);
    calEngine.enabled = b.enabled as boolean; calEngine.version += 1;
    return HttpResponse.json({ ...calEngine, can_edit: true }, tag(calEngine.version));
  }),
  http.get(`${B}/settings/calendar-confirmation`, () => { const g = guard(); if (g) return g; const j = confirmation(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/calendar-confirmation`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, CC().version); if (p) return p;
    const b = await body<{ confirmed?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['confirmed', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (typeof b.confirmed !== 'boolean') errs.push({ path: '/confirmed', code: 'required' });
    if (errs.length) return fields(...errs);
    if (CC().confirmed === b.confirmed) return problem(409, 'invalid_transition', b.confirmed ? 'The official calendar is already confirmed.' : 'The official calendar is not confirmed.');
    if (b.confirmed) {
      const bl = confirmation().blockers;
      if (bl.length) return fields(...bl.map((x) => ({ path: '/confirmed', code: x.code })));
    }
    Object.assign(CC(), { confirmed: b.confirmed as boolean, at: b.confirmed ? new Date().toISOString() : null, by: b.confirmed ? viewer()!.employee_id! : null, version: CC().version + 1 }); save();
    const j = confirmation();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.put(`${B}/settings/weekend-days`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ weekend_days?: number[]; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const d = b.weekend_days ?? [];
    if (!d.length || d.length > 6 || new Set(d).size !== d.length || d.some((x) => !int(x, 0, 6))) return fields({ path: '/weekend_days', code: 'invalid' });
    C().weekend = { days: [...d].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)), version: C().weekend.version + 1 }; save();
    return HttpResponse.json({ calendar_code: 'LY', weekend_days: C().weekend.days, affected_open_tasks: 12, version: C().weekend.version });
  }),

  // ------------------------------------------------------------------ 0.14.6: the background threshold of batches (Settings, Imports)
  http.get(`${B}/settings/imports`, () => { const g = guard(); if (g) return g; const j = importsView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/imports`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, IM().version); if (p) return p;
    const b = await body<{ async_rows?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['async_rows', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (typeof b.async_rows !== 'number' || !Number.isInteger(b.async_rows) || b.async_rows < 10 || b.async_rows > 500) errs.push({ path: '/async_rows', code: 'out_of_range' });
    if (errs.length) return fields(...errs);
    if (IM().async_rows === b.async_rows) return problem(409, 'invalid_transition', `The threshold is already ${String(b.async_rows)} rows.`);
    Object.assign(IM(), { async_rows: b.async_rows as number, version: IM().version + 1, updated_at: new Date().toISOString(), updated_by: viewer()!.employee_id! }); save();
    const j = importsView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.15.206: who sees the restricted financial summary of the dashboard
  http.get(`${B}/settings/dashboard-finance-readers`, () => { const g = guard(); if (g) return g; const j = financeReadersView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/dashboard-finance-readers`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; role_codes?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'role_codes', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    const codes = Array.isArray(b.role_codes) ? (b.role_codes as unknown[]).map(String) : null;
    if (!codes) errs.push({ path: '/role_codes', code: 'required' });
    else if (codes.some((c) => !FIN_ROLES.some((r) => r.code === c))) errs.push({ path: '/role_codes', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, finReaders.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const next = [...new Set(codes!)].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
    if (finReaders.enabled === b.enabled && JSON.stringify(finReaders.role_codes) === JSON.stringify(next)) return problem(409, 'invalid_transition', 'These are already the readers of the financial summary.');
    const v = viewer()!;
    Object.assign(finReaders, { enabled: b.enabled as boolean, role_codes: next, version: finReaders.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = financeReadersView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.15.345 (0432): duplicate rows in one file (Settings, Imports)
  http.get(`${B}/settings/duplicate-rows`, () => { const g = guard(); if (g) return g; return HttpResponse.json(dupRowsView(), tag(DR.version)); }),
  http.put(`${B}/settings/duplicate-rows`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, DR.version); if (p) return p;
    const b = await body<{ default?: string; registers?: Record<string, string>; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (b.default !== 'first' && b.default !== 'last') errs.push({ path: '/default', code: 'invalid' });
    Object.entries(b.registers ?? {}).forEach(([k, v]) => { if (v !== 'first' && v !== 'last') errs.push({ path: `/registers/${k}`, code: 'invalid' }); });
    if (errs.length) return fields(...errs);
    if (DR.default === b.default && JSON.stringify(DR.registers) === JSON.stringify(b.registers ?? {})) return problem(409, 'invalid_transition', 'These values are already set.');
    Object.assign(DR, { default: b.default as 'first' | 'last', registers: (b.registers ?? {}) as Record<string, 'first' | 'last'>, version: DR.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(dupRowsView(), tag(DR.version));
  }),

  // ------------------------------------------------------------------ 0.15.322: the upload policy of the imports (D49 part 3)
  http.get(`${B}/settings/imports/upload-policy`, () => { const g = guard(); if (g) return g; const j = policyView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/imports/upload-policy`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, policyView().version); if (p) return p;
    const b = await body<{ policy?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['policy', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (b.policy !== 'enforce' && b.policy !== 'accept_incomplete') errs.push({ path: '/policy', code: 'invalid' });
    if (errs.length) return fields(...errs);
    if (policyView().policy === b.policy) return problem(409, 'invalid_transition', `The upload policy is already ${String(b.policy)}.`);
    Object.assign(IM(), { upload_policy: b.policy as 'enforce' | 'accept_incomplete', policy_version: (IM().policy_version ?? 1) + 1, policy_updated_at: new Date().toISOString(), policy_updated_by: viewer()!.employee_id! }); save();
    const j = policyView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.15.931 (0931, DI-2): the thresholds of the match engine and a test of written names
  http.get(`${B}/settings/imports/excel-security`, () => { const g = guard(); if (g) return g; const j = excelSecView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/imports/excel-security`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, EXCEL_SEC.version); if (p) return p;
    const b = await body<Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    if (typeof b.reason !== 'string' || b.reason.trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    const value = { ...b }; delete value.reason;
    Object.assign(EXCEL_SEC, value, { version: EXCEL_SEC.version + 1, updated_at: new Date().toISOString() });
    const j = excelSecView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/settings/imports/match`, () => { const g = guard(); if (g) return g; return HttpResponse.json(matchView(), tag(MATCH.version)); }),
  http.put(`${B}/settings/imports/match`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, MATCH.version); if (p) return p;
    const b = await body<{ auto?: number; review?: number; gap?: number; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (!Number.isInteger(b.auto) || b.auto! < 50 || b.auto! > 100) errs.push({ path: '/auto', code: 'invalid' });
    if (!Number.isInteger(b.review) || b.review! < 10 || b.review! > (b.auto ?? 100)) errs.push({ path: '/review', code: 'invalid' });
    if (!Number.isInteger(b.gap) || b.gap! < 0 || b.gap! > 50) errs.push({ path: '/gap', code: 'invalid' });
    if (errs.length) return fields(...errs);
    Object.assign(MATCH, { auto: b.auto!, review: b.review!, gap: b.gap!, version: MATCH.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(matchView(), tag(MATCH.version));
  }),
  http.get(`${B}/settings/contractor-merge/preview`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const u = new URL(request.url);
    const keep = u.searchParams.get('keep') ?? '', duplicate = u.searchParams.get('duplicate') ?? '';
    const conflicts = keep.toLowerCase() === duplicate.toLowerCase() ? [{ code: 'same_contractor' }] : [];
    return HttpResponse.json({ ok: conflicts.length === 0, keep: { id: '00000000-0000-4000-8000-0000000000c1', name: keep, type: 'cw_contractor' }, duplicate: { id: '00000000-0000-4000-8000-0000000000c2', name: duplicate, type: 'cw_contractor' },
      moves: [{ table: 'external_teams', column: 'party_id', rows: 2 }, { table: 'task_instances', column: 'party_id', rows: 5 }], aliases: 1, conflicts });
  }),
  http.post(`${B}/settings/contractor-merge`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ keep?: string; duplicate?: string; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    return HttpResponse.json({ ok: true, keep: { id: '00000000-0000-4000-8000-0000000000c1', name: b.keep, type: 'cw_contractor' }, duplicate: { id: '00000000-0000-4000-8000-0000000000c2', name: b.duplicate, type: 'cw_contractor' }, moved: [], aliases: 1 });
  }),
  http.get(`${B}/settings/contractor-merge/log`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ items: [{ duplicate_id: '00000000-0000-4000-8000-0000000000c3', duplicate_name: 'Acme Telecom Ltd', keep_id: '00000000-0000-4000-8000-0000000000c1', keep_name: 'Acme Telecom', merged_at: '2026-11-20T10:00:00Z', merged_by: 'Admin' }] });
  }),
  http.get(`${B}/settings/imports/merge`, () => { const g = guard(); if (g) return g; return HttpResponse.json(mergeView(), tag(MERGE.version)); }),
  http.put(`${B}/settings/imports/merge`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, MERGE.version); if (p) return p;
    const b = await body<{ templates_owner?: boolean; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (typeof b.templates_owner !== 'boolean') errs.push({ path: '/templates_owner', code: 'required' });
    if (errs.length) return fields(...errs);
    Object.assign(MERGE, { templates_owner: b.templates_owner!, version: MERGE.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(mergeView(), tag(MERGE.version));
  }),
  http.get(`${B}/settings/site-merge/log`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ items: [{ duplicate_id: '00000000-0000-4000-8000-0000000000a1', duplicate_code: 'TRP-001-DUP', duplicate_name: 'Tripoli Central', keep_id: '00000000-0000-4000-8000-000000000001', keep_code: 'TRP-001', keep_name: 'Tripoli Central', merged_at: '2026-11-20T09:00:00Z', merged_by: 'Project Manager' }] });
  }),
  http.post(`${B}/settings/imports/match/test`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ kind?: string; values?: string[] }>(request);
    if (!['site', 'contractor', 'user'].includes(b.kind ?? '') || !Array.isArray(b.values) || !b.values.length || b.values.length > 50) return fields({ path: '/values', code: 'invalid' });
    const results = b.values.map((value) => {
      const n = value.trim().toLowerCase();
      const exact = n === 'trp-001';
      return { value, normalised: n, decision: exact ? 'match' as const : 'none' as const,
        candidates: exact ? [{ target_id: '00000000-0000-4000-8000-000000000001', code: 'TRP-001', label: 'Tripoli Central', score: 100, reason: 'code' as const }] : [] };
    });
    return HttpResponse.json({ thresholds: { auto: MATCH.auto, review: MATCH.review, gap: MATCH.gap }, results });
  }),

  // ------------------------------------------------------------------ 0.15.203 (P3): the notice of a new template version (Settings, Imports)
  http.get(`${B}/settings/template-change-notice`, () => { const g = guard(); if (g) return g; return HttpResponse.json(tplNoticeView(), tag(TN.version)); }),
  http.put(`${B}/settings/template-change-notice`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, TN.version); if (p) return p;
    const b = await body<{ enabled?: unknown; days?: unknown; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (typeof b.days !== 'number' || !Number.isInteger(b.days) || b.days < 1 || b.days > 365) errs.push({ path: '/days', code: 'out_of_range' });
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (errs.length) return fields(...errs);
    if (TN.enabled === b.enabled && TN.days === b.days) return problem(409, 'invalid_transition', 'These values are already set.');
    Object.assign(TN, { enabled: b.enabled as boolean, days: b.days as number, version: TN.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(tplNoticeView(), tag(TN.version));
  }),


  // ------------------------------------------------------------------ 0.15.10860: Settings, Client Setup (client branding + trial period)
  http.get(`${B}/settings/client-setup`, () => { const g = guard(); if (g) return g; const j = clientSetupView(); return HttpResponse.json(j, tag(j.branding.version + j.trial.version)); }),
  http.put(`${B}/settings/client-setup/branding`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (b.enabled === true && String(b.client_name ?? '').trim().length < 2) errs.push({ path: '/client_name', code: 'invalid' });
    for (const k of ['primary_color', 'accent_color']) if (b[k] && !/^#[0-9a-fA-F]{6}$/.test(String(b[k]))) errs.push({ path: `/${k}`, code: 'invalid' });
    if (b.font_family !== undefined && !['default', 'arabic_first', 'system', 'serif'].includes(String(b.font_family))) errs.push({ path: '/font_family', code: 'invalid' });
    if (b.default_theme !== undefined && !['user', 'light', 'dark', 'system'].includes(String(b.default_theme))) errs.push({ path: '/default_theme', code: 'invalid' });
    if (String(b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, clientBranding.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const value: Record<string, unknown> = { font_family: 'default', default_theme: 'user', ...b }; delete value.reason;
    const cur = { ...clientBranding } as Record<string, unknown>; delete cur.version; delete cur.updated_at; delete cur.updated_by;
    const canon = (o: Record<string, unknown>) => JSON.stringify(Object.fromEntries(Object.entries(o).sort(([a], [b2]) => a.localeCompare(b2))));
    if (canon(cur) === canon(value)) return problem(409, 'invalid_transition', 'These are already the client branding settings.');
    Object.assign(clientBranding, value, { version: clientBranding.version + 1, updated_at: new Date().toISOString() });
    const j = clientSetupView(); return HttpResponse.json(j, tag(j.branding.version));
  }),
  http.put(`${B}/settings/client-setup/trial`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (typeof b.duration_days !== 'number' || b.duration_days < 1 || b.duration_days > 365) errs.push({ path: '/duration_days', code: 'invalid' });
    if (String(b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, clientTrial.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const value = { ...b }; delete value.reason;
    if (value.enabled === true && !value.started_at) value.started_at = clientTrial.started_at ?? new Date().toISOString();
    Object.assign(clientTrial, value, { version: clientTrial.version + 1, updated_at: new Date().toISOString() });
    const j = clientSetupView(); return HttpResponse.json(j, tag(j.trial.version));
  }),

  http.get(`${B}/settings/client-setup/footer`, () => { const g = needAdmin(); if (g) return g; const j = systemFooterView(); return HttpResponse.json(j, tag(j.version)); }),
  http.get(`${B}/health`, () => HttpResponse.json({ status: 'ok', checks: { database: 'ok', migrations: 'ok', storage: 'ok', mail: 'ok', integrity: 'ok', jobs: 'ok', pdf: 'ok' } })),
  http.put(`${B}/settings/client-setup/footer`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    const known = ['responsible_entity_en','responsible_entity_ar','contact_email','contact_url','jurisdiction_en','jurisdiction_ar','effective_date','show_on_login','show_in_settings','show_in_reports','links','reason'];
    for (const k of Object.keys(b)) if (!known.includes(k)) errs.push({ path: `/${k}`, code: 'unknown_field' });
    if (b.contact_email && !isFooterContactEmail(String(b.contact_email))) errs.push({ path: '/contact_email', code: 'invalid' });
    if (b.contact_url && !/^https:\/\/\S+$/.test(String(b.contact_url))) errs.push({ path: '/contact_url', code: 'invalid' });
    const links = (b.links ?? {}) as Record<string, Record<string, unknown>>;
    for (const k of FOOTER_KEYS) {
      const link = links[k];
      if (!link || typeof link.visible !== 'boolean') errs.push({ path: `/links/${k}/visible`, code: 'required' });
      else if (link.url && !/^https:\/\/\S+$/.test(String(link.url))) errs.push({ path: `/links/${k}/url`, code: 'invalid' });
    }
    if (String(b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, systemFooter.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const value = { ...b } as Record<string, unknown>; delete value.reason;
    const cur = { ...systemFooter } as Record<string, unknown>; delete cur.version; delete cur.updated_at; delete cur.updated_by;
    if (JSON.stringify(cur) === JSON.stringify(value)) return problem(409, 'invalid_transition', 'These are already the system footer settings.');
    Object.assign(systemFooter, value, { version: systemFooter.version + 1, updated_at: new Date().toISOString() });
    const j = systemFooterView(); return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/ui/public/system-footer`, () => { const j = systemFooterView(true); return HttpResponse.json(j, tag(j.version)); }),
  http.get(`${B}/settings/client-setup/trial/status`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...clientTrial, ...trialDerived() }); }),
  http.get(`${B}/ui/public/client-branding`, () => {
    if (!clientBranding.enabled || !clientBranding.show_on_login) return HttpResponse.json({ enabled: false, version: clientBranding.version }, tag(clientBranding.version));
    const { version, ...rest } = clientBranding;
    const restRec = rest as Record<string, unknown>; delete restRec.updated_at; delete restRec.updated_by;
    const logoAsset = identity().logo;
    const logo = clientBranding.show_on_login && logoAsset?.enabled && logoAsset.show_on_login ? { version: logoAsset.version, mime: logoAsset.mime } : null;
    return HttpResponse.json({ ...rest, logo, version }, tag(version));
  }),

  // ------------------------------------------------------------------ 0.15.41: Settings, Identity & themes (the organization default UI design)
  http.get(`${B}/settings/identity`, () => { const g = guard(); if (g) return g; const j = identityView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/identity`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ default_brand?: unknown; allow_user_choice?: unknown; defaults?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['default_brand', 'allow_user_choice', 'defaults', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (!isBrand(b.default_brand)) errs.push({ path: '/default_brand', code: 'invalid' });
    if (typeof b.allow_user_choice !== 'boolean') errs.push({ path: '/allow_user_choice', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (b.defaults !== undefined) {
      const d = b.defaults;
      if (d === null || typeof d !== 'object' || Array.isArray(d)) errs.push({ path: '/defaults', code: 'invalid' });
      else for (const [k, v] of Object.entries(d)) {
        const opts = (APPEARANCE_OPTIONS as Record<string, readonly string[]>)[k];
        if (!opts || typeof v !== 'string' || !opts.includes(v)) { errs.push({ path: '/defaults', code: 'invalid' }); break; }
      }
    }
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, identity().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const nextDefaults = (b.defaults as Record<string, string> | undefined) ?? identity().defaults;
    if (identity().default_brand === b.default_brand && identity().allow_user_choice === b.allow_user_choice && JSON.stringify(nextDefaults) === JSON.stringify(identity().defaults)) return problem(409, 'invalid_transition', 'These are already the identity settings.');
    const v = viewer()!;
    Object.assign(identity(), { default_brand: b.default_brand, allow_user_choice: b.allow_user_choice, defaults: nextDefaults, version: identity().version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } }); save();
    const j = identityView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.15.1661: the AI connection (Settings > AI), access off by default (no read, no write); a provider key is write-only; the calls page is the per-use audit
  http.get(`${B}/settings/ai`, () => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (!isAdmin()) return HttpResponse.json({ enabled: c.access !== 'off', access: c.access, features: c.features, can_edit: false });
    const j = { ...c, enabled: c.access !== 'off', can_edit: true, usage: { today: aiCalls().length, mine_today: aiCalls().length }, semantic: { settings: { sources: aiSemantic().sources, embedding_dim: aiSemantic().embedding_dim, chunk_chars: aiSemantic().chunk_chars, chunk_overlap: aiSemantic().chunk_overlap, max_candidates: aiSemantic().max_candidates }, version: aiSemantic().version, sources: aiSemanticState() }, visual: { settings: aiVisual().settings, version: aiVisual().version, counts: {} } };
    return HttpResponse.json(j, tag(c.version));
  }),
  http.put(`${B}/settings/ai`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown> & { reason?: string; features?: Record<string, unknown>; providers?: Record<string, Record<string, unknown>> }>(request);
    const known = ['access', 'provider', 'providers', 'external_allowed', 'fallback', 'features', 'per_user_daily', 'global_daily', 'keep_text', 'redact', 'retention_days', 'memory', 'ask', 'governance', 'reason'];
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !known.includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    const FEATS = ['draft_text', 'summarize', 'nl_search', 'data_quality', 'doc_reading', 'doc_pdf', 'ask', 'ask_memory', 'semantic_index', 'visual_inspection', 'report_summary', 'report_anomaly', 'report_variance', 'report_nl_query'];
    const provBad = (kind: string, p: Record<string, unknown> | undefined) => !p || typeof p !== 'object' || Object.keys(p).some((k) => !['endpoint_url', 'models', 'default_model', 'timeout_ms', 'embeddings_model'].includes(k))
      || typeof p.endpoint_url !== 'string' || String(p.endpoint_url).length > 200
      || (String(p.endpoint_url) !== '' && !/^https?:\/\/\S+$/.test(String(p.endpoint_url)))
      || (kind === 'external' && String(p.endpoint_url) !== '' && !String(p.endpoint_url).startsWith('https://'))
      || !Array.isArray(p.models) || p.models.length > 20 || p.models.some((m) => typeof m !== 'string' || (m as string).length < 1 || (m as string).length > 120)
      || typeof p.default_model !== 'string' || (String(p.default_model) !== '' && !(p.models as string[]).includes(String(p.default_model)))
      || typeof p.embeddings_model !== 'string' || (p.embeddings_model as string).length > 120
      || typeof p.timeout_ms !== 'number' || p.timeout_ms < 3000 || p.timeout_ms > 120000;
    if (!['off', 'read', 'read_write'].includes(String(b.access)) || !['local', 'external'].includes(String(b.provider))
      || !b.providers || typeof b.providers !== 'object' || Object.keys(b.providers).some((k) => !['local', 'external'].includes(k))
      || provBad('local', b.providers?.local) || provBad('external', b.providers?.external)
      || typeof b.external_allowed !== 'boolean' || typeof b.fallback !== 'boolean'
      || !b.features || typeof b.features !== 'object' || Object.keys(b.features).some((k) => !FEATS.includes(k)) || Object.values(b.features).some((v) => typeof v !== 'boolean')
      || typeof b.per_user_daily !== 'number' || b.per_user_daily < 1 || b.per_user_daily > 1000
      || typeof b.global_daily !== 'number' || b.global_daily < 1 || b.global_daily > 100000
      || typeof b.keep_text !== 'boolean'
      || !Array.isArray(b.redact) || b.redact.length > 50 || b.redact.some((r) => typeof r !== 'string' || (r as string).length < 1 || (r as string).length > 100)
      || typeof b.retention_days !== 'number' || b.retention_days < 7 || b.retention_days > 3650) errs.push({ path: '/config', code: 'invalid' });
    if (b.features?.doc_pdf === true && b.features?.doc_reading !== true) errs.push({ path: '/features/doc_pdf', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, aiConfig().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const cur = aiConfig();
    const next = { access: b.access, provider: b.provider, providers: b.providers, external_allowed: b.external_allowed, fallback: b.fallback, features: b.features, per_user_daily: b.per_user_daily, global_daily: b.global_daily, keep_text: b.keep_text, redact: b.redact, retention_days: b.retention_days, memory: (b as { memory?: unknown }).memory ?? cur.memory, ask: b.ask ?? cur.ask, governance: b.governance ?? cur.governance };
    if (JSON.stringify(next) === JSON.stringify({ access: cur.access, provider: cur.provider, providers: cur.providers, external_allowed: cur.external_allowed, fallback: cur.fallback, features: cur.features, per_user_daily: cur.per_user_daily, global_daily: cur.global_daily, keep_text: cur.keep_text, redact: cur.redact, retention_days: cur.retention_days, memory: cur.memory, ask: cur.ask, governance: cur.governance })) return problem(409, 'invalid_transition', 'This is already the AI configuration.');
    const v = viewer()!;
    Object.assign(cur, next, { version: cur.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id ?? null } });
    save();
    const j = { ...cur, enabled: cur.access !== 'off', can_edit: true, usage: { today: aiCalls().length, mine_today: aiCalls().length } };
    return HttpResponse.json(j, tag(j.version));
  }),
  http.put(`${B}/settings/ai/semantic`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ sources?: Record<string, unknown>; embedding_dim?: number; chunk_chars?: number; chunk_overlap?: number; max_candidates?: number; reason?: string }>(request);
    const KINDS = ['documents', 'messages', 'mail', 'calendar', 'dashboards'];
    const errs: { path: string; code: string }[] = [];
    if (!b.sources || typeof b.sources !== 'object' || Object.keys(b.sources).some((k) => !KINDS.includes(k)) || Object.values(b.sources).some((v) => typeof v !== 'boolean')
      || typeof b.embedding_dim !== 'number' || b.embedding_dim < 384 || b.embedding_dim > 3072
      || typeof b.chunk_chars !== 'number' || b.chunk_chars < 500 || b.chunk_chars > 4000
      || typeof b.chunk_overlap !== 'number' || b.chunk_overlap < 0 || b.chunk_overlap > 400 || b.chunk_overlap >= b.chunk_chars
      || typeof b.max_candidates !== 'number' || b.max_candidates < 1 || b.max_candidates > 100) errs.push({ path: '/semantic', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, aiSemantic().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const cur = aiSemantic();
    const next = { sources: b.sources, embedding_dim: b.embedding_dim, chunk_chars: b.chunk_chars, chunk_overlap: b.chunk_overlap, max_candidates: b.max_candidates };
    if (JSON.stringify(next) === JSON.stringify({ sources: cur.sources, embedding_dim: cur.embedding_dim, chunk_chars: cur.chunk_chars, chunk_overlap: cur.chunk_overlap, max_candidates: cur.max_candidates })) return problem(409, 'invalid_transition', 'This is already the semantic configuration.');
    const reindex = cur.embedding_dim !== b.embedding_dim;
    const v = viewer()!;
    Object.assign(cur, next, { version: cur.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id ?? null } });
    save();
    return HttpResponse.json({ settings: { sources: cur.sources, embedding_dim: cur.embedding_dim, chunk_chars: cur.chunk_chars, chunk_overlap: cur.chunk_overlap, max_candidates: cur.max_candidates }, version: cur.version, sources: aiSemanticState(), reindex_required: reindex }, tag(cur.version));
  }),
  http.put(`${B}/settings/ai/visual`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown> & { reason?: string }>(request);
    const { reason, ...settings } = b;
    if (!Array.isArray(settings.scope_kinds) || !settings.scope_kinds.length || typeof settings.max_images !== 'number' || settings.max_images < 1 || settings.max_images > 4) return fields({ path: '/visual', code: 'invalid' });
    if ((reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, aiVisual().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (JSON.stringify(settings) === JSON.stringify(aiVisual().settings)) return problem(409, 'invalid_transition', 'This is already the visual configuration.');
    aiVisual().settings = settings; aiVisual().version += 1; save();
    return HttpResponse.json({ settings: aiVisual().settings, version: aiVisual().version, counts: {} }, tag(aiVisual().version));
  }),
  http.post(`${B}/ai/visual-inspection`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off' || !(c.features as Record<string, boolean>).visual_inspection) return problem(403, 'forbidden', 'Visual inspection is off.');
    const b = await body<{ checklist?: { code: string; label: string; expected?: string }[]; images?: { filename: string }[]; site_id?: string; task_id?: string; document_file_id?: string; kcp_code?: string; quality_ref?: string; region_id?: number }>(request);
    if (!b.checklist?.length || !b.images?.length) return problem(422, 'validation_failed', 'A checklist and at least one image are needed.');
    const now = new Date().toISOString();
    const row: Record<string, unknown> = { id: `b1000000-0000-4000-8000-${String(aiVisualRows().length + 1).padStart(12, '0')}`, status: 'draft', region_id: b.region_id ?? 5,
      site_id: b.site_id ?? null, task_id: b.task_id ?? null, slot_id: null, document_file_id: b.document_file_id ?? null,
      quality_ref: b.quality_ref ?? null, kcp_code: b.kcp_code ?? null, site_code: null, task_code: null, photo_name: null,
      checklist: b.checklist, summary: 'Mock visual draft for human review.', overall_confidence: 0.8, low_confidence: [],
      findings: b.checklist.map((x) => ({ code: x.code, status: 'unclear', confidence: 0.8, evidence: 'mock evidence', note: 'reviewer to confirm' })),
      diff: b.checklist.map((x) => ({ code: x.code, label: x.label, expected: x.expected ?? null, observed: 'unclear', confidence: 0.8, evidence: 'mock evidence' })),
      sources: b.images.map((i) => ({ entity: 'upload', id: i.filename, display: i.filename })),
      human_decision_required: true, auto_accepted: false, created_at: now, expires_at: now };
    aiVisualRows().push(row); save();
    return HttpResponse.json(row);
  }),
  http.get(`${B}/ai/visual-inspection`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [...aiVisualRows()].reverse() }); }),
  http.get(`${B}/ai/visual-inspection/stats`, () => { const g = guard(); if (g) return g; const rows = aiVisualRows(); return HttpResponse.json({ counts: { draft: rows.filter((r) => r.status === 'draft').length }, pending: rows.filter((r) => r.status === 'draft' || r.status === 'requested').length, avg_confidence: rows.length ? 0.8 : null, cost_today: 0, by_site: [], auto_accepted: false }); }),
  http.post(`${B}/ai/visual-inspection/:id/decision`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const b = await body<{ decision?: string; reason?: string }>(request);
    const row = aiVisualRows().find((r) => r.id === params.id);
    if (!row) return problem(404, 'not_found', 'Not found');
    if (row.status !== 'draft') return problem(409, 'invalid_transition', 'Only a draft can be decided.');
    if (b.decision === 'rejected' && (b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    row.status = b.decision; row.human_decision_required = false; save();
    return HttpResponse.json(row);
  }),
  http.put(`${B}/settings/ai/key`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ provider?: string; key?: string; reason?: string }>(request);
    if (!['local', 'external'].includes(String(b.provider))) return fields({ path: '/provider', code: 'invalid' });
    if (typeof b.key !== 'string' || b.key.length < 8 || b.key.length > 500) return fields({ path: '/key', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    const cur = aiConfig();
    Object.assign(cur, { has_key: { ...cur.has_key, [String(b.provider)]: true }, updated_at: new Date().toISOString() });
    save();
    const j = { ...cur, enabled: cur.access !== 'off', can_edit: true, usage: { today: aiCalls().length, mine_today: aiCalls().length } };
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/settings/ai/calls`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ items: [...aiCalls()].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 200) });
  }),

  // ------------------------------------------------------------------ 0.15.2020: the AI write side (off by default; the model proposes, the asker approves, the existing doors run it as that person).
  ...(() => {
    const SC = ['draft_records', 'comments', 'status_moves', 'documents'];
    type WReq = { id: string; scope: string; kind: string; status: string; approval_required: boolean; target: Record<string, unknown>; payload: Record<string, unknown>; dry_run: Record<string, unknown>; client_id: string; created_at: string; error_code: string | null; second_approved?: boolean; owner?: string };
    type WState = { cfg: { enabled: boolean; scopes: Record<string, { enabled: boolean; approval_required: boolean }>; per_user_daily_writes: number; global_daily_writes: number; second_approver?: boolean }; keys: Record<string, boolean>; reqs: WReq[] };
    const st = (): WState => {
      const c = aiConfig() as unknown as { aiWrite?: WState };
      return (c.aiWrite ??= { cfg: { enabled: false, scopes: Object.fromEntries(SC.map((k) => [k, { enabled: false, approval_required: true }])), per_user_daily_writes: 20, global_daily_writes: 500 }, keys: {}, reqs: [] });
    };
    const view = () => {
      const c = aiConfig(), w = st();
      const usable = c.access === 'read_write' && w.cfg.enabled;
      const scopes = Object.fromEntries(SC.map((k) => [k, usable && w.cfg.scopes[k]!.enabled && !!w.keys[k]]));
      const j: Record<string, unknown> = { can_write: usable && isAdmin(), scopes, can_edit: isAdmin(), second_approver: w.cfg.second_approver === true };
      if (isAdmin()) Object.assign(j, { write: w.cfg, access: c.access, version: c.version, has_key: w.keys, usage: { today: w.reqs.length, mine_today: w.reqs.length } });
      return j;
    };
    return [
      http.get(`${B}/ai/write`, () => { const g = guard(); if (g) return g; return HttpResponse.json(view(), tag(aiConfig().version)); }),
      http.put(`${B}/settings/ai/write`, async ({ request }) => {
        const g = needAdmin(); if (g) return g;
        const p = ver(request, aiConfig().version); if (p) return p;
        const b = await body<{ enabled?: unknown; scopes?: Record<string, { enabled?: unknown; approval_required?: unknown }>; per_user_daily_writes?: unknown; global_daily_writes?: unknown; second_approver?: unknown; emergency_stop?: unknown; reason?: string }>(request);
        const bad = typeof b.enabled !== 'boolean' || !b.scopes || SC.some((k) => typeof b.scopes![k]?.enabled !== 'boolean' || typeof b.scopes![k]?.approval_required !== 'boolean')
          || typeof b.per_user_daily_writes !== 'number' || b.per_user_daily_writes < 1 || b.per_user_daily_writes > 500 || typeof b.global_daily_writes !== 'number' || b.global_daily_writes < 1 || b.global_daily_writes > 50000;
        if (bad) return fields({ path: '/write', code: 'invalid' });
        if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
        if (!stepUpValid()) return stepUp();
        const w = st();
        w.cfg = { enabled: b.enabled as boolean, scopes: Object.fromEntries(SC.map((k) => [k, { enabled: b.scopes![k]!.enabled as boolean, approval_required: b.scopes![k]!.approval_required as boolean }])), per_user_daily_writes: b.per_user_daily_writes as number, global_daily_writes: b.global_daily_writes as number, second_approver: b.second_approver === true };
        aiConfig().version += 1; save();
        return HttpResponse.json(view(), tag(aiConfig().version));
      }),
      http.put(`${B}/settings/ai/write/key`, async ({ request }) => {
        const g = needAdmin(); if (g) return g;
        const b = await body<{ scope?: string; key?: string; reason?: string }>(request);
        if (!SC.includes(String(b.scope))) return fields({ path: '/scope', code: 'invalid' });
        if (typeof b.key !== 'string' || b.key.length < 8 || b.key.length > 500) return fields({ path: '/key', code: 'invalid' });
        if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
        if (!stepUpValid()) return stepUp();
        st().keys[String(b.scope)] = true; save();
        return HttpResponse.json(view());
      }),
      http.get(`${B}/ai/write/requests`, ({ request }) => {
        const g = guard(); if (g) return g;
        const pending = new URL(request.url).searchParams.get('pending') === '1';
        const items = st().reqs.filter((x) => (pending ? x.status === 'proposed' && !x.second_approved && x.owner === 'other' && st().cfg.second_approver === true : x.owner !== 'other'));
        return HttpResponse.json({ items: [...items].reverse() });
      }),
      http.post(`${B}/ai/write/requests/:id/second`, ({ params }) => {
        const g = guard(); if (g) return g;
        const r = st().reqs.find((x) => x.id === params.id);
        if (!r || r.owner !== 'other') return problem(404, 'not_found', 'Not found');
        if (!st().cfg.second_approver || r.status !== 'proposed' || r.second_approved) return problem(409, 'invalid_transition', 'Not possible now.');
        r.second_approved = true; save();
        return HttpResponse.json(r);
      }),
      http.post(`${B}/ai/write/qc`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json()) as { records?: unknown[] }; return HttpResponse.json({ enabled: true, decision: 'pass', findings: [], counts: { blocker: 0, warning: 0, note: 0 }, quarantined: [], auto_final_approval: false, human_decision_required: false, records_checked: b.records?.length ?? 0 }); }),
      http.post(`${B}/ai/write/preview`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json()) as { scope: string; proposal: unknown }; return HttpResponse.json({ executed: false, stored: false, scope: b.scope, proposal: b.proposal, dry_run: { records_affected: 1, diff: [] }, qc: { decision: 'pass' }, approval_required: true, auto_final_approval: false, rollback_plan: { requires_approval: true, executed: false } }); }),
      http.post(`${B}/ai/write/requests/:id/rollback-preview`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ id: params.id, executed: false, approval_required: true, rollback_plan: { requires_approval: true } }); }),
      http.post(`${B}/ai/write/propose`, async ({ request }) => {
        const g = guard(); if (g) return g;
        const b = await body<{ scope?: string; client_id?: string; instruction?: string; target?: Record<string, string> }>(request);
        const v = view() as { can_write: boolean; scopes: Record<string, boolean> };
        if (!SC.includes(String(b.scope)) || typeof b.client_id !== 'string' || b.client_id.length < 8 || (b.instruction ?? '').trim().length < 3) return fields({ path: '/instruction', code: 'invalid' });
        if (!v.can_write || !v.scopes[String(b.scope)]) return problem(409, 'invalid_transition', 'AI writing is switched off for this scope.');
        const w = st();
        const dup = w.reqs.find((r) => r.client_id === b.client_id); if (dup) return HttpResponse.json(dup, { status: 201 });
        const scope = String(b.scope);
        const r: WReq = { id: `00000000-0000-4000-8000-${String(w.reqs.length + 1).padStart(12, '0')}`, scope, kind: scope === 'comments' ? 'comment_task' : 'record_create', status: 'proposed', approval_required: scope === 'status_moves' || w.cfg.scopes[scope]!.approval_required,
          target: b.target ?? {}, payload: { text: b.instruction }, dry_run: { would: scope === 'comments' ? 'post this comment as you' : 'create a draft record', text: b.instruction }, client_id: b.client_id, created_at: new Date().toISOString(), error_code: null, second_approved: false };
        w.reqs.push(r);
        if (!r.approval_required) r.status = 'applied';
        save();
        return HttpResponse.json(r, { status: 201 });
      }),
      http.post(`${B}/ai/write/requests/:id/approve`, ({ params }) => {
        const g = guard(); if (g) return g;
        const r = st().reqs.find((x) => x.id === params.id); if (!r) return problem(404, 'not_found', 'Not found');
        if (r.status !== 'proposed') return problem(409, 'invalid_transition', 'This proposal is already settled.');
        if (st().cfg.second_approver && !r.second_approved) return problem(409, 'invalid_transition', 'A second approver is needed first.');
        r.status = 'applied'; save();
        return HttpResponse.json(r);
      }),
      http.post(`${B}/settings/ai/write/confirm`, () => { const g = guard(); if (g) return g; return HttpResponse.json(view(), tag(aiConfig().version)); }),
      http.post(`${B}/settings/ai/write/review`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json()) as { findings: string }; return HttpResponse.json({ id: 'mock-review', findings: b.findings }, { status: 201 }); }),
      http.get(`${B}/ai/write/plc-external/settings`, () => { const g = guard(); if (g) return g; const w = st() as unknown as { cfg: { plc_external?: unknown } }; return HttpResponse.json({ plc_external: w.cfg.plc_external ?? { enabled: false, connectors: [] }, read_only: true, external_write: false, training_allowed: false }); }),
      http.post(`${B}/ai/write/plc-external/assess`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json()) as { connector_key: string; source: string }; const w = st() as unknown as { cfg: { plc_external?: { enabled?: boolean; connectors?: { key: string; enabled: boolean; sources: Record<string, boolean> }[] } } }; const ext = w.cfg.plc_external; const conn = ext?.connectors?.find((x) => x.key === b.connector_key); if (!ext?.enabled || !conn?.enabled || conn.sources[b.source] !== true) return problem(422, 'validation_failed', 'PLC external read refused.'); return HttpResponse.json({ ok: true, executed: false, read_only: true, external_write: false, source_enabled: true, kill_switch_active: false, problems: [], egress: { ok: true, send: [], dropped: [], problems: [] }, facts: { state: 'unavailable', values: [], usable_count: 0 }, manual_fallback: true }); }),
      http.post(`${B}/ai/write/ops-plan`, async ({ request }) => { const g = guard(); if (g) return g; const b = (await request.json()) as { instruction: string }; return HttpResponse.json({ status: 'draft', executed: false, instruction: b.instruction, steps: [{ step: 1, kind: 'trigger', detail: 'manual start' }, { step: 2, kind: 'simulate', detail: 'dry-run' }, { step: 3, kind: 'approval', detail: 'named approver' }], simulation: { records_affected: 0, note: 'estimate only' }, loops: [], impact: { risk: 'low', approval_required: true }, activation: 'automation centre' }); }),
      http.post(`${B}/ai/write/requests/:id/reject`, ({ params }) => {
        const g = guard(); if (g) return g;
        const r = st().reqs.find((x) => x.id === params.id); if (!r) return problem(404, 'not_found', 'Not found');
        if (r.status !== 'proposed') return problem(409, 'invalid_transition', 'This proposal is already settled.');
        r.status = 'rejected'; save();
        return HttpResponse.json(r);
      }),
    ];
  })(),

  // ------------------------------------------------------------------ 0.15.1661+: POST /ai/draft-text (the draft feature: access read or read_write and the feature switch on; the answer cites the site it read)
  http.post(`${B}/ai/draft-text`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off' || !c.features.draft_text) return problem(403, 'forbidden', 'The draft feature is off.');
    const b = await body<{ site_id?: unknown; instruction?: unknown }>(request);
    const id = typeof b.site_id === 'string' ? b.site_id : '';
    const i = siteIndex(id);
    if (i < 0 || i >= SITE_COUNT) return problem(404, 'not_found', 'The site does not exist or is not visible to you.');
    const m = siteMeta(i);
    const text = `${m.code} ${m.name} is ${m.status.replace(/_/g, ' ')}. Progress is at stage ${m.p} of 10 in cluster ${m.cluster}.${typeof b.instruction === 'string' && b.instruction.trim() ? ' Note: ' + b.instruction.trim() : ''}`;
    const now = new Date().toISOString();
    const rec = { id: `a1000000-0000-4000-8000-${String(aiCalls().length + 1).padStart(12, '0')}`, feature: 'draft_text', provider: c.provider, model: c.providers[c.provider].default_model || 'mock-model', status: 'ok', error_code: null, request_bytes: text.length + 40, response_bytes: text.length, created_at: now, finished_at: now, user: null, prompt_text: null, response_text: c.keep_text ? text : null };
    aiCalls().push(rec);
    return HttpResponse.json({ id: rec.id, text, sources: [{ entity: 'site', id: m.id, display: `${m.code} ${m.name}` }] });
  }),
  // ------------------------------------------------------------------ POST /ai/doc-reading (one image in, fields out; the upload is the source)
  http.post(`${B}/ai/doc-reading`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off' || !c.features.doc_reading) return problem(403, 'forbidden', 'The document reading feature is off.');
    const b = await body<{ filename?: unknown; mime?: unknown; content_base64?: unknown }>(request);
    const filename = typeof b.filename === 'string' && b.filename.trim() ? b.filename.trim() : '';
    const isPdf = b.mime === 'application/pdf';
    if (isPdf && !c.features.doc_pdf) return problem(403, 'forbidden', 'This AI feature is switched off.');
    if (!filename || !['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(String(b.mime)) || typeof b.content_base64 !== 'string' || b.content_base64.length < 8 || b.content_base64.length > 14_000_000) return problem(422, 'validation_failed', 'A JPEG, PNG or WebP image, or a PDF of up to 10 MB, is needed.');
    const text = isPdf ? `number: DN-77 [${filename}, p.1]\npallets: 4 [${filename}, p.2]` : `number: DN-77\ndate: 2026-11-30\npallets: 4`;
    const now = new Date().toISOString();
    const rec = { id: `a1000000-0000-4000-8000-${String(aiCalls().length + 1).padStart(12, '0')}`, feature: isPdf ? 'doc_pdf' : 'doc_reading', provider: c.provider, model: c.providers[c.provider].default_model || 'mock-model', status: 'ok', error_code: null, request_bytes: b.content_base64.length, response_bytes: text.length, created_at: now, finished_at: now, user: null, prompt_text: null, response_text: c.keep_text ? text : null };
    aiCalls().push(rec);
    return HttpResponse.json({ id: rec.id, text, sources: isPdf ? [1, 2].map((n) => ({ entity: 'upload', id: `${filename}#${n}`, display: `${filename}, p.${n}` })) : [{ entity: 'upload', id: filename, display: filename }] });
  }),

  // ------------------------------------------------------------------ POST /ai/data-quality (the mock reports one canned duplicate pair of the visible sites)
  http.post(`${B}/ai/data-quality`, async () => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off' || !c.features.data_quality) return problem(403, 'forbidden', 'The data quality feature is off.');
    const m0 = siteMeta(0), m1 = siteMeta(1);
    const text = `Possible duplicate: ${m0.code} "${m0.name}" and ${m1.code} "${m1.name}" - confirm they are two different sites. ${siteMeta(2).code} has no coordinates - fill them from the survey.`;
    const now = new Date().toISOString();
    const rec = { id: `a1000000-0000-4000-8000-${String(aiCalls().length + 1).padStart(12, '0')}`, feature: 'data_quality', provider: c.provider, model: c.providers[c.provider].default_model || 'mock-model', status: 'ok', error_code: null, request_bytes: 120, response_bytes: text.length, created_at: now, finished_at: now, user: null, prompt_text: null, response_text: c.keep_text ? text : null };
    aiCalls().push(rec);
    return HttpResponse.json({ id: rec.id, text, sources: [m0, m1, siteMeta(2)].map((m) => ({ entity: 'site', id: m.id, display: `${m.code} ${m.name}` })) });
  }),

  // ------------------------------------------------------------------ POST /ai/search (natural-language search: the mock maps a few word shapes, the rest is a text search)
  http.post(`${B}/ai/search`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off' || !c.features.nl_search) return problem(403, 'forbidden', 'The search feature is off.');
    const b = await body<{ question?: unknown }>(request);
    const q0 = typeof b.question === 'string' ? b.question.trim() : '';
    if (!q0) return problem(422, 'validation_failed', 'The question is empty.');
    const lower = q0.toLowerCase();
    const filter = {
      overall_status: (/hold/.test(lower) ? 'on_hold' : /complete|done/.test(lower) ? 'completed' : /not started/.test(lower) ? 'not_started' : /progress/.test(lower) ? 'in_progress' : null) as string | null,
      region_id: null as number | null,
      overdue: /overdue|late/.test(lower) ? (true as const) : null,
      q: null as string | null,
    };
    const all = Array.from({ length: SITE_COUNT }, (_, i) => siteMeta(i)).filter((m) => !filter.overall_status || m.status === filter.overall_status);
    const sample = all.slice(0, 6);
    const text = `Filter: ${filter.overall_status ? 'status = ' + filter.overall_status.replace(/_/g, ' ') : 'all sites'}${filter.overdue ? ', with overdue open tasks' : ''}. ${all.length} sites match.`;
    const now = new Date().toISOString();
    const rec = { id: `a1000000-0000-4000-8000-${String(aiCalls().length + 1).padStart(12, '0')}`, feature: 'nl_search', provider: c.provider, model: c.providers[c.provider].default_model || 'mock-model', status: 'ok', error_code: null, request_bytes: q0.length + 40, response_bytes: text.length, created_at: now, finished_at: now, user: null, prompt_text: null, response_text: c.keep_text ? text : null };
    aiCalls().push(rec);
    return HttpResponse.json({ id: rec.id, text, filter, total: all.length, sources: sample.map((m) => ({ entity: 'site', id: m.id, display: `${m.code} ${m.name}` })) });
  }),

  // ------------------------------------------------------------------ POST /ai/summarize (the summarize feature: the task status of one site, cited)
  http.post(`${B}/ai/summarize`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off' || !c.features.summarize) return problem(403, 'forbidden', 'The summarize feature is off.');
    const b = await body<{ site_id?: unknown }>(request);
    const id = typeof b.site_id === 'string' ? b.site_id : '';
    const i = siteIndex(id);
    if (i < 0 || i >= SITE_COUNT) return problem(404, 'not_found', 'The site does not exist or is not visible to you.');
    const m = siteMeta(i);
    const text = `${m.code} ${m.name}: ${m.p} of 10 stages approved, status ${m.status.replace(/_/g, ' ')}.`;
    const now = new Date().toISOString();
    const rec = { id: `a1000000-0000-4000-8000-${String(aiCalls().length + 1).padStart(12, '0')}`, feature: 'summarize', provider: c.provider, model: c.providers[c.provider].default_model || 'mock-model', status: 'ok', error_code: null, request_bytes: 80, response_bytes: text.length, created_at: now, finished_at: now, user: null, prompt_text: null, response_text: c.keep_text ? text : null };
    aiCalls().push(rec);
    return HttpResponse.json({ id: rec.id, text, sources: [{ entity: 'site', id: m.id, display: `${m.code} ${m.name}` }] });
  }),

  // ------------------------------------------------------------------ GET /ai/records/:kind/:id (0.15.9586: the AI record reader; caller RLS, masked fields omitted, hidden record = 404)
  http.get(`${B}/ai/records/:kind/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off') return problem(403, 'action_forbidden', 'AI access is off.');
    const kind = String(params.kind);
    const id = String(params.id);
    if (!['register-record', 'task', 'document', 'company', 'warehouse-item'].includes(kind)) return problem(400, 'validation_failed', 'Unknown record kind.');
    const i = siteIndex(id);
    if (i < 0 || i >= SITE_COUNT) return problem(404, 'not_found', 'The resource does not exist or is not visible to you.');
    const m = siteMeta(i);
    return HttpResponse.json({ kind, id, display: `${m.code} ${m.name}`, fields: [{ code: 'site_code', value: m.code }, { code: 'name', value: m.name }, { code: 'status', value: m.status }] });
  }),

  // ------------------------------------------------------------------ POST /ai/records/list|open|aggregate (0.15.9587: the multi-record path over the reader, capped per call from Settings)
  http.post(`${B}/ai/records/list`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off') return problem(403, 'action_forbidden', 'AI access is off.');
    const b = (await request.json()) as { kind: string; q?: string; cursor?: number; limit?: number };
    const cap = 20;
    const all = Array.from({ length: SITE_COUNT }, (_, i) => ({ id: siteIdOf(i), display: `${siteMeta(i).code} ${siteMeta(i).name}` }))
      .filter((x) => !b.q || x.display.toLowerCase().includes(b.q.toLowerCase()));
    const take = Math.max(1, Math.min(b.limit ?? cap, cap));
    const skip = Math.max(0, b.cursor ?? 0);
    const items = all.slice(skip, skip + take);
    return HttpResponse.json({ kind: b.kind, items, total: all.length, next_cursor: skip + items.length < all.length ? skip + items.length : null, max_records: cap });
  }),
  http.post(`${B}/ai/records/open`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off') return problem(403, 'action_forbidden', 'AI access is off.');
    const b = (await request.json()) as { items: { kind: string; id: string }[] };
    const cap = 20;
    if (b.items.length > cap) return problem(422, 'validation_failed', `One call opens at most ${cap} records.`);
    const records = b.items
      .filter((it) => siteIndex(it.id) >= 0 && siteIndex(it.id) < SITE_COUNT)
      .map((it) => { const m = siteMeta(siteIndex(it.id)); return { kind: it.kind, id: it.id, display: `${m.code} ${m.name}`, fields: [{ code: 'site_code', value: m.code }, { code: 'name', value: m.name }] }; });
    return HttpResponse.json({ records, max_records: cap });
  }),
  http.post(`${B}/ai/records/aggregate`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off') return problem(403, 'action_forbidden', 'AI access is off.');
    const b = (await request.json()) as { kind: string; q?: string };
    const cap = 20;
    const all = Array.from({ length: SITE_COUNT }, (_, i) => `${siteMeta(i).code} ${siteMeta(i).name}`)
      .filter((x) => !b.q || x.toLowerCase().includes(b.q.toLowerCase()));
    return HttpResponse.json({ kind: b.kind, total: all.length, max_records: cap });
  }),

  // ------------------------------------------------------------------ POST /ai/ask (0.15.9588: the free-form ask over the reader; the answer cites the records read; audited ai_calls)
  http.post(`${B}/ai/ask`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off') return problem(403, 'action_forbidden', 'AI access is off.');
    if (!(c as { features?: Record<string, boolean> }).features?.ask) return problem(403, 'action_forbidden', 'This AI feature is switched off.');
    const b = (await request.json()) as { question: string; records?: { kind: string; id: string }[]; session_id?: string; context?: Record<string, unknown>; clarification_answer?: string };
    const cap = 20;
    if (b.records && b.records.length > cap) return problem(422, 'validation_failed', `One call reads at most ${cap} records.`);
    let session: AiAskSessionRec | undefined;
    if (b.session_id) {
      if (!(c as { features?: Record<string, boolean> }).features?.ask_memory) return problem(403, 'action_forbidden', 'This AI feature is switched off.');
      session = aiAskSessions().find((s) => s.id === b.session_id && s.expires_at > new Date().toISOString());
      if (!session) return problem(404, 'not_found', 'No such session.');
    }
    const state: Record<string, unknown> = { ...(session?.state ?? {}), ...(b.context ? { context: b.context } : {}), ...(b.clarification_answer ? { clarification_answer: b.clarification_answer } : {}) };
    if (!b.clarification_answer && /(fix|correct)/i.test(b.question) && /(number|value)/i.test(b.question)) {
      const clarification = { code: 'ambiguous_correction', question_en: 'Do you mean correcting the report definition, or the source data itself?', question_ar: 'هل تقصد تصحيح تعريف التقرير أم البيانات المصدر نفسها؟', options: [
        { id: 'report_definition', label_en: 'Report definition', label_ar: 'تعريف التقرير', effect_en: 'No data changes.', effect_ar: 'لا تتغير أي بيانات.' },
        { id: 'source_data', label_en: 'Source data', label_ar: 'البيانات المصدر', effect_en: 'Only a proposal is prepared.', effect_ar: 'يُجهَّز مقترح فقط.' } ] };
      if (session) { session.state = state; save(); }
      return HttpResponse.json({ id: null, text: clarification.question_en, sources: [], bundle: { version: 1, request_id: null, execution_status: 'needs_clarification', answer: clarification.question_en, table: { columns: [], rows: [], truncated: false }, chart: { type: 'bar', title_en: 'Records read by kind', title_ar: 'السجلات المقروءة حسب النوع', series: [] }, citations: [], plan: { intent: 'clarify', entities: [], filters: {}, period: null, grain: 'record', limit: 0, records_read: 0, semantic: false, as_of: new Date().toISOString() }, qc_warnings: [], clarification, proposed_actions: [], state } });
    }
    const sources = (b.records ?? [])
      .filter((it) => siteIndex(it.id) >= 0 && siteIndex(it.id) < SITE_COUNT)
      .map((it) => { const m = siteMeta(siteIndex(it.id)); return { entity: it.kind, id: it.id, display: `${m.code} ${m.name}` }; });
    const now = new Date().toISOString();
    const text = sources.length ? 'From the records: all in order.' : 'General wording, no records used.';
    const rec = { id: `a1000000-0000-4000-8000-${String(aiCalls().length + 1).padStart(12, '0')}`, feature: 'ask', provider: c.provider, model: c.providers[c.provider].default_model || 'mock-model', status: 'ok', error_code: null, request_bytes: b.question.length, response_bytes: text.length, created_at: now, finished_at: now, user: null, prompt_text: null, response_text: c.keep_text ? text : null };
    aiCalls().push(rec);
    if (session) {
      session.state = { ...state, turn_count: session.turns.length + 1, last_question: b.question.slice(0, 500), last_sources: sources };
      session.turns.push({ seq: session.turns.length + 1, question: b.question, answer: text, sources, created_at: now });
      if (session.title === '') session.title = b.question.slice(0, 120);
      session.updated_at = now;
      session.expires_at = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      save();
    }
    const citations = sources.map((s) => ({ ...s, citation_id: `${s.entity}:${s.id}`, open: { api: `/ai/records/${s.entity}/${s.id}`, web: s.entity === 'company' ? `/companies/${s.id}` : null }, as_of: now }));
    const byKind = new Map<string, string[]>();
    for (const c of citations) byKind.set(c.entity, [...(byKind.get(c.entity) ?? []), c.citation_id]);
    const bundle = { version: 1, request_id: rec.id, execution_status: sources.length ? 'answered' : 'no_evidence', answer: text,
      table: { columns: ['kind', 'display', 'field', 'value', 'citation_id'], rows: sources.map((s) => ({ kind: s.entity, display: s.display, field: 'display', value: s.display, citation_id: `${s.entity}:${s.id}` })), truncated: false },
      chart: { type: 'bar', title_en: 'Records read by kind', title_ar: 'السجلات المقروءة حسب النوع', series: [...byKind.entries()].map(([label, ids]) => ({ label, value: ids.length, citation_ids: ids })) },
      citations, plan: { intent: 'answer_from_permitted_records', entities: [...byKind.keys()], filters: ((b.context?.filters as Record<string, unknown>) ?? {}), period: (b.context?.period as { from: string; to: string } | undefined) ?? null, grain: 'record', limit: cap, records_read: sources.length, semantic: false, as_of: now },
      qc_warnings: sources.length ? [] : [{ code: 'no_evidence', detail_en: 'No permitted records support an answer; nothing was invented.', detail_ar: 'لا سجلات مصرح بها تدعم إجابة؛ لم يُختلق شيء.' }],
      clarification: null,
      proposed_actions: session ? ['task', 'report', 'decision'].map((kind) => ({ kind, status: 'proposed', endpoint: '/ai/ask/convert', requires_session: true })) : [],
      state: session?.state ?? state };
    return HttpResponse.json({ id: rec.id, text, sources, bundle });
  }),
  // ------------------------------------------------------------------ 0.15.9734: ask memory sessions (ITEM-ASK-MEMORY; owner-only, 24-hour expiry, switch off by default)
  http.post(`${B}/ai/ask/convert`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (!(c as { features?: Record<string, boolean> }).features?.ask_memory) return problem(403, 'action_forbidden', 'This AI feature is switched off.');
    const b = (await request.json()) as { session_id: string; kind: string; title: string; note?: string };
    const session = aiAskSessions().find((s) => s.id === b.session_id && s.expires_at > new Date().toISOString());
    if (!session) return problem(404, 'not_found', 'No such session.');
    const proposal = { id: `a3000000-0000-4000-8000-${String(((session.state?.proposals as unknown[]) ?? []).length + 1).padStart(12, '0')}`, kind: b.kind, title: b.title, note: b.note ?? '', status: 'proposed', created_at: new Date().toISOString() };
    session.state = { ...(session.state ?? {}), proposals: [...(((session.state?.proposals as unknown[]) ?? [])), proposal] };
    save();
    return HttpResponse.json({ proposal, execution_status: 'proposed' });
  }),
  http.post(`${B}/ai/ask/sessions`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off') return problem(403, 'action_forbidden', 'AI access is off.');
    if (!(c as { features?: Record<string, boolean> }).features?.ask || !(c as { features?: Record<string, boolean> }).features?.ask_memory) return problem(403, 'action_forbidden', 'This AI feature is switched off.');
    const now = new Date().toISOString();
    const live = aiAskSessions().filter((s) => s.expires_at > now);
    if (live.length >= 20) { const oldest = live[0]; if (oldest) oldest.expires_at = now; }
    const reqBody = (await request.json().catch(() => ({}))) as { context?: Record<string, unknown> };
    const s: AiAskSessionRec = { id: `a2000000-0000-4000-8000-${String(aiAskSessions().length + 1).padStart(12, '0')}`, title: '', created_at: now, updated_at: now, expires_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(), state: reqBody.context ? { context: reqBody.context } : {}, turns: [] };
    aiAskSessions().push(s); save();
    const pub = { ...s, turns: undefined };
    return HttpResponse.json(pub);
  }),
  http.get(`${B}/ai/ask/sessions`, () => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (!(c as { features?: Record<string, boolean> }).features?.ask_memory) return problem(403, 'action_forbidden', 'This AI feature is switched off.');
    const now = new Date().toISOString();
    return HttpResponse.json(aiAskSessions().filter((s) => s.expires_at > now).sort((a, b2) => b2.updated_at.localeCompare(a.updated_at)).slice(0, 20).map((s) => ({ ...s, turns: undefined })));
  }),
  http.get(`${B}/ai/ask/sessions/:session_id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const now = new Date().toISOString();
    const s = aiAskSessions().find((x) => x.id === params.session_id && x.expires_at > now);
    if (!s) return problem(404, 'not_found', 'No such session.');
    return HttpResponse.json(s);
  }),
  http.delete(`${B}/ai/ask/sessions/:session_id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const i = aiAskSessions().findIndex((x) => x.id === params.session_id);
    if (i < 0) return problem(404, 'not_found', 'No such session.');
    aiAskSessions().splice(i, 1); save();
    return HttpResponse.json({ ok: true });
  }),
  // ------------------------------------------------------------------ AI-11.01: training on simulation data only (approved catalogue, server-side grading)
  http.get(`${B}/ai/training/modules`, () => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off' || !(c as { features?: Record<string, boolean> }).features?.ask) return problem(403, 'action_forbidden', 'This AI feature is switched off.');
    return HttpResponse.json({ items: [
      { module_id: 'ask-basics', title_ar: 'أساسيات Ask', title_en: 'Ask basics', content_version: 1, data_source: 'simulation', simulation_badge_ar: 'بيانات تجريبية للتدريب — ليست بيانات إنتاج', simulation_badge_en: 'Simulation data for training — not production data', pass_score_percent: 50, quiz: [
        { question_id: 'q1', prompt_ar: 'على ماذا يجب أن تعتمد إجابة Ask؟', prompt_en: 'What must an Ask answer rely on?', options: [{ id: 'cited', labelAr: 'السجلات المقروءة مع الاستشهاد بها', labelEn: 'The records read, cited' }, { id: 'invented', labelAr: 'معلومات عامة غير موثقة', labelEn: 'Undocumented general knowledge' }] },
        { question_id: 'q2', prompt_ar: 'أي سجلات يقرأ Ask للمستخدم؟', prompt_en: 'Which records does Ask read for the caller?', options: [{ id: 'visible', labelAr: 'ما يحق له رؤيته فقط', labelEn: 'Only what the caller may see' }, { id: 'all', labelAr: 'كل السجلات دون استثناء', labelEn: 'Every record without exception' }] } ] },
      { module_id: 'ask-clarification', title_ar: 'التوضيح قبل التخمين', title_en: 'Clarification before guessing', content_version: 1, data_source: 'simulation', simulation_badge_ar: 'بيانات تجريبية للتدريب — ليست بيانات إنتاج', simulation_badge_en: 'Simulation data for training — not production data', pass_score_percent: 100, quiz: [
        { question_id: 'q1', prompt_ar: 'ماذا يفعل Ask عند غموض السؤال؟', prompt_en: 'What does Ask do when a question is ambiguous?', options: [{ id: 'clarify', labelAr: 'يطلب توضيحًا بخيارات', labelEn: 'Asks for clarification with options' }, { id: 'guess', labelAr: 'يخمن المقصود', labelEn: 'Guesses what was meant' }] } ] },
    ] });
  }),
  http.post(`${B}/ai/training/grade`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = aiConfig();
    if (c.access === 'off' || !(c as { features?: Record<string, boolean> }).features?.ask) return problem(403, 'action_forbidden', 'This AI feature is switched off.');
    const b = (await request.json()) as { module_id: string; answers: Record<string, string> };
    const key: Record<string, { pass: number; correct: Record<string, string> }> = {
      'ask-basics': { pass: 50, correct: { q1: 'cited', q2: 'visible' } },
      'ask-clarification': { pass: 100, correct: { q1: 'clarify' } },
    };
    const m = key[b.module_id];
    if (!m) return problem(422, 'validation_failed', 'Unknown training module.');
    const total = Object.keys(m.correct).length;
    const correct = Object.entries(m.correct).filter(([q, a]) => b.answers?.[q] === a).length;
    const score = total === 0 ? 100 : Math.round((correct / total) * 100);
    const passed = score >= m.pass;
    return HttpResponse.json({ module_id: b.module_id, content_version: 1, answered: Object.keys(b.answers ?? {}).length, correct, score_percent: score, passed, completed_module_ids: passed ? [b.module_id] : [] });
  }),
  // ------------------------------------------------------------------ 0.15.9589: saved AI answers (owner only; the AI mode must be read_write)
  http.post(`${B}/ai/answers`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (aiConfig().access !== 'read_write') return problem(403, 'action_forbidden', 'AI write access is off.');
    const b = (await request.json()) as { title?: string; question?: string; answer?: string; sources?: { entity: string; id: string; display: string }[]; ai_call_id?: string | null };
    if (!b.title?.trim() || !b.question?.trim() || !b.answer?.trim()) return problem(422, 'validation_failed', 'The request is not valid.');
    const row = { id: `b2000000-0000-4000-8000-${String(savedAiAnswers.length + 1).padStart(12, '0')}`, title: b.title.trim(), question: b.question.trim(), answer: b.answer, sources: b.sources ?? [], ai_call_id: b.ai_call_id ?? null, created_at: new Date().toISOString() };
    savedAiAnswers.unshift(row);
    return HttpResponse.json(row);
  }),
  http.get(`${B}/ai/answers`, () => {
    const g = guard(); if (g) return g;
    if (aiConfig().access !== 'read_write') return problem(403, 'action_forbidden', 'AI write access is off.');
    return HttpResponse.json({ total: savedAiAnswers.length, items: savedAiAnswers });
  }),
  http.delete(`${B}/ai/answers/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const i = savedAiAnswers.findIndex((x) => x.id === params.id);
    if (i < 0) return problem(404, 'not_found', 'The resource does not exist or is not visible to you.');
    savedAiAnswers.splice(i, 1);
    return new HttpResponse(null, { status: 204 });
  }),
  // ------------------------------------------------------------------ 0.15.595: resource capacity planning (settings and the weekly plan). The mock plan puts 2 tasks per effort entry in week 2 of region 1.
  http.get(`${B}/settings/capacity-plan`, () => { const g = guard(); if (g) return g; const j = { ...capacityPlan(), can_edit: isAdmin() }; return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/capacity-plan`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ skills?: { code: string; name_en: string; name_ar: string }[]; crews?: { id: string; region_id: number; name: string; size: number; skills: string[] }[]; efforts?: { task_code: string; skill: string; person_days: number }[]; days_per_week?: number; utilization_pct?: number; horizon_weeks?: number; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['skills', 'crews', 'efforts', 'days_per_week', 'utilization_pct', 'horizon_weeks', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    const skills = Array.isArray(b.skills) ? b.skills : null, crews = Array.isArray(b.crews) ? b.crews : null, efforts = Array.isArray(b.efforts) ? b.efforts : null;
    if (!skills || skills.length > 30 || !skills.every((s) => /^[a-z0-9_]{2,30}$/.test(s.code) && s.name_en?.trim()) || new Set(skills.map((s) => s.code)).size !== skills.length) errs.push({ path: '/skills', code: 'invalid' });
    const codes = (skills ?? []).map((s) => s.code);
    if (!crews || crews.length > 200 || !crews.every((c) => c.id?.trim() && c.name?.trim() && c.region_id >= 1 && c.region_id <= 7 && c.size >= 1 && c.size <= 200 && c.skills.every((x) => codes.includes(x))) || new Set((crews ?? []).map((c) => c.id)).size !== crews.length) errs.push({ path: '/crews', code: 'invalid' });
    if (!efforts || efforts.length > 500 || !efforts.every((e) => e.task_code?.trim() && codes.includes(e.skill) && e.person_days > 0 && e.person_days <= 365) || new Set((efforts ?? []).map((e) => e.task_code)).size !== efforts.length) errs.push({ path: '/efforts', code: 'invalid' });
    if (!Number.isInteger(b.days_per_week) || b.days_per_week! < 1 || b.days_per_week! > 7) errs.push({ path: '/days_per_week', code: 'invalid' });
    if (!Number.isInteger(b.utilization_pct) || b.utilization_pct! < 10 || b.utilization_pct! > 100) errs.push({ path: '/utilization_pct', code: 'invalid' });
    if (!Number.isInteger(b.horizon_weeks) || b.horizon_weeks! < 1 || b.horizon_weeks! > 26) errs.push({ path: '/horizon_weeks', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, capacityPlan().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const cur = capacityPlan();
    const nxt = { skills: skills!, crews: crews!, efforts: efforts!, days_per_week: b.days_per_week!, utilization_pct: b.utilization_pct!, horizon_weeks: b.horizon_weeks! };
    if (JSON.stringify(nxt) === JSON.stringify({ skills: cur.skills, crews: cur.crews, efforts: cur.efforts, days_per_week: cur.days_per_week, utilization_pct: cur.utilization_pct, horizon_weeks: cur.horizon_weeks }))
      return problem(409, 'invalid_transition', 'These are already the capacity planning settings.');
    const v = viewer()!;
    Object.assign(cur, { ...nxt, version: cur.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } }); save();
    const j = { ...cur, can_edit: isAdmin() };
    return HttpResponse.json(j, tag(j.version));
  }),
  // ------------------------------------------------------------------ 0.15.9669 (migration 9669): PMO allocation settings. The PMO type is a setting; it gates no feature.
  http.get(`${B}/settings/pmo-allocation`, () => { const g = guard(); if (g) return g; const j = { ...pmoAllocSettings, can_edit: isAdmin() }; return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/pmo-allocation`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ default_mode?: string; default_weekly_hours?: number; over_allocation_pct?: number; request_ttl_days?: number; simulation_weeks?: number; notify_decisions?: boolean; reallocation_enabled?: boolean; reallocation_go_live_weight?: number; reallocation_capacity_weight?: number; reallocation_min_score?: number; reallocation_horizon_weeks?: number; qualification_guard_enabled?: boolean; qualification_mode?: string; critical_skill_codes?: string[]; critical_skill_requirements?: { skill_code: string }[]; qualification_warn_days?: number; qualification_waiver_enabled?: boolean; qualification_waiver_max_days?: number; qualification_notify_enabled?: boolean; initiation_ai_draft_enabled?: boolean; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['default_mode', 'default_weekly_hours', 'over_allocation_pct', 'request_ttl_days', 'simulation_weeks', 'notify_decisions', 'reallocation_enabled', 'reallocation_go_live_weight', 'reallocation_capacity_weight', 'reallocation_min_score', 'reallocation_horizon_weeks', 'qualification_guard_enabled', 'qualification_warn_only', 'qualification_mode', 'qualification_min_levels', 'qualification_proof_required_skills', 'qualification_certificate_codes', 'critical_skill_codes', 'critical_skill_requirements', 'qualification_warn_days', 'qualification_waiver_enabled', 'qualification_waiver_max_days', 'qualification_notify_enabled', 'initiation_ai_draft_enabled', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
        if (!['hours', 'percentages'].includes(b.default_mode ?? '')) errs.push({ path: '/default_mode', code: 'invalid' });
    if (!Number.isInteger(b.default_weekly_hours) || b.default_weekly_hours! < 1 || b.default_weekly_hours! > 168) errs.push({ path: '/default_weekly_hours', code: 'invalid' });
    if (!Number.isInteger(b.over_allocation_pct) || b.over_allocation_pct! < 50 || b.over_allocation_pct! > 200) errs.push({ path: '/over_allocation_pct', code: 'invalid' });
    if (!Number.isInteger(b.request_ttl_days) || b.request_ttl_days! < 1 || b.request_ttl_days! > 30) errs.push({ path: '/request_ttl_days', code: 'invalid' });
    if (!Number.isInteger(b.simulation_weeks) || b.simulation_weeks! < 1 || b.simulation_weeks! > 26) errs.push({ path: '/simulation_weeks', code: 'invalid' });
    if (!Number.isInteger(b.reallocation_go_live_weight) || b.reallocation_go_live_weight! < 0 || b.reallocation_go_live_weight! > 100) errs.push({ path: '/reallocation_go_live_weight', code: 'invalid' });
    if (!Number.isInteger(b.reallocation_capacity_weight) || b.reallocation_capacity_weight! < 0 || b.reallocation_capacity_weight! > 100) errs.push({ path: '/reallocation_capacity_weight', code: 'invalid' });
    if ((b.reallocation_go_live_weight ?? 0) + (b.reallocation_capacity_weight ?? 0) === 0) errs.push({ path: '/reallocation_capacity_weight', code: 'invalid' });
    if (!Number.isInteger(b.reallocation_min_score) || b.reallocation_min_score! < 0 || b.reallocation_min_score! > 100) errs.push({ path: '/reallocation_min_score', code: 'invalid' });
    if (!Number.isInteger(b.reallocation_horizon_weeks) || b.reallocation_horizon_weeks! < 1 || b.reallocation_horizon_weeks! > 26) errs.push({ path: '/reallocation_horizon_weeks', code: 'invalid' });
    if (b.critical_skill_codes !== undefined && (!Array.isArray(b.critical_skill_codes) || b.critical_skill_codes.some((c) => !/^[a-z0-9_]{2,30}$/.test(c)))) errs.push({ path: '/critical_skill_codes', code: 'invalid' });
    if (b.qualification_warn_days !== undefined && (!Number.isInteger(b.qualification_warn_days) || b.qualification_warn_days! < 0 || b.qualification_warn_days! > 365)) errs.push({ path: '/qualification_warn_days', code: 'invalid' });
    if (b.qualification_mode !== undefined && !['off', 'warn', 'block'].includes(b.qualification_mode)) errs.push({ path: '/qualification_mode', code: 'invalid' });
    if (b.critical_skill_requirements !== undefined && (!Array.isArray(b.critical_skill_requirements) || b.critical_skill_requirements.some((r) => !/^[a-z0-9_]{2,30}$/.test(r.skill_code ?? '')))) errs.push({ path: '/critical_skill_requirements', code: 'invalid' });
    if (b.qualification_waiver_max_days !== undefined && (!Number.isInteger(b.qualification_waiver_max_days) || b.qualification_waiver_max_days! < 1 || b.qualification_waiver_max_days! > 730)) errs.push({ path: '/qualification_waiver_max_days', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, pmoAllocSettings.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const nxt = { default_mode: b.default_mode!, default_weekly_hours: b.default_weekly_hours!, over_allocation_pct: b.over_allocation_pct!, request_ttl_days: b.request_ttl_days!, simulation_weeks: b.simulation_weeks!, notify_decisions: b.notify_decisions ?? false, reallocation_enabled: b.reallocation_enabled ?? false, reallocation_go_live_weight: b.reallocation_go_live_weight!, reallocation_capacity_weight: b.reallocation_capacity_weight!, reallocation_min_score: b.reallocation_min_score!, reallocation_horizon_weeks: b.reallocation_horizon_weeks!, qualification_mode: b.qualification_mode ?? (b.qualification_guard_enabled !== undefined ? (b.qualification_guard_enabled ? 'block' : 'off') : pmoAllocSettings.qualification_mode), qualification_guard_enabled: (b.qualification_mode ?? (b.qualification_guard_enabled ? 'block' : pmoAllocSettings.qualification_mode)) !== 'off', critical_skill_codes: b.critical_skill_codes ?? pmoAllocSettings.critical_skill_codes, critical_skill_requirements: b.critical_skill_requirements ?? pmoAllocSettings.critical_skill_requirements, qualification_warn_days: b.qualification_warn_days ?? pmoAllocSettings.qualification_warn_days, qualification_waiver_enabled: b.qualification_waiver_enabled ?? pmoAllocSettings.qualification_waiver_enabled, qualification_waiver_max_days: b.qualification_waiver_max_days ?? pmoAllocSettings.qualification_waiver_max_days, qualification_notify_enabled: b.qualification_notify_enabled ?? pmoAllocSettings.qualification_notify_enabled, qualification_warn_only: (b as Record<string, unknown>).qualification_warn_only as boolean ?? (b.qualification_mode === 'warn'), qualification_min_levels: (b as Record<string, unknown>).qualification_min_levels as Record<string, string> ?? pmoAllocSettings.qualification_min_levels, qualification_proof_required_skills: (b as Record<string, unknown>).qualification_proof_required_skills as string[] ?? pmoAllocSettings.qualification_proof_required_skills, qualification_certificate_codes: (b as Record<string, unknown>).qualification_certificate_codes as Record<string, string> ?? pmoAllocSettings.qualification_certificate_codes, initiation_ai_draft_enabled: b.initiation_ai_draft_enabled ?? pmoAllocSettings.initiation_ai_draft_enabled };
    if (JSON.stringify(nxt) === JSON.stringify({ default_mode: pmoAllocSettings.default_mode, default_weekly_hours: pmoAllocSettings.default_weekly_hours, over_allocation_pct: pmoAllocSettings.over_allocation_pct, request_ttl_days: pmoAllocSettings.request_ttl_days, simulation_weeks: pmoAllocSettings.simulation_weeks, notify_decisions: pmoAllocSettings.notify_decisions, reallocation_enabled: pmoAllocSettings.reallocation_enabled, reallocation_go_live_weight: pmoAllocSettings.reallocation_go_live_weight, reallocation_capacity_weight: pmoAllocSettings.reallocation_capacity_weight, reallocation_min_score: pmoAllocSettings.reallocation_min_score, reallocation_horizon_weeks: pmoAllocSettings.reallocation_horizon_weeks, qualification_mode: pmoAllocSettings.qualification_mode, qualification_guard_enabled: pmoAllocSettings.qualification_guard_enabled, critical_skill_codes: pmoAllocSettings.critical_skill_codes, critical_skill_requirements: pmoAllocSettings.critical_skill_requirements, qualification_warn_days: pmoAllocSettings.qualification_warn_days, qualification_waiver_enabled: pmoAllocSettings.qualification_waiver_enabled, qualification_waiver_max_days: pmoAllocSettings.qualification_waiver_max_days, qualification_notify_enabled: pmoAllocSettings.qualification_notify_enabled, qualification_warn_only: pmoAllocSettings.qualification_warn_only, qualification_min_levels: pmoAllocSettings.qualification_min_levels, qualification_proof_required_skills: pmoAllocSettings.qualification_proof_required_skills, qualification_certificate_codes: pmoAllocSettings.qualification_certificate_codes, initiation_ai_draft_enabled: pmoAllocSettings.initiation_ai_draft_enabled }))
      return problem(409, 'invalid_transition', 'These are already the allocation settings.');
    const v = viewer()!;
    Object.assign(pmoAllocSettings, { ...nxt, version: pmoAllocSettings.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } }); save();
    return HttpResponse.json({ ...pmoAllocSettings, can_edit: isAdmin() }, tag(pmoAllocSettings.version));
  }),
  http.get(`${B}/capacity/plan`, ({ request }) => {
    const g = guard(); if (g) return g;
    const c = capacityPlan(), only = new URL(request.url).searchParams.get('region_id');
    const monday = new Date(`${tripoliToday()}T00:00:00Z`); monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    const weeks = Array.from({ length: c.horizon_weeks }, (_, i) => { const d = new Date(monday); d.setUTCDate(d.getUTCDate() + 7 * i); return d.toISOString().slice(0, 10); });
    const cell = (cap: number, dem: number) => {
      if (cap === 0 && dem === 0) return { capacity_days: 0, demand_days: 0, load_pct: null, status: 'none' as const };
      if (cap === 0) return { capacity_days: 0, demand_days: dem, load_pct: null, status: 'over' as const };
      const l = Math.round((dem / cap) * 100); return { capacity_days: cap, demand_days: dem, load_pct: l, status: l > 100 ? 'over' as const : l > 85 ? 'tight' as const : 'ok' as const };
    };
    const regionNames = ['', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'];
    const ids = [...new Set(c.crews.map((x) => x.region_id))].filter((id) => !only || String(id) === only).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
    const regions = ids.map((id) => {
      const crews = c.crews.filter((x) => x.region_id === id);
      const cap = new Map<string, number>();
      for (const x of crews) for (const s of x.skills) cap.set(s, (cap.get(s) ?? 0) + (x.size * c.days_per_week * c.utilization_pct / 100) / x.skills.length);
      const dem = new Map<string, number>();
      if (id === 1) for (const e of c.efforts) dem.set(e.skill, (dem.get(e.skill) ?? 0) + 2 * e.person_days);
      const codes = [...new Set([...cap.keys(), ...dem.keys()])];
      return { region_id: id, code: regionNames[id] ?? String(id), name_en: regionNames[id] ?? String(id), name_ar: null, crews: crews.length, unestimated: weeks.map(() => 0),
        skills: codes.map((s) => { const k = c.skills.find((x) => x.code === s); return { skill: s, name_en: k?.name_en ?? s, name_ar: k?.name_ar ?? '', cells: weeks.map((_, i) => cell(cap.get(s) ?? 0, i === 1 ? dem.get(s) ?? 0 : 0)) }; }) };
    });
    return HttpResponse.json({ horizon_weeks: c.horizon_weeks, weeks, regions, undated_tasks: 0 });
  }),

  // ------------------------------------------------------------------ 0.15.1496: field forms (kinds, fill, list, signature)
  http.get(`${B}/settings/field-forms`, () => { const g = guard(); if (g) return g; const j = { ...fieldForms(), can_edit: isAdmin() }; return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/field-forms`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ forms?: FieldFormsBody; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['forms', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (!Array.isArray(b.forms) || b.forms.length > 20 || !b.forms.every(formKindOk) || new Set(b.forms.map((f) => f.code)).size !== b.forms.length) errs.push({ path: '/forms', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, fieldForms().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const cur = fieldForms();
    const forms = (b.forms ?? []).map((f) => (f.quality && !f.fields.some((x) => x.qc)
      ? { ...f, quality: { ...f.quality, enabled: false } } : f));
    if (JSON.stringify(forms) === JSON.stringify(cur.forms)) return problem(409, 'invalid_transition', 'These are already the field forms.');
    const v = viewer()!;
    Object.assign(cur, { forms, version: cur.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } }); save();
    const j = { ...cur, can_edit: isAdmin() };
    return HttpResponse.json(j, tag(j.version));
  }),
  http.post(`${B}/sites/:id/field-forms`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const b = await body<{ client_id?: string; form_code?: string; answers?: Record<string, unknown>; signature?: string | null; signer_name?: string | null; captured_at?: string; photos?: Record<string, string>; links?: FieldFormRow['links'] }>(request);
    const first = fieldFormRows().find((r) => r.client_id === b.client_id);
    if (first) return HttpResponse.json({ id: first.id, replayed: true, submitted_at: first.submitted_at }, { status: 201 });
    const kind = fieldForms().forms.find((f) => f.code === b.form_code && f.enabled) as QcKind | undefined;
    if (!kind || typeof b.client_id !== 'string' || !b.answers || typeof b.answers !== 'object') return fields({ path: '/form_code', code: 'unknown_form' });
    const errs: { path: string; code: string }[] = [];
    const known = (k: string) => kind.fields.some((f) => f.key === k || (f.qc && (k === `${f.key}__measurement` || k === `${f.key}__comment`)));
    for (const k of Object.keys(b.answers)) if (!known(k)) errs.push({ path: `/answers/${k}`, code: 'unknown_field' });
    for (const f of kind.fields) {
      const v = b.answers[f.key];
      const empty = v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
      if (f.type === 'check') {
        if (v !== undefined && typeof v !== 'boolean') errs.push({ path: `/answers/${f.key}`, code: 'invalid' });
        else if (f.qc ? (typeof v !== 'boolean' && !f.qc.optional) : f.required && v !== true) errs.push({ path: `/answers/${f.key}`, code: 'required' });
        if (f.qc && typeof v === 'boolean') {
          const mv = b.answers[`${f.key}__measurement`];
          if (mv !== undefined && mv !== null && (typeof mv !== 'number' || !Number.isFinite(mv))) errs.push({ path: `/answers/${f.key}__measurement`, code: 'invalid' });
          else if (f.qc.measurement?.required && typeof mv !== 'number') errs.push({ path: `/answers/${f.key}__measurement`, code: 'required' });
          const cv = b.answers[`${f.key}__comment`];
          if (cv !== undefined && cv !== null && (typeof cv !== 'string' || cv.length > 1000)) errs.push({ path: `/answers/${f.key}__comment`, code: 'invalid' });
          else if (qcFailed(f, b.answers) && f.qc.comment_required_on_fail !== false && !(typeof cv === 'string' && cv.trim())) errs.push({ path: `/answers/${f.key}__comment`, code: 'required' });
        }
        continue;
      }
      if (empty) { if (f.required) errs.push({ path: `/answers/${f.key}`, code: 'required' }); continue; }
      if ((f.type === 'number' && typeof v !== 'number') || (f.type === 'yesno' && typeof v !== 'boolean') || (f.type === 'choice' && !f.options.includes(String(v)))) errs.push({ path: `/answers/${f.key}`, code: 'invalid' });
    }
    if (kind.fields.some((f) => f.qc)) {
      const q = qcQuality(kind);
      if (q.enabled === false) errs.push({ path: '/form_code', code: 'qc_disabled' });
      const links = b.links ?? {};
      const uuidRe = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
      if (q.require_task && !links.task_id) errs.push({ path: '/links/task_id', code: 'qc_task_required' });
      if (q.require_work_order && !(links.work_order_ref ?? '').trim()) errs.push({ path: '/links/work_order_ref', code: 'qc_work_order_required' });
      if (q.require_acceptance && !links.acceptance_record_id) errs.push({ path: '/links/acceptance_record_id', code: 'qc_acceptance_required' });
      for (const k of ['task_id', 'acceptance_record_id', 'rework_of_submission_id'] as const) {
        if (links[k] && !uuidRe.test(links[k]!)) errs.push({ path: `/links/${k}`, code: 'invalid' });
      }
    }
    const photos = b.photos ?? {};
    for (const k of Object.keys(photos)) { const it = kind.fields.find((f) => f.key === k && f.type === 'check' && (f.photo ?? 'none') !== 'none'); if (!it || !photos[k]!.startsWith('data:image/jpeg;base64,')) errs.push({ path: `/photos/${k}`, code: 'invalid' }); }
    for (const f of kind.fields) if (f.type === 'check' && f.photo === 'required' && b.answers[f.key] === true && !photos[f.key]) errs.push({ path: `/photos/${f.key}`, code: 'required' });
    // An answered point needs its photo, pass or fail; an optional point
    // left unanswered needs neither an answer nor a photo.
    for (const f of kind.fields) if (f.qc && typeof b.answers[f.key] === 'boolean' && !photos[f.key] && !errs.some((e) => e.path === `/photos/${f.key}`)) errs.push({ path: `/photos/${f.key}`, code: 'required' });
    if (kind.signature && (!b.signature || !b.signer_name)) errs.push({ path: '/signature', code: 'required' });
    if (!kind.signature && b.signature) errs.push({ path: '/signature', code: 'invalid' });
    if (errs.length) return fields(...errs);
    const v = viewer()!;
    const row: FieldFormRow = { id: crypto.randomUUID(), client_id: b.client_id, site_id: String(params.id), form_code: kind.code, answers: b.answers, signature: b.signature ?? null, photos, signer_name: b.signer_name ?? null,
      captured_at: b.captured_at ?? new Date().toISOString(), submitted_at: new Date().toISOString(), submitted_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id },
      links: b.links ?? {} };
    row.qc_points = buildQcPoints(kind, row);
    fieldFormRows().push(row); save();
    return HttpResponse.json({ id: row.id, replayed: false, submitted_at: row.submitted_at,
      qc_points: row.qc_points.length, qc_failed: row.qc_points.filter((x) => x.result === 'fail').length,
      snags_created: 0, ncrs_created: 0 }, { status: 201 });
  }),
  http.get(`${B}/sites/:id/field-forms`, ({ params }) => {
    const g = guard(); if (g) return g;
    const items = fieldFormRows().filter((r) => r.site_id === String(params.id)).sort((a, b) => (a.submitted_at < b.submitted_at ? 1 : -1))
      .map((r) => ({ id: r.id, form_code: r.form_code, answers: r.answers, signed: r.signature !== null, photo_keys: Object.keys(r.photos ?? {}).sort((a, b) => a.localeCompare(b)), signer_name: r.signer_name, captured_at: r.captured_at, submitted_at: r.submitted_at, submitted_by: r.submitted_by }));
    return HttpResponse.json({ items });
  }),
  http.get(`${B}/field-forms/:id/photos/:key`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = fieldFormRows().find((x) => x.id === params.id);
    const img = r?.photos?.[String(params.key)];
    return img ? HttpResponse.json({ photo: img }) : problem(404, 'not_found', 'Not found');
  }),
  http.get(`${B}/field-forms/:id/qc`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = fieldFormRows().find((x) => x.id === String(params.id));
    if (!r) return problem(404, 'not_found', 'Not found');
    return HttpResponse.json(qcStateOf(r));
  }),
  http.post(`${B}/field-forms/:id/qc-decision`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const b = await body<{ field_key?: string; decision?: string; note?: string | null; snag_id?: string | null; ncr_record_id?: string | null }>(request);
    const r = fieldFormRows().find((x) => x.id === String(params.id));
    if (!r) return problem(404, 'not_found', 'Not found');
    const point = qcPointsOf(r).find((x) => x.key === b.field_key);
    if (!point) return fields({ path: '/field_key', code: 'unknown_field' });
    if (!['approve', 'reject', 'rework'].includes(b.decision ?? '')) return fields({ path: '/decision', code: 'invalid' });
    if (point.status !== 'pending') return problem(409, 'invalid_transition', 'A decided control point is not decided again');
    if ((b.decision === 'reject' || b.decision === 'rework') && !(b.note ?? '').trim()) return fields({ path: '/note', code: 'qc_rejection_note_required' });
    if (b.decision === 'approve' && point.result === 'fail') return problem(409, 'invalid_transition', 'A failed control point is never approved');
    const kind = fieldForms().forms.find((f) => f.code === r.form_code) as QcKind | undefined;
    const me = uid(viewer()?.employee_id ?? '9999');
    if ((qcQuality(kind).independent_approver !== false || point.severity === 'critical') && me === r.submitted_by?.id) {
      return problem(403, 'self_approval_forbidden', 'The executor of a control point does not approve it');
    }
    if (b.snag_id && point.snag_id && b.snag_id !== point.snag_id) return fields({ path: '/snag_id', code: 'qc_followup_already_created' });
    if (b.ncr_record_id && point.ncr_record_id && b.ncr_record_id !== point.ncr_record_id) return fields({ path: '/ncr_record_id', code: 'qc_followup_already_created' });
    point.status = b.decision === 'approve' ? 'approved' : b.decision === 'rework' ? 'rework' : 'rejected';
    point.decided_by = me;
    point.decided_at = new Date().toISOString();
    point.decision_note = (b.note ?? '').trim() || null;
    if (b.snag_id) point.snag_id = b.snag_id;
    if (b.ncr_record_id) point.ncr_record_id = b.ncr_record_id;
    save();
    return HttpResponse.json(qcStateOf(r), { status: 201 });
  }),
  http.get(`${B}/sites/:id/field-forms/qc-report`, ({ params }) => {
    const g = guard(); if (g) return g;
    const rows = fieldFormRows().filter((r) => r.site_id === String(params.id));
    const points = rows.flatMap((r) => {
      const kind = fieldForms().forms.find((f) => f.code === r.form_code) as QcKind | undefined;
      const sla = typeof qcQuality(kind).decision_sla_days === 'number' ? qcQuality(kind).decision_sla_days as number : 3;
      return qcPointsOf(r).map((x) => {
        const ageDays = Math.floor((Date.now() - Date.parse(x.submitted_at)) / 86400000);
        return { ...x, sla_days: sla, overdue: x.status === 'pending' && ageDays > sla, overdue_days: x.status === 'pending' ? Math.max(0, ageDays - sla) : 0 };
      });
    });
    const by = (fn: (x: FieldFormQcPointRec) => boolean) => points.filter(fn).length;
    const seen = by((x) => x.result !== 'skipped');
    return HttpResponse.json({
      site_id: String(params.id), total: points.length,
      kcp: by((x) => x.kind === 'kcp'), smart_qc: by((x) => x.kind === 'smart_qc'),
      pass: by((x) => x.result === 'pass'), fail: by((x) => x.result === 'fail'),
      pending: by((x) => x.status === 'pending'), approved: by((x) => x.status === 'approved'),
      rejected: by((x) => x.status === 'rejected'), rework: by((x) => x.status === 'rework'),
      skipped: by((x) => x.status === 'skipped'),
      critical_failed: by((x) => x.severity === 'critical' && x.result === 'fail'),
      blocking_open: by((x) => x.blocking && x.status !== 'approved' && x.status !== 'skipped' && x.result !== 'skipped'),
      overdue_pending: points.filter((x) => x.overdue).length,
      snags_created: by((x) => !!x.snag_id), ncrs_created: by((x) => !!x.ncr_record_id),
      pass_rate: seen ? Math.round((by((x) => x.result === 'pass') / seen) * 1000) / 10 : null,
      points,
    });
  }),
  http.post(`${B}/field-forms/:id/qc-ai-draft`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = fieldFormRows().find((x) => x.id === String(params.id));
    if (!r) return problem(404, 'not_found', 'Not found');
    const kind = fieldForms().forms.find((f) => f.code === r.form_code) as QcKind | undefined;
    if (qcQuality(kind).ai_draft_enabled !== true) return fields({ path: '/ai', code: 'qc_ai_draft_disabled' });
    const failed = qcPointsOf(r).filter((x) => x.result === 'fail');
    const text = failed.length
      ? `Draft quality summary (not a decision): ${failed.length} control point(s) failed.\n${failed.map((x) => `- ${x.key} (${x.kind}, ${x.severity}): failed, photo evidence attached, follow-up and independent decision required.`).join('\n')}`
      : 'Draft quality summary (not a decision): all control points passed; independent approval is still required.';
    return HttpResponse.json({ draft: true, text }, { status: 201 });
  }),
  http.get(`${B}/field-forms/:id/signature`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = fieldFormRows().find((x) => x.id === String(params.id));
    return r?.signature ? HttpResponse.json({ signature: r.signature }) : problem(404, 'not_found', 'Not found');
  }),

  // ------------------------------------------------------------------ 0.15.97: Settings, Screens, Login page (the sign-in page settings); the public door answers only what the page renders
  http.get(`${B}/settings/login-page/public`, () => HttpResponse.json(loginPagePublic(), { headers: { 'Cache-Control': 'public, max-age=30' } })),
  http.get(`${B}/settings/login-page`, () => { const g = guard(); if (g) return g; const j = loginPageView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/login-page`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ announcement_en?: unknown; announcement_ar?: unknown; announcement_kind?: unknown; animation?: unknown; default_locale?: unknown; support_links?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['announcement_en', 'announcement_ar', 'announcement_kind', 'animation', 'default_locale', 'support_links', 'reason', ...CARD_FIELDS].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.announcement_en !== 'string' || b.announcement_en.trim().length > 280) errs.push({ path: '/announcement_en', code: 'invalid' });
    if (typeof b.announcement_ar !== 'string' || b.announcement_ar.trim().length > 280) errs.push({ path: '/announcement_ar', code: 'invalid' });
    if (b.announcement_kind !== 'info' && b.announcement_kind !== 'maintenance') errs.push({ path: '/announcement_kind', code: 'invalid' });
    if (typeof b.animation !== 'boolean') errs.push({ path: '/animation', code: 'invalid' });
    if (b.default_locale !== null && b.default_locale !== 'en' && b.default_locale !== 'ar') errs.push({ path: '/default_locale', code: 'invalid' });
    const links = Array.isArray(b.support_links) ? b.support_links : null;
    const linkOk = (l: unknown): l is { label_en: string; label_ar: string; url: string } =>
      !!l && typeof l === 'object' && Object.keys(l as object).every((k) => ['label_en', 'label_ar', 'url'].includes(k)) &&
      typeof (l as { label_en?: unknown }).label_en === 'string' && ((l as { label_en: string }).label_en.trim().length >= 1) && (l as { label_en: string }).label_en.trim().length <= 60 &&
      typeof (l as { label_ar?: unknown }).label_ar === 'string' && (l as { label_ar: string }).label_ar.trim().length <= 60 &&
      typeof (l as { url?: unknown }).url === 'string' && /^(https?:\/\/|mailto:)/i.test((l as { url: string }).url.trim()) && (l as { url: string }).url.trim().length <= 300;
    if (!links || links.length > 5 || !links.every(linkOk)) errs.push({ path: '/support_links', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    for (const k of ['show_remember', 'show_language_switch', 'show_theme_switch', 'show_help']) if (k in b && typeof b[k] !== 'boolean') errs.push({ path: `/${k}`, code: 'invalid' });
    for (const k of ['panel_bullets_en', 'panel_bullets_ar']) if (k in b && (!Array.isArray(b[k]) || (b[k] as unknown[]).length > 4 || !(b[k] as unknown[]).every((x) => typeof x === 'string' && x.trim().length >= 1 && x.trim().length <= 100))) errs.push({ path: `/${k}`, code: 'invalid' });
    if ('bg_interval_s' in b && (!Number.isInteger(b.bg_interval_s) || (b.bg_interval_s as number) < 3 || (b.bg_interval_s as number) > 60)) errs.push({ path: '/bg_interval_s', code: 'invalid' });
    if ('overlay_opacity' in b && (!Number.isInteger(b.overlay_opacity) || (b.overlay_opacity as number) < 0 || (b.overlay_opacity as number) > 80)) errs.push({ path: '/overlay_opacity', code: 'invalid' });
    if ('frozen_contact_url' in b && (typeof b.frozen_contact_url !== 'string' || (b.frozen_contact_url.trim() !== '' && !/^(https?:\/\/|mailto:)/i.test(b.frozen_contact_url.trim())))) errs.push({ path: '/frozen_contact_url', code: 'invalid' });
    for (const [k, max] of [['welcome_title_en', 80], ['welcome_title_ar', 80], ['welcome_subtitle_en', 160], ['welcome_subtitle_ar', 160]] as const) if (k in b && (typeof b[k] !== 'string' || (b[k] as string).trim().length > max)) errs.push({ path: `/${k}`, code: 'invalid' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, loginPage().version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const nxt = {
      announcement_en: (b.announcement_en as string).trim(), announcement_ar: (b.announcement_ar as string).trim(),
      announcement_kind: b.announcement_kind as 'info' | 'maintenance', animation: b.animation as boolean,
      default_locale: b.default_locale as 'en' | 'ar' | null,
      support_links: (links ?? []).map((l) => ({ label_en: l.label_en.trim(), label_ar: l.label_ar.trim(), url: l.url.trim() })),
      ...Object.fromEntries(CARD_FIELDS.map((k) => [k, k in b ? (typeof b[k] === 'string' ? (b[k] as string).trim() : b[k]) : loginPage()[k]])),
    };
    const cur = loginPage();
    if (JSON.stringify(nxt) === JSON.stringify({ announcement_en: cur.announcement_en, announcement_ar: cur.announcement_ar, announcement_kind: cur.announcement_kind, animation: cur.animation, default_locale: cur.default_locale, support_links: cur.support_links, ...Object.fromEntries(CARD_FIELDS.map((k) => [k, cur[k]])) }))
      return problem(409, 'invalid_transition', 'These are already the login page settings.');
    const v = viewer()!;
    Object.assign(cur, { ...nxt, version: cur.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } }); save();
    const j = loginPageView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // 0828: background images (slots 1 to 6) of the sign-in page
  http.put(`${B}/settings/login-page/background/:slot`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const slot = Number(params.slot); if (!Number.isInteger(slot) || slot < 1 || slot > 6) return problem(404, 'not_found', 'Not found');
    const form = await request.formData();
    const file = form.get('file') as { arrayBuffer?: () => Promise<ArrayBuffer>; type?: string; size?: number } | null;
    const reason = String(form.get('reason') ?? '');
    const errs: { path: string; code: string }[] = [];
    if (!file || typeof file.arrayBuffer !== 'function' || !file.size) errs.push({ path: '/file', code: 'required' });
    else if (!['image/png', 'image/jpeg', 'image/svg+xml', 'image/webp'].includes(String(file.type)) || file.size > 262144) errs.push({ path: '/file', code: 'invalid' });
    if (reason.trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!stepUpValid()) return stepUp();
    putUiAssetBytes(`login_bg_${slot}`, String(file!.type), new Uint8Array(await file!.arrayBuffer!()));
    const slots = loginBgSlots(); const old = slots.find((s) => s.slot === slot);
    const item = { slot, version: (old?.version ?? 0) + 1, mime: String(file!.type), enabled: true };
    slots.splice(0, slots.length, ...[...slots.filter((s) => s.slot !== slot), item].sort((a, b) => a.slot - b.slot));
    const c = loginPage(); c.version += 1; save();
    const j = loginPageView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.patch(`${B}/settings/login-page/background/:slot`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; reason?: string }>(request);
    const old = loginBgSlots().find((s) => s.slot === Number(params.slot));
    if (!old) return problem(404, 'not_found', 'Not found');
    if (typeof b.enabled !== 'boolean' || (b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    old.enabled = b.enabled; loginPage().version += 1; save();
    const j = loginPageView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.15.190: admin lock keys (block public sharing, disable export), both off by default
  http.get(`${B}/settings/signin-block/public`, () => HttpResponse.json({ enabled: sblock.enabled, text_en: sblock.text_en, text_ar: sblock.text_ar })),
  http.get(`${B}/settings/signin-block`, () => { const g = needAdmin(); if (g) return g; const j = sblockView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/signin-block`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; text_en?: unknown; text_ar?: unknown; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (typeof b.text_en !== 'string' || b.text_en.length > 200) errs.push({ path: '/text_en', code: 'required' });
    if (typeof b.text_ar !== 'string' || b.text_ar.length > 200) errs.push({ path: '/text_ar', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, sblock.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (b.enabled === sblock.enabled && b.text_en === sblock.text_en && b.text_ar === sblock.text_ar) return problem(409, 'invalid_transition', 'This is already the sign-in block in force.');
    const v = viewer()!;
    Object.assign(sblock, { enabled: b.enabled as boolean, text_en: (b.text_en as string).trim(), text_ar: (b.text_ar as string).trim(), version: sblock.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = sblockView();
    return HttpResponse.json(j, tag(j.version));
  }),
  /** SSO (migration 9632): single sign-on with Microsoft 365 / Entra ID, in memory, off by default. Secrets are write-only and never returned. */
  http.get(`${B}/settings/sso/public`, () => { const samlOn = sso.enabled && sso.saml_enabled; return HttpResponse.json({ oidc_enabled: sso.enabled && sso.oidc_enabled, saml_enabled: samlOn, saml_login_url: samlOn ? `${B}/auth/sso/saml/sign-in` : null, saml_button_text_en: samlOn ? sso.saml_button_text_en : null, saml_button_text_ar: samlOn ? sso.saml_button_text_ar : null, ldap_enabled: sso.enabled && sso.ldap_enabled, oidc_login_url: sso.enabled && sso.oidc_enabled ? `${B}/auth/sso/oidc/sign-in` : null, ldap_login_url: sso.enabled && sso.ldap_enabled ? `${B}/auth/sso/ldap/sign-in` : null, saml_providers: sso.enabled && sso.saml_enabled ? samlIdps.filter((i) => i.enabled).map((i) => ({ id: i.id, label: i.label, label_ar: i.label_ar ?? '', sort_order: i.sort_order ?? 0, button_text_en: i.button_text_en, button_text_ar: i.button_text_ar, login_url: `${B}/auth/saml/sign-in/${i.id}` })) : [], enforce_sso: sso.enabled && sso.enforce_sso }); }),
  http.post(`${B}/auth/sso/ldap/sign-in`, () => (sso.enabled && sso.ldap_enabled
    ? problem(401, 'invalid_credentials', 'The identifier or the password is not correct.')
    : problem(403, 'action_forbidden', 'LDAP sign-in is off.'))),
  http.get(`${B}/settings/sso`, () => { const g = needAdmin(); if (g) return g; const j = ssoView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/sso`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; tenant_id?: unknown; oidc_enabled?: unknown; saml_enabled?: unknown; jit_provision?: unknown; allowed_domains?: unknown; oidc_client_id?: unknown; oidc_scopes?: unknown; client_secret?: unknown; clear_client_secret?: unknown; saml_entity_id?: unknown; saml_idp_sso_url?: unknown; saml_idp_entity_id?: unknown; saml_nameid_format?: unknown; saml_idp_cert?: unknown; clear_saml_cert?: unknown; ldap_enabled?: unknown; ldap_url?: unknown; ldap_start_tls?: unknown; ldap_bind_dn?: unknown; ldap_bind_password?: unknown; clear_ldap_bind_password?: unknown; ldap_base_dn?: unknown; ldap_user_filter?: unknown; ldap_username_attribute?: unknown; ldap_email_attribute?: unknown; ldap_display_name_attribute?: unknown; ldap_group_base_dn?: unknown; ldap_group_filter?: unknown; ldap_timeout_ms?: unknown; ldap_tls_reject_unauthorized?: unknown; ldap_bind_mode?: unknown; ldap_direct_bind_dn?: unknown; ldap_group_sync_enabled?: unknown; ldap_group_name_attribute?: unknown; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (typeof b.tenant_id !== 'string' || b.tenant_id.length > 253) errs.push({ path: '/tenant_id', code: 'required' });
    if (typeof b.oidc_enabled !== 'boolean') errs.push({ path: '/oidc_enabled', code: 'required' });
    if (typeof b.saml_enabled !== 'boolean') errs.push({ path: '/saml_enabled', code: 'required' });
    if (typeof b.jit_provision !== 'boolean') errs.push({ path: '/jit_provision', code: 'required' });
    if (!Array.isArray(b.allowed_domains)) errs.push({ path: '/allowed_domains', code: 'required' });
    if (typeof b.oidc_client_id !== 'string' || b.oidc_client_id.length > 200) errs.push({ path: '/oidc_client_id', code: 'required' });
    if (typeof b.oidc_scopes !== 'string' || b.oidc_scopes.length > 200) errs.push({ path: '/oidc_scopes', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, sso.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    // Enabling SAML needs the complete IdP configuration; enabling OIDC needs its data.
    if (b.saml_enabled && (!((b.saml_idp_sso_url as string) ?? '').trim() || !((b.saml_idp_entity_id as string) ?? '').trim() || (!sso.saml_idp_cert_set && !(b.saml_idp_cert as string)?.trim()))) return fields({ path: '/saml_enabled', code: 'invalid' });
    if (b.enabled && b.oidc_enabled && (!(b.tenant_id as string).trim() || !(b.oidc_client_id as string).trim() || (!sso.client_secret_set && !(b.client_secret as string)?.trim()))) return fields({ path: '/oidc_client_id', code: 'required' });
    const v = viewer()!;
    Object.assign(sso, {
      enabled: b.enabled as boolean, tenant_id: (b.tenant_id as string).trim(), oidc_enabled: b.oidc_enabled as boolean,
      saml_enabled: b.saml_enabled as boolean, jit_provision: b.jit_provision as boolean, allowed_domains: b.allowed_domains as string[],
      oidc_client_id: (b.oidc_client_id as string).trim(), oidc_scopes: (b.oidc_scopes as string).trim(),
      client_secret_set: sso.client_secret_set || !!(b.client_secret as string)?.trim(),
      saml_entity_id: ((b.saml_entity_id as string) ?? '').trim(), saml_idp_sso_url: ((b.saml_idp_sso_url as string) ?? '').trim(),
      saml_idp_entity_id: ((b.saml_idp_entity_id as string) ?? '').trim(),
      saml_nameid_format: (b.saml_nameid_format as string) ?? sso.saml_nameid_format,
      saml_idp_cert_set: sso.saml_idp_cert_set || !!(b.saml_idp_cert as string)?.trim(),
      ldap_enabled: b.ldap_enabled === true, ldap_url: ((b.ldap_url as string) ?? '').trim(),
      ldap_start_tls: b.ldap_start_tls !== false, ldap_bind_dn: ((b.ldap_bind_dn as string) ?? '').trim(),
      ldap_bind_password_set: b.clear_ldap_bind_password ? false : sso.ldap_bind_password_set || !!(b.ldap_bind_password as string)?.trim(),
      ldap_base_dn: ((b.ldap_base_dn as string) ?? '').trim(),
      ldap_user_filter: ((b.ldap_user_filter as string) ?? sso.ldap_user_filter).trim(),
      ldap_username_attribute: ((b.ldap_username_attribute as string) ?? sso.ldap_username_attribute).trim(),
      ldap_email_attribute: ((b.ldap_email_attribute as string) ?? sso.ldap_email_attribute).trim(),
      ldap_display_name_attribute: ((b.ldap_display_name_attribute as string) ?? sso.ldap_display_name_attribute).trim(),
      ldap_group_base_dn: ((b.ldap_group_base_dn as string) ?? '').trim(),
      ldap_group_filter: ((b.ldap_group_filter as string) ?? sso.ldap_group_filter).trim(),
      ldap_timeout_ms: typeof b.ldap_timeout_ms === 'number' ? b.ldap_timeout_ms : sso.ldap_timeout_ms,
      ldap_tls_reject_unauthorized: b.ldap_tls_reject_unauthorized !== false,
      ldap_bind_mode: b.ldap_bind_mode === 'direct' ? 'direct' : 'search',
      ldap_direct_bind_dn: ((b.ldap_direct_bind_dn as string) ?? '').trim(),
      ldap_group_sync_enabled: b.ldap_group_sync_enabled === true,
      ldap_group_name_attribute: ((b.ldap_group_name_attribute as string) ?? sso.ldap_group_name_attribute).trim() || 'cn',
      saml_idp_metadata_url: ((b as Record<string, unknown>).saml_idp_metadata_url as string ?? sso.saml_idp_metadata_url).trim(),
      saml_idp_metadata_xml_set: sso.saml_idp_metadata_xml_set || !!((b as Record<string, unknown>).saml_idp_metadata_xml as string)?.trim(),
      saml_acs_url: ((b as Record<string, unknown>).saml_acs_url as string ?? sso.saml_acs_url).trim(),
      saml_require_signed_assertions: (b as Record<string, unknown>).saml_require_signed_assertions !== false,
      saml_clock_skew_seconds: typeof (b as Record<string, unknown>).saml_clock_skew_seconds === 'number' ? (b as Record<string, unknown>).saml_clock_skew_seconds as number : sso.saml_clock_skew_seconds,
      saml_email_attribute: ((b as Record<string, unknown>).saml_email_attribute as string ?? sso.saml_email_attribute).trim(),
      saml_display_name_attribute: ((b as Record<string, unknown>).saml_display_name_attribute as string ?? sso.saml_display_name_attribute).trim(),
      saml_groups_attribute: ((b as Record<string, unknown>).saml_groups_attribute as string ?? sso.saml_groups_attribute).trim(),
      saml_group_sync_enabled: (b as Record<string, unknown>).saml_group_sync_enabled === true,
      saml_group_mapping: Array.isArray((b as Record<string, unknown>).saml_group_mapping) ? (b as Record<string, unknown>).saml_group_mapping as Array<{ idp_group: string; local_group: string }> : sso.saml_group_mapping,
      saml_jit_enabled: (b as Record<string, unknown>).saml_jit_enabled === true,
      saml_jit_require_allowed_domain: (b as Record<string, unknown>).saml_jit_require_allowed_domain !== false,
      saml_button_text_en: ((b as Record<string, unknown>).saml_button_text_en as string ?? sso.saml_button_text_en).trim(),
      saml_button_text_ar: ((b as Record<string, unknown>).saml_button_text_ar as string ?? sso.saml_button_text_ar).trim(),
      oidc_group_sync_enabled: (b as Record<string, unknown>).oidc_group_sync_enabled === true,
      oidc_group_mapping: Array.isArray((b as Record<string, unknown>).oidc_group_mapping) ? (b as Record<string, unknown>).oidc_group_mapping as Array<{ idp_group: string; local_group: string }> : sso.oidc_group_mapping,
      oidc_client_secret_expires_at: ((b as Record<string, unknown>).oidc_client_secret_expires_at as string ?? sso.oidc_client_secret_expires_at).trim(),
      saml_idp_slo_url: ((b as Record<string, unknown>).saml_idp_slo_url as string ?? sso.saml_idp_slo_url).trim(),
      oidc_issuer_url: ((b as Record<string, unknown>).oidc_issuer_url as string ?? sso.oidc_issuer_url).trim(),
      ldap_ca_certificate_set: (b as Record<string, unknown>).clear_ldap_ca_certificate ? false : sso.ldap_ca_certificate_set || !!((b as Record<string, unknown>).ldap_ca_certificate as string)?.trim(),
      enforce_sso: (b as Record<string, unknown>).enforce_sso === true,
      link_consent_required: (b as Record<string, unknown>).link_consent_required !== false,
      scim_enabled: (b as Record<string, unknown>).scim_enabled === true,
      is_set: true,
      version: sso.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id },
    });
    const j = ssoView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.delete(`${B}/settings/sso`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request).catch(() => ({} as { reason?: string }));
    const reason = (b.reason ?? new URL(request.url).searchParams.get('reason') ?? '').trim();
    if (reason.length < 3 || reason.length > 1000) return fields({ path: '/reason', code: 'required' });
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, sso.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (!sso.is_set) return problem(409, 'invalid_transition', 'The SSO settings are not saved, so there is nothing to delete.');
    Object.assign(sso, JSON.parse(JSON.stringify(SSO_DEFAULTS)) as typeof sso, { is_set: false, version: 0, updated_at: null, updated_by: null });
    const j = ssoView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.post(`${B}/settings/sso/test-connection`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ provider?: unknown }>(request);
    if (b.provider !== 'oidc' && b.provider !== 'saml' && b.provider !== 'scim' && b.provider !== 'ldap') return fields({ path: '/provider', code: 'invalid' });
    const ok = b.provider === 'oidc' ? !!(sso.tenant_id || sso.oidc_issuer_url) && !!sso.oidc_client_id && sso.client_secret_set
      : b.provider === 'ldap' ? !!sso.ldap_url
      : b.provider === 'saml' ? !!sso.saml_idp_sso_url && !!sso.saml_idp_entity_id && sso.saml_idp_cert_set
      : false;
    return HttpResponse.json({ provider: b.provider, ok, ...(b.provider === 'oidc' ? { client_secret_valid: ok } : {}), detail: ok ? 'Reachable.' : 'Not reachable.', checked_at: new Date().toISOString() });
  }),
  // Identity completion (9633): preset, multiple SAML IdPs, consent linking, Identity aggregate.
  http.get(`${B}/settings/m365-sso`, () => { const g = needAdmin(); if (g) return g; const j = m365View(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/m365-sso`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ config?: Record<string, unknown>; reason?: string }>(request);
    if (!b.config || (b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, sso.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    Object.assign(sso, {
      enabled: b.config.enabled === true, tenant_id: String(b.config.tenant_id ?? ''),
      oidc_enabled: b.config.oidc_enabled === true, saml_enabled: b.config.saml_enabled === true,
      scim_enabled: b.config.scim_enabled === true, jit_provision: b.config.jit_provision === true,
      allowed_domains: Array.isArray(b.config.allowed_domains) ? b.config.allowed_domains as string[] : [],
      is_set: true, version: sso.version + 1, updated_at: new Date().toISOString(),
    });
    const j = m365View();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/settings/sso/identity`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({
      preset: m365View(), settings: ssoView(),
      saml: { sp: { entity_id: sso.saml_entity_id, acs_url: sso.saml_acs_url, enabled: sso.saml_enabled, version: sso.version }, items: samlIdps },
      scim: { enabled: false, has_token: false, endpoint: '/api/v1/scim/v2' },
    });
  }),
  http.get(`${B}/settings/integrations/saml`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ sp: { entity_id: sso.saml_entity_id, acs_url: sso.saml_acs_url, enabled: sso.saml_enabled, version: sso.version }, items: samlIdps });
  }),
  http.put(`${B}/settings/integrations/saml/sp`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ entity_id?: string; acs_url?: string; enabled?: boolean; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    sso.saml_entity_id = (b.entity_id ?? '').trim(); sso.saml_acs_url = (b.acs_url ?? '').trim();
    sso.saml_enabled = b.enabled === true; sso.version += 1;
    return HttpResponse.json({ entity_id: sso.saml_entity_id, acs_url: sso.saml_acs_url, enabled: sso.saml_enabled, version: sso.version });
  }),
  http.put(`${B}/settings/integrations/saml/idps/:id`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown> & { reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    const id = params.id === 'new' ? `idp-${samlIdps.length + 1}` : String(params.id);
    const existing = samlIdps.find((i) => i.id === id);
    const row = {
      id, label: String(b.label ?? ''), label_ar: String(b.label_ar ?? ''), sort_order: typeof b.sort_order === 'number' ? b.sort_order : 0, entity_id: String(b.entity_id ?? ''), sso_url: String(b.sso_url ?? ''),
      slo_url: String(b.slo_url ?? ''), cert_set: b.clear_cert === true ? false : !!(b.certificate as string)?.trim() || !!existing?.cert_set,
      cert_fingerprint: (b.certificate as string)?.trim() ? 'a'.repeat(64) : String(existing?.cert_fingerprint ?? ''),
      cert_expires_at: (b.certificate as string)?.trim() ? new Date(Date.now() + 86400000).toISOString() : (existing?.cert_expires_at ?? null),
      nameid_format: String(b.nameid_format ?? ''), email_attribute: String(b.email_attribute ?? 'email'),
      display_name_attribute: String(b.display_name_attribute ?? 'displayName'),
      first_name_attribute: String(b.first_name_attribute ?? 'givenName'),
      last_name_attribute: String(b.last_name_attribute ?? 'surname'),
      groups_attribute: String(b.groups_attribute ?? 'groups'),
      group_sync_enabled: b.group_sync_enabled === true, group_mapping: Array.isArray(b.group_mapping) ? b.group_mapping : [],
      jit_provision: b.jit_provision === true, jit_require_allowed_domain: b.jit_require_allowed_domain !== false,
      enforce_sso: b.enforce_sso === true,
      allowed_domains: Array.isArray(b.allowed_domains) ? b.allowed_domains as string[] : [],
      require_signed_assertions: b.require_signed_assertions !== false,
      clock_skew_seconds: typeof b.clock_skew_seconds === 'number' ? b.clock_skew_seconds : 300,
      metadata_url: String(b.metadata_url ?? ''), metadata_xml_set: !!(b.metadata_xml as string)?.trim(),
      button_text_en: String(b.button_text_en ?? 'Sign in with SAML'), button_text_ar: String(b.button_text_ar ?? 'تسجيل الدخول عبر SAML'),
      enabled: b.enabled === true, version: (existing?.version ?? 0) + 1, linked_users: 0,
      login_url: `${B}/auth/saml/sign-in/${id}`,
    };
    if (existing) Object.assign(existing, row); else samlIdps.push(row);
    return HttpResponse.json(row);
  }),
  http.post(`${B}/settings/integrations/saml/idps/:id/test-connection`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const row = samlIdps.find((i) => i.id === String(params.id));
    if (!row) return problem(404, 'not_found', 'Not found');
    const ok = !!row.sso_url && !!row.entity_id && row.cert_set === true;
    return HttpResponse.json({ provider: 'saml', idp_id: row.id, label: row.label, ok,
      detail: ok ? `${row.label} is complete; certificate valid.` : `${row.label} is not fully configured.`,
      cert_fingerprint: row.cert_fingerprint ?? '', cert_expires_at: row.cert_expires_at ?? null,
      checked_at: new Date().toISOString() });
  }),
  http.delete(`${B}/settings/integrations/saml/idps/:id`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request).catch(() => ({} as { reason?: string }));
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    const at = samlIdps.findIndex((i) => i.id === String(params.id));
    if (at < 0) return problem(404, 'not_found', 'Not found');
    samlIdps.splice(at, 1);
    return HttpResponse.json({ id: String(params.id), deleted: true });
  }),
  http.get(`${B}/auth/saml/providers`, () => HttpResponse.json({
    items: sso.enabled && sso.saml_enabled
      ? samlIdps.filter((i) => i.enabled).map((i) => ({ id: i.id, label: i.label, label_ar: i.label_ar ?? '', sort_order: i.sort_order ?? 0, button_text_en: i.button_text_en, button_text_ar: i.button_text_ar, login_url: `${B}/auth/saml/sign-in/${i.id}` }))
      : [],
  })),
  http.put(`${B}/settings/sso/users/:user_id/link`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ provider?: string; allow?: boolean; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3 || !['oidc', 'saml', 'ldap'].includes(b.provider ?? '')) return fields({ path: '/provider', code: 'invalid' });
    if (!stepUpValid()) return stepUp();
    if (b.allow === true && (ssoLinked.get(String(params.user_id)) ?? []).some((l) => l.provider === b.provider)) {
      return problem(409, 'invalid_transition', 'This account is already linked to single sign-on; consent cannot be granted again.');
    }
    const cur = ssoLinkAllowed.get(String(params.user_id)) ?? { oidc: false, saml: false, ldap: false };
    cur[b.provider as 'oidc' | 'saml' | 'ldap'] = b.allow === true;
    ssoLinkAllowed.set(String(params.user_id), cur);
    return HttpResponse.json({ user_id: String(params.user_id), provider: b.provider, link_allowed: b.allow === true,
      oidc_link_allowed: cur.oidc, saml_link_allowed: cur.saml, ldap_link_allowed: cur.ldap });
  }),
  http.get(`${B}/settings/sso/users/:user_id/link`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const cur = ssoLinkAllowed.get(String(params.user_id)) ?? { oidc: false, saml: false, ldap: false };
    return HttpResponse.json({ user_id: String(params.user_id), email: '', oidc_link_allowed: cur.oidc,
      saml_link_allowed: cur.saml, ldap_link_allowed: cur.ldap, linked: ssoLinked.get(String(params.user_id)) ?? [] });
  }),
  /** 0.15.899 (N-092): access transparency, in memory; the who-viewed types start empty. */
  http.get(`${B}/settings/access-explanation`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url); const userId = u.searchParams.get('user_id') ?? ''; const mod = u.searchParams.get('module') ?? ''; const act = u.searchParams.get('action') ?? '';
    const me = viewer()!;
    const self = userId === uid(me.employee_id ?? '9999');
    if (!self && !isAdmin()) return problem(403, 'action_forbidden', 'Only a System Admin explains someone else\'s access.');
    const allowed = mod === 'sites' && act === 'view';
    return HttpResponse.json({ user: { id: userId, display_name: self ? me.name : 'Mona Fathi', employee_id: '1001' }, module: mod, action: act, allowed,
      sources: allowed ? [{ source: 'assignment', role: 'project_manager', role_name: 'Project Manager', profiles: ['Site management'], grants: ['sites'], regions: '*' }] : [] });
  }),
  http.get(`${B}/settings/access-review`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const mod = new URL(request.url).searchParams.get('module') ?? '';
    return HttpResponse.json({ module: mod, users: [
      { user: { id: '7e7f7c4f-25f2-4c9f-b98a-4cf0f3f1cc7c', display_name: 'Samir Ali', employee_id: '1003' }, system_admin: true, actions: ['view', 'create', 'edit', 'delete', 'approve', 'export', 'import', 'download_documents', 'view_audit', 'administer'] },
      { user: { id: '2b6a6a6c-3d2c-4f0e-9b6c-0d2f0c9b0d11', display_name: 'Mona Fathi', employee_id: '1001' }, system_admin: false, actions: ['view', 'edit'] },
    ] });
  }),
  http.get(`${B}/settings/view-log-settings`, () => { const g = needAdmin(); if (g) return g; const j = viewLogView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/view-log-settings`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ entity_types?: string[]; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (!Array.isArray(b.entity_types)) errs.push({ path: '/entity_types', code: 'required' });
    else if (b.entity_types.some((e) => !['staff', 'site', 'audit'].includes(e))) errs.push({ path: '/entity_types', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, viewLog.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const next = [...new Set(b.entity_types)].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
    if (JSON.stringify(next) === JSON.stringify([...viewLog.entity_types].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)))) return problem(409, 'invalid_transition', 'This is already the who-viewed log setting in force.');
    const v = viewer()!;
    Object.assign(viewLog, { entity_types: next, version: viewLog.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = viewLogView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/settings/view-log`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ rows: [], entity_types: viewLog.entity_types });
  }),
  http.get(`${B}/settings/security-pages-access`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ may_view: true }); }),
  http.get(`${B}/settings/security-role-access`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(secPagesView(), tag(secPages.version)); }),
  http.put(`${B}/settings/security-role-access`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ allowed_role_ids?: unknown; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (!Array.isArray(b.allowed_role_ids)) errs.push({ path: '/allowed_role_ids', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, secPages.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const ids = (b.allowed_role_ids as string[]).slice().sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
    if (ids.join(',') === secPages.allowed.slice().sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).join(',')) return problem(409, 'invalid_transition', 'These are already the security page roles in force.');
    secPages.allowed = ids; secPages.version += 1; secPages.updated_at = new Date().toISOString();
    const v = viewer()!;
    setSecPagesBy({ id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id });
    return HttpResponse.json(secPagesView(), tag(secPages.version));
  }),
  // ------------------------------------------------------------------ 0.15.3822: the warehouse lots option, off by default
  http.get(`${B}/settings/warehouse-lots`, () => { const g = guard(); if (g) return g; const j = whLotsView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/warehouse-lots`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, whLots.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (whLots.enabled === b.enabled) return problem(409, 'invalid_transition', 'This is already the option in force.');
    const v = viewer()!;
    Object.assign(whLots, { enabled: b.enabled, version: whLots.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = whLotsView();
    return HttpResponse.json(j, tag(j.version));
  }),

  http.get(`${B}/settings/security-locks`, () => { const g = guard(); if (g) return g; const j = locksView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/security-locks`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ block_public_sharing?: unknown; disable_export?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['block_public_sharing', 'disable_export', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.block_public_sharing !== 'boolean') errs.push({ path: '/block_public_sharing', code: 'required' });
    if (typeof b.disable_export !== 'boolean') errs.push({ path: '/disable_export', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, locks.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (locks.block_public_sharing === b.block_public_sharing && locks.disable_export === b.disable_export) return problem(409, 'invalid_transition', 'These are already the lock keys in force.');
    const v = viewer()!;
    Object.assign(locks, { block_public_sharing: b.block_public_sharing, disable_export: b.disable_export, version: locks.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = locksView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.15.901 (migration 0901): inbound mail staged as review drafts (off by default)
  http.get(`${B}/settings/email-in-settings`, () => { const g = needAdmin(); if (g) return g; const j = emailInView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/email-in-settings`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; token?: unknown; allowlist?: unknown; require_auth_results?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'token', 'allowlist', 'require_auth_results', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (b.token !== null && typeof b.token !== 'string') errs.push({ path: '/token', code: 'invalid' });
    if (!Array.isArray(b.allowlist) || b.allowlist.some((x) => typeof x !== 'string' || !(/^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/.test(x.trim().toLowerCase()) || /^@[^@\s.]+(?:\.[^@\s.]+)+$/.test(x.trim().toLowerCase())))) errs.push({ path: '/allowlist', code: 'invalid' });
    if (typeof b.require_auth_results !== 'boolean') errs.push({ path: '/require_auth_results', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, emailIn.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const token = b.token === null || b.token === undefined ? emailIn.token : (b.token as string).trim();
    if (b.enabled && token.length < 16) return fields({ path: '/token', code: 'invalid' });
    const list = [...new Set((b.allowlist as string[]).map((x) => x.trim().toLowerCase()).filter(Boolean))].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
    if (emailIn.enabled === b.enabled && emailIn.token === token && JSON.stringify(emailIn.allowlist) === JSON.stringify(list) && emailIn.require_auth_results === b.require_auth_results)
      return problem(409, 'invalid_transition', 'This is already the inbound-mail setting in force.');
    const v = viewer()!;
    Object.assign(emailIn, { enabled: b.enabled, token, allowlist: list, require_auth_results: b.require_auth_results, version: emailIn.version + 1,
      updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = emailInView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/settings/email-in-drafts`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const st = new URL(request.url).searchParams.get('status');
    if (st !== null && !['pending', 'converted', 'discarded'].includes(st)) return fields({ path: '/status', code: 'invalid' });
    const items = emailInDrafts.filter((d) => st === null || d.status === st);
    return HttpResponse.json({ pending_count: emailInDrafts.filter((d) => d.status === 'pending').length, items });
  }),
  http.post(`${B}/settings/email-in-drafts/:id/review`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ action?: unknown; note?: string; record_id?: unknown }>(request);
    const d = emailInDrafts.find((x) => x.id === params.id);
    if (!d) return problem(404, 'not_found', 'No inbound-mail draft with this id.');
    if (b.action !== 'converted' && b.action !== 'discarded') return fields({ path: '/action', code: 'invalid' });
    if ((b.note ?? '').trim().length < 3) return fields({ path: '/note', code: 'required' });
    if (d.status !== 'pending') return problem(409, 'invalid_transition', 'This draft is already reviewed.');
    const v = viewer()!;
    Object.assign(d, { status: b.action, review: { at: new Date().toISOString(), by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id }, note: (b.note ?? '').trim(), record_id: b.action === 'converted' ? (b.record_id as string | null ?? null) : null } });
    return HttpResponse.json({ id: d.id, status: d.status });
  }),

  // ------------------------------------------------------------------ 0.15.193: download lock categories (all off by default)
  http.get(`${B}/settings/download-locks`, () => { const g = guard(); if (g) return g; const j = dlocksView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/download-locks`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const KEYS = ['templates', 'uploaded_files', 'generated_documents'] as const;
    const b = await body<Record<string, unknown> & { reason?: string }>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => ![...KEYS, 'reason'].includes(k as never)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    for (const k of KEYS) if (typeof b[k] !== 'boolean') errs.push({ path: `/${k}`, code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, dlocks.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (KEYS.every((k) => dlocks[k] === b[k])) return problem(409, 'invalid_transition', 'These are already the download locks in force.');
    const v = viewer()!;
    Object.assign(dlocks, { templates: b.templates, uploaded_files: b.uploaded_files, generated_documents: b.generated_documents, version: dlocks.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = dlocksView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.15.192: new-device email code (System Admin only)
  http.get(`${B}/settings/new-device-code`, () => { const g = needAdmin(); if (g) return g; const j = newDeviceView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/new-device-code`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; code_minutes?: unknown; include_admins?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'code_minutes', 'include_admins', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (typeof b.include_admins !== 'boolean') errs.push({ path: '/include_admins', code: 'required' });
    if (typeof b.code_minutes !== 'number' || !Number.isInteger(b.code_minutes) || b.code_minutes < 5 || b.code_minutes > 30) errs.push({ path: '/code_minutes', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, newDeviceState.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (newDeviceState.enabled === b.enabled && newDeviceState.code_minutes === b.code_minutes && newDeviceState.include_admins === b.include_admins) return problem(409, 'invalid_transition', 'These are already the new-device settings.');
    const v = viewer()!;
    Object.assign(newDeviceState, { enabled: b.enabled, code_minutes: b.code_minutes, include_admins: b.include_admins, version: newDeviceState.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = newDeviceView();
    return HttpResponse.json(j, tag(j.version));
  }),
  // ------------------------------------------------------------------ 0.15.194: passkeys (setting: System Admin only; own passkeys: any signed-in person with two-step on)
  http.get(`${B}/settings/passkeys`, () => { const g = needAdmin(); if (g) return g; const j = passkeyView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/passkeys`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, passkeyState.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (b.enabled && !passkeyState.ready) return problem(409, 'invalid_transition', 'The workspace web address is not set.');
    if (passkeyState.enabled === b.enabled) return problem(409, 'invalid_transition', 'This is already the passkey setting.');
    const v = viewer()!;
    Object.assign(passkeyState, { enabled: b.enabled, version: passkeyState.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = passkeyView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/me/passkeys`, () => {
    const g = guard(); if (g) return g;
    const k = db().session!.account;
    return HttpResponse.json({ enabled: passkeyState.enabled, ready: passkeyState.ready, can_add: !!cred(k)?.tf?.on, items: (passkeyState.items[k] ?? []).map(passkeyDto) });
  }),
  http.post(`${B}/me/passkeys/register/options`, () => {
    const g = guard(); if (g) return g;
    const k = db().session!.account;
    if (!passkeyState.enabled || !passkeyState.ready) return problem(409, 'invalid_transition', 'Passkeys are not turned on.');
    if (!cred(k)?.tf?.on) return problem(409, 'invalid_transition', 'Turn on two-step verification first.');
    if (!stepUpValid()) return stepUp();
    return HttpResponse.json({ challenge: 'AAAA', rp: { id: 'localhost', name: 'GSDN' }, user: { id: 'AAAA', name: 'user', displayName: 'user' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }], excludeCredentials: [] });
  }),
  http.post(`${B}/me/passkeys/register/verify`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const k = db().session!.account;
    const b = await body<{ label?: string; response?: { id?: string } }>(request);
    if (!stepUpValid()) return stepUp();
    if (typeof b.label !== 'string' || !b.label.trim() || typeof b.response?.id !== 'string') return fields({ path: '/label', code: 'required' });
    const row: MockPasskey = { id: uid(`pk${Date.now()}`), credential_id: b.response.id, label: b.label.trim(), created_at: new Date().toISOString(), last_used_at: null, device_type: 'multiDevice', backed_up: true };
    (passkeyState.items[k] ??= []).push(row);
    return HttpResponse.json(passkeyDto(row));
  }),
  http.delete(`${B}/me/passkeys/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const list = passkeyState.items[db().session!.account] ?? [];
    const i = list.findIndex((x) => x.id === params.id);
    if (i < 0) return problem(404, 'not_found', 'Not found');
    list.splice(i, 1);
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(`${B}/users/:id/passkeys/revoke`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    const u = db().admin.users.find((x) => (x.local ? x.local.id : uid(x.employee_id)) === params.id);
    if (!u) return problem(404, 'not_found', 'Not found');
    const key = accountKeyOf(u);
    const n = (passkeyState.items[key] ?? []).length;
    delete passkeyState.items[key];
    return HttpResponse.json({ revoked: n });
  }),
  http.post(`${B}/settings/new-device-code/bypass`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ user_id?: unknown; minutes?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    if (typeof b.user_id !== 'string' || b.user_id.length < 8) errs.push({ path: '/user_id', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!stepUpValid()) return stepUp();
    const mins = typeof b.minutes === 'number' ? b.minutes : 30;
    return HttpResponse.json({ until: new Date(Date.now() + mins * 60_000).toISOString() });
  }),
  // ------------------------------------------------------------------ 0.15.191: support access (System Admin only)
  http.get(`${B}/settings/support-access`, () => { const g = needAdmin(); if (g) return g; const j = supportView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/support-access`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; max_hours?: unknown; default_hours?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'max_hours', 'default_hours', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    const okH = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 168;
    if (!okH(b.max_hours)) errs.push({ path: '/max_hours', code: 'invalid' });
    if (!okH(b.default_hours) || (okH(b.max_hours) && b.default_hours > b.max_hours)) errs.push({ path: '/default_hours', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, support.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (support.enabled === b.enabled && support.max_hours === b.max_hours && support.default_hours === b.default_hours) return problem(409, 'invalid_transition', 'These are already the support access settings.');
    const v = viewer()!;
    Object.assign(support, { enabled: b.enabled, max_hours: b.max_hours, default_hours: b.default_hours, version: support.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = supportView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/support-access`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [...supportGrants].reverse().map(supportDto) }); }),
  http.post(`${B}/support-access`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ to_user_id?: unknown; rights?: unknown; hours?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['to_user_id', 'rights', 'hours', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.to_user_id !== 'string' || b.to_user_id.length < 8) errs.push({ path: '/to_user_id', code: 'invalid' });
    if (!Array.isArray(b.rights) || b.rights.length === 0 || !b.rights.every((r) => SUPPORT_RIGHTS.includes(r as string))) errs.push({ path: '/rights', code: 'not_allowed' });
    const hours = b.hours === undefined ? support.default_hours : b.hours;
    if (typeof hours !== 'number' || !Number.isInteger(hours) || hours < 1 || hours > support.max_hours) errs.push({ path: '/hours', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 900) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!stepUpValid()) return stepUp();
    if (!support.enabled) return problem(409, 'invalid_transition', 'Support access is switched off.');
    const v = viewer()!;
    const me = { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id };
    const now = new Date();
    const row: SupportGrant = { id: `sg-${supportGrants.length + 1}-${now.getTime()}`, to: { id: b.to_user_id as string, display_name: 'Support user', employee_id: null }, from: me, rights: b.rights as string[],
      valid_from: now.toISOString(), valid_to: new Date(now.getTime() + (hours as number) * 3_600_000).toISOString(), revoked: false, revoked_at: null, reason: `[support-access] ${(b.reason as string).trim()}` };
    supportGrants.push(row);
    return HttpResponse.json(supportDto(row), { status: 201 });
  }),
  http.post(`${B}/support-access/revoke-all`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string } & Record<string, unknown>>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    let n = 0;
    for (const r of supportGrants) if (!r.revoked && new Date(r.valid_to) > new Date()) { r.revoked = true; r.revoked_at = new Date().toISOString(); n += 1; }
    return HttpResponse.json({ revoked: n });
  }),
  http.post(`${B}/support-access/:id/revoke`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string } & Record<string, unknown>>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    const r = supportGrants.find((x) => x.id === params.id);
    if (!r) return problem(404, 'not_found', 'No such support grant');
    if (r.revoked) return problem(409, 'invalid_transition', 'The support grant is already revoked.');
    r.revoked = true; r.revoked_at = new Date().toISOString();
    return HttpResponse.json(supportDto(r));
  }),

  // ------------------------------------------------------------------ items 118-129: on-prem pull updater + support centre (single survivor #4417)
  http.get(`${B}/settings/updater`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(updaterMockView()); }),
  http.put(`${B}/settings/updater`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    if (typeof b.reason !== 'string' || b.reason.trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    const rest = { ...b }; delete rest.reason; delete rest.report_token_hash;
    Object.assign(updaterMock.settings, rest);
    return HttpResponse.json(updaterMockView());
  }),
  http.post(`${B}/settings/updater/host-token`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const body = await request.json() as { reason?: string };
    if (!body.reason) return HttpResponse.json({ code: 'validation_failed' }, { status: 422 });
    return HttpResponse.json({ token: 'mock-host-token-shown-once', note: 'Shown once.' }, { status: 201 });
  }),
  http.post(`${B}/settings/updater/approve`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ version?: string; reason?: string } & Record<string, unknown>>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    if (updaterMock.settings.mode === 'off' || updaterMock.settings.mode === 'check_only') return problem(409, 'invalid_transition', `updater.mode is ${String(updaterMock.settings.mode)}`);
    const run = { id: `ur-${updaterMock.runs.length + 1}`, kind: 'approve', state: 'approved', from_version: null,
      to_version: b.version ?? '', source: 'pull', detail: null, created_at: new Date().toISOString(), finished_at: null };
    updaterMock.runs.unshift(run);
    return HttpResponse.json(run, { status: 201 });
  }),
  http.post(`${B}/settings/updater/import`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string } & Record<string, unknown>>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    if (!updaterMock.settings.allow_airgapped_import) return problem(409, 'invalid_transition', 'Air-gapped import is switched off');
    const run = { id: `ur-${updaterMock.runs.length + 1}`, kind: 'import', state: 'approved', from_version: null,
      to_version: '', source: 'airgapped', detail: null, created_at: new Date().toISOString(), finished_at: null };
    updaterMock.runs.unshift(run);
    return HttpResponse.json(run, { status: 201 });
  }),
  http.post(`${B}/updater/claim`, () => HttpResponse.json({ settings: updaterMock.settings, claimed_at: new Date().toISOString() })),
  http.post(`${B}/updater/report`, () => HttpResponse.json({ ok: true })),
  http.get(`${B}/support-centre/config`, () => HttpResponse.json({ ...supportCentreMock, can_open_ticket: supportCentreMock.ticketing_enabled, is_system_admin: true })),
  http.get(`${B}/settings/support-centre`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ settings: supportCentreMock, webhook_secret_set: false }); }),
  http.put(`${B}/settings/support-centre`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    if (typeof b.reason !== 'string' || b.reason.trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    const rest = { ...b }; delete rest.reason; delete rest.webhook_secret;
    Object.assign(supportCentreMock, rest);
    return HttpResponse.json({ settings: supportCentreMock, webhook_secret_set: false });
  }),
  http.post(`${B}/support-centre/diagnostics/preview`, async ({ request }) => {
    const b = await body<{ diagnostics?: unknown } & Record<string, unknown>>(request);
    return HttpResponse.json({ diagnostics: b.diagnostics ?? {} });
  }),
  http.get(`${B}/support-centre/tickets`, () => HttpResponse.json({ items: supportTicketsMock })),
  http.post(`${B}/support-centre/tickets`, async ({ request }) => {
    if (!supportCentreMock.ticketing_enabled) return problem(409, 'invalid_transition', 'Support ticketing is switched off');
    const b = await body<Record<string, unknown>>(request);
    const row = supportTicketMock(b);
    supportTicketsMock.unshift(row);
    return HttpResponse.json(row, { status: 201 });
  }),
  http.get(`${B}/support-centre/tickets/:id`, ({ params }) => {
    const row = supportTicketsMock.find((x) => x.id === params.id);
    return row ? HttpResponse.json(row) : problem(404, 'not_found', 'No such ticket');
  }),
  http.post(`${B}/support-centre/tickets/:id/attachments`, async ({ request, params }) => {
    const row = supportTicketsMock.find((x) => x.id === params.id) as { attachments: Record<string, unknown>[] } | undefined;
    if (!row) return problem(404, 'not_found', 'No such ticket');
    const b = await body<{ name?: string; content_type?: string; content_base64?: string } & Record<string, unknown>>(request);
    const raw = atob(b.content_base64 ?? '');
    if (raw.includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE')) return fields({ path: '/file', code: 'infected' });
    const att = { id: `sa-${row.attachments.length + 1}`, name: b.name ?? 'attachment', content_type: b.content_type ?? 'application/octet-stream',
      size_bytes: raw.length, sha256: 'a'.repeat(64), scan_state: 'clean' };
    row.attachments.push(att);
    return HttpResponse.json(att, { status: 201 });
  }),
  http.post(`${B}/support-centre/tickets/:id/send`, async ({ request, params }) => {
    const row = supportTicketsMock.find((x) => x.id === params.id) as { state: string; sent_at: string | null; deliveries: Record<string, unknown>[] } | undefined;
    if (!row) return problem(404, 'not_found', 'No such ticket');
    const b = await body<{ reason?: string } & Record<string, unknown>>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    row.state = 'sent'; row.sent_at = new Date().toISOString();
    return HttpResponse.json({ ticket: row, deliveries: row.deliveries, file_fallback: true });
  }),
  http.post(`${B}/support-centre/tickets/:id/transition`, async ({ request, params }) => {
    const row = supportTicketsMock.find((x) => x.id === params.id) as { state: string; updated_at: string } | undefined;
    if (!row) return problem(404, 'not_found', 'No such ticket');
    const b = await body<{ to?: string; reason?: string } & Record<string, unknown>>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    row.state = b.to ?? row.state; row.updated_at = new Date().toISOString();
    return HttpResponse.json(row);
  }),
  http.get(`${B}/support-centre/tickets/:id/file`, ({ params }) => {
    const row = supportTicketsMock.find((x) => x.id === params.id);
    return row ? HttpResponse.json({ filename: `${String(row.ref)}.json`, content: JSON.stringify({ ticket: row }, null, 2) })
      : problem(404, 'not_found', 'No such ticket');
  }),
  http.post(`${B}/support-access/break-glass`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; hours?: number } & Record<string, unknown>>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    return HttpResponse.json({ id: 'bg-1', state: 'active',
      expires_at: new Date(Date.now() + Math.min(b.hours ?? 1, 24) * 3_600_000).toISOString() }, { status: 201 });
  }),

  // ------------------------------------------------------------------ 0.15.730: guest access (System Admin only)
  http.get(`${B}/settings/guest-access`, () => { const g = needAdmin(); if (g) return g; const j = guestView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/guest-access`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; max_days?: unknown; default_days?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'max_days', 'default_days', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    const okD = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 365;
    if (!okD(b.max_days)) errs.push({ path: '/max_days', code: 'invalid' });
    if (!okD(b.default_days) || (okD(b.max_days) && b.default_days > b.max_days)) errs.push({ path: '/default_days', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 900) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, guestCfg.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const v = viewer()!;
    Object.assign(guestCfg, { enabled: b.enabled, max_days: b.max_days, default_days: b.default_days, version: guestCfg.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = guestView();
    return HttpResponse.json(j, tag(j.version));
  }),
  // ------------------------------------------------------------------ 12708: contractors/vendors external gateway (System Admin only, off by default)
  http.get(`${B}/settings/external-gateway`, () => { const g = needAdmin(); if (g) return g; const j = extGatewayView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/external-gateway`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; invite_ttl_hours?: unknown; default_assignment_days?: unknown; max_assignment_days?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'invite_ttl_hours', 'default_assignment_days', 'max_assignment_days', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    const okN = (n: unknown, lo: number, hi: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi;
    if (!okN(b.invite_ttl_hours, 1, 72)) errs.push({ path: '/invite_ttl_hours', code: 'invalid' });
    if (!okN(b.max_assignment_days, 1, 730)) errs.push({ path: '/max_assignment_days', code: 'invalid' });
    if (!okN(b.default_assignment_days, 1, 730) || (okN(b.max_assignment_days, 1, 730) && b.default_assignment_days > b.max_assignment_days)) errs.push({ path: '/default_assignment_days', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 900) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, extGatewayCfg.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const v = viewer()!;
    Object.assign(extGatewayCfg, { enabled: b.enabled, invite_ttl_hours: b.invite_ttl_hours, default_assignment_days: b.default_assignment_days, max_assignment_days: b.max_assignment_days, version: extGatewayCfg.version + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = extGatewayView();
    return HttpResponse.json(j, tag(j.version));
  }),
  http.get(`${B}/external-gateway/identities`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  http.get(`${B}/external-gateway/invitations`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  http.get(`${B}/guests`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [...guestRows].reverse().map(guestDto) }); }),
  http.post(`${B}/guests`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ email?: unknown; display_name?: unknown; regions?: unknown; modules?: unknown; days?: unknown; note?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['email', 'display_name', 'regions', 'modules', 'days', 'note', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.email !== 'string' || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(b.email)) errs.push({ path: '/email', code: 'invalid' });
    if (typeof b.display_name !== 'string' || !b.display_name.trim()) errs.push({ path: '/display_name', code: 'required' });
    if (!Array.isArray(b.regions) || b.regions.length === 0) errs.push({ path: '/regions', code: 'invalid' });
    if (!Array.isArray(b.modules) || b.modules.length === 0 || !b.modules.every((m) => GUEST_MODULES.includes(m as string))) errs.push({ path: '/modules', code: 'not_allowed' });
    const days = b.days === undefined ? guestCfg.default_days : b.days;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > guestCfg.max_days) errs.push({ path: '/days', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 900) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!stepUpValid()) return stepUp();
    if (!guestCfg.enabled) return problem(409, 'invalid_transition', 'Guest access is switched off.');
    const now = new Date();
    const row: GuestRow = { user_id: `gu-${guestRows.length + 1}-${now.getTime()}`, display_name: (b.display_name as string).trim(), email: (b.email as string).toLowerCase(), note: typeof b.note === 'string' ? b.note : null,
      expires_at: new Date(now.getTime() + (days as number) * 86_400_000).toISOString(), created_at: now.toISOString(), ended_at: null, end_reason: null, regions: b.regions as number[], modules: b.modules as string[] };
    guestRows.push(row);
    return HttpResponse.json({ guest: guestDto(row), temporary_password: 'Tmp-guest-sample' }, { status: 201 });
  }),
  http.post(`${B}/guests/:user_id/expiry`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ expires_at?: string; reason?: string } & Record<string, unknown>>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    const r = guestRows.find((x) => x.user_id === params.user_id);
    if (!r) return problem(404, 'not_found', 'No such guest');
    if (r.ended_at) return problem(409, 'invalid_transition', 'The guest is already ended.');
    const t = new Date(b.expires_at ?? '');
    if (Number.isNaN(t.getTime()) || t.getTime() > Date.now() + guestCfg.max_days * 86_400_000) return fields({ path: '/expires_at', code: 'invalid' });
    r.expires_at = t.toISOString();
    return HttpResponse.json(guestDto(r));
  }),
  http.post(`${B}/guests/:user_id/end`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string } & Record<string, unknown>>(request);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!stepUpValid()) return stepUp();
    const r = guestRows.find((x) => x.user_id === params.user_id);
    if (!r) return problem(404, 'not_found', 'No such guest');
    if (r.ended_at) return problem(409, 'invalid_transition', 'The guest is already ended.');
    r.ended_at = new Date().toISOString(); r.end_reason = (b.reason ?? '').trim();
    return HttpResponse.json(guestDto(r));
  }),

  // ------------------------------------------------------------------ 0.15.232 (0243): the workspace logo of the identity
  http.put(`${B}/settings/identity/logo`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const f = await request.formData();
    const file = f.get('file') as { type?: string; size?: number; arrayBuffer?: () => Promise<ArrayBuffer> } | null;
    const reason = String(f.get('reason') ?? '');
    const errs: { path: string; code: string }[] = [];
    const okMime = (m: string) => ['image/png', 'image/jpeg', 'image/svg+xml', 'image/webp'].includes(m);
    // duck-typed: the multipart parser's File is not always the window File
    if (!file || typeof file.arrayBuffer !== 'function' || !file.size) errs.push({ path: '/file', code: 'required' });
    else if (!okMime(String(file.type)) || file.size > 262144) errs.push({ path: '/file', code: 'invalid' });
    if (reason.trim().length < 3 || reason.length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (identity().logo && !request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, identity().logo?.version ?? -1); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const v = viewer()!;
    const bytes = new Uint8Array(await file!.arrayBuffer!());
    putUiAssetBytes('logo', String(file!.type), bytes);
    identity().logo = { key: 'logo', mime: String(file!.type), enabled: true, show_on_login: identity().logo?.show_on_login ?? false, use_as_favicon: identity().logo?.use_as_favicon ?? false, version: (identity().logo?.version ?? 0) + 1, updated_at: new Date().toISOString(),
      updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } };
    save();
    return HttpResponse.json(identity().logo, tag(identity().logo!.version));
  }),
  http.patch(`${B}/settings/identity/logo`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!identity().logo) return fields({ path: '/key', code: 'not_found' });
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, identity().logo!.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (identity().logo!.enabled === b.enabled) return problem(409, 'invalid_transition', 'The logo is already in this state.');
    identity().logo!.enabled = b.enabled as boolean; identity().logo!.version += 1; identity().logo!.updated_at = new Date().toISOString();
    save();
    return HttpResponse.json(identity().logo, tag(identity().logo!.version));
  }),
  http.patch(`${B}/settings/identity/logo/display`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ show_on_login?: unknown; use_as_favicon?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['show_on_login', 'use_as_favicon', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.show_on_login !== 'boolean') errs.push({ path: '/show_on_login', code: 'required' });
    if (typeof b.use_as_favicon !== 'boolean') errs.push({ path: '/use_as_favicon', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!identity().logo) return fields({ path: '/key', code: 'not_found' });
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, identity().logo!.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const l = identity().logo!;
    if (l.show_on_login === b.show_on_login && l.use_as_favicon === b.use_as_favicon) return problem(409, 'invalid_transition', 'The logo is already shown this way.');
    l.show_on_login = b.show_on_login as boolean; l.use_as_favicon = b.use_as_favicon as boolean; l.version += 1; l.updated_at = new Date().toISOString();
    save();
    return HttpResponse.json(l, tag(l.version));
  }),
  http.put(`${B}/settings/identity/product-name`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ name?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['name', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    const n = typeof b.name === 'string' ? b.name.trim() : '';
    if (typeof b.name !== 'string') errs.push({ path: '/name', code: 'required' });
    else if (n.length < 2 || n.length > 60 || [...n].some((c) => c.charCodeAt(0) < 32)) errs.push({ path: '/name', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, productName.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (productName.name === n) return problem(409, 'invalid_transition', 'This is already the product name.');
    productName.name = n; productName.version += 1;
    return HttpResponse.json(productNameView(), tag(productName.version));
  }),
  http.get(`${B}/ui/public/product-name`, () => HttpResponse.json(productNameView(), { headers: { 'Cache-Control': 'public, max-age=30', ETag: `"${productName.version}"` } })),
  http.get(`${B}/ui/public/manifest`, () => HttpResponse.json({ name: productName.name, short_name: productName.name.length <= 12 ? productName.name : productName.name.split(/\s+/).filter(Boolean).map((w) => w[0]!.toUpperCase()).join(''), start_url: '/field', scope: '/', display: 'standalone' },
    { headers: { 'Content-Type': 'application/manifest+json' } })),
  // Public reads (no session): only for an enabled logo whose purpose an admin switched on (both off by default).
  http.get(`${B}/ui/public/identity`, () => {
    const l = identity().logo;
    const on = (k: 'show_on_login' | 'use_as_favicon') => (l && l.enabled && l[k] ? { version: l.version, mime: l.mime } : null);
    return HttpResponse.json({ login: on('show_on_login'), favicon: on('use_as_favicon') }, { headers: { 'Cache-Control': 'public, max-age=30' } });
  }),
  http.get(`${B}/ui/public/logo/:purpose`, ({ params }) => {
    const l = identity().logo; const a = uiAssetBytesOf('logo');
    const k = params.purpose === 'login' ? 'show_on_login' : params.purpose === 'favicon' ? 'use_as_favicon' : null;
    if (!a || !l || !k || !l.enabled || !l[k]) return problem(404, 'not_found', 'The resource does not exist or is not visible to you.');
    return new HttpResponse(a.bytes, { headers: { 'Content-Type': a.mime, ETag: `"${l.version}"` } });
  }),
  http.get(`${B}/ui/assets/:key`, ({ params }) => {
    const g = guard(); if (g) return g;
    const key = String(params.key);
    const meta = identity().logo;
    const a = uiAssetBytesOf(key);
    if (!a || !meta || meta.key !== key || !meta.enabled) return problem(404, 'not_found', 'The resource does not exist or is not visible to you.');
    return new HttpResponse(a.bytes, { headers: { 'Content-Type': a.mime, ETag: `"${meta.version}"` } });
  }),

  // ------------------------------------------------------------------ 0.15.312: operational limits
  http.get(`${B}/settings/training-mode`, () => { const g = guard(); if (g) return g; const j = trainingView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/training-mode`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ on?: unknown; text_en?: unknown; text_ar?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['on', 'text_en', 'text_ar', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (typeof b.on !== 'boolean') errs.push({ path: '/on', code: 'required' });
    for (const k of ['text_en', 'text_ar'] as const) if (b[k] !== undefined && (typeof b[k] !== 'string' || (b[k] as string).length > 200)) errs.push({ path: `/${k}`, code: 'too_long' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, training.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const en = String(b.text_en ?? '').trim(), ar = String(b.text_ar ?? '').trim();
    if (training.on === b.on && training.text_en === en && training.text_ar === ar) return problem(409, 'invalid_transition', 'This is already the training mode in force.');
    const v = viewer()!;
    Object.assign(training, { on: b.on as boolean, text_en: en, text_ar: ar, version: training.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = trainingView();
    return HttpResponse.json(j, tag(j.version));
  }),
  // ------------------------------------------------------------------ files and exports limits (contract 0.15.2771)
  http.get(`${B}/settings/file-limits`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ...settingsState.flState, ranges: FL_RANGES, environment: flEnv }, tag(settingsState.flState.version)); }),
  http.put(`${B}/settings/file-limits`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.flState.version); if (p) return p;
    const b = (await request.json()) as Record<string, unknown> & { reason?: string };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    for (const [k, r] of Object.entries(FL_RANGES)) { const v = b[k]; if (!Number.isInteger(v) || (v as number) < r.min || (v as number) > r.max) errs.push({ path: `/${k}`, code: 'invalid' }); }
    if (errs.length) return fields(...errs);
    setFlState({ ...settingsState.flState, company_file_max_mb: b.company_file_max_mb as number, media_export_max_items: b.media_export_max_items as number, presence_minutes: b.presence_minutes as number, finance_scan_max_rows: b.finance_scan_max_rows as number, version: settingsState.flState.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json({ ...settingsState.flState, ranges: FL_RANGES, environment: flEnv }, tag(settingsState.flState.version));
  }),
  // ------------------------------------------------------------------ unified engines settings (contract 0.15.10900)
  http.get(`${B}/engines/settings`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(settingsState.enginesState, tag(settingsState.enginesState.version)); }),
  http.put(`${B}/engines/settings`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.enginesState.version); if (p) return p;
    const b = (await request.json()) as { import?: Record<string, unknown>; export?: Record<string, unknown>; templates?: Record<string, unknown>; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    const bool = (path: string, v: unknown) => { if (typeof v !== 'boolean') errs.push({ path, code: 'invalid' }); };
    const int = (path: string, v: unknown, min: number, max: number) => { if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) errs.push({ path, code: 'invalid' }); };
    bool('/import/enabled', b.import?.enabled); bool('/import/inbox_enabled', b.import?.inbox_enabled); int('/import/paste_max_rows', b.import?.paste_max_rows, 1, 50000);
    bool('/export/enabled', b.export?.enabled); bool('/export/notify_on_done', b.export?.notify_on_done); int('/export/retention_days', b.export?.retention_days, 1, 90);
    bool('/templates/enabled', b.templates?.enabled); bool('/templates/render_preview', b.templates?.render_preview); bool('/templates/sanitize_html', b.templates?.sanitize_html);
    if (errs.length) return fields(...errs);
    setEnginesState({ import: b.import as typeof settingsState.enginesState.import, export: b.export as typeof settingsState.enginesState.export, templates: b.templates as typeof settingsState.enginesState.templates, version: settingsState.enginesState.version + 1, can_edit: true });
    return HttpResponse.json(settingsState.enginesState, tag(settingsState.enginesState.version));
  }),
  // ------------------------------------------------------------------ settings lists and inheritance (contract 0.15.9152, P-18)
  http.get(`${B}/settings/scoped`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const u = new URL(request.url); const scope = u.searchParams.get('scope') ?? '';
    if (!SC_SCOPES.includes(scope)) return fields({ path: '/scope', code: 'invalid' });
    if (scope === 'global') return HttpResponse.json({ scope, items: [{ key: 'files.limits', value: { company_file_max_mb: settingsState.flState.company_file_max_mb }, updated_at: null }] });
    const own = scOwner(scope, u.searchParams.get('project'), u.searchParams.get('user'), u.searchParams.get('device'));
    if (scope !== 'system' && !own) return fields({ path: `/${scope}`, code: 'required' });
    return HttpResponse.json({ scope, items: scRows.filter((r) => r.scope === scope && r.owner === own).map(({ key, value, owner, updated_at }) => ({ key, value, scope_project: scope === 'project' ? owner : null, scope_user: scope === 'user' ? owner : null, scope_device: scope === 'device' ? owner : null, updated_at })) });
  }),
  http.put(`${B}/settings/scoped`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { reason?: string; key?: string; scope?: string; project?: string; user?: string; device?: string; value?: unknown };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (!b.key || !b.key.trim()) errs.push({ path: '/key', code: 'invalid' });
    if (!b.scope || !SC_SCOPES.includes(b.scope) || b.scope === 'global') errs.push({ path: '/scope', code: 'invalid' });
    if (b.value === undefined) errs.push({ path: '/value', code: 'required' });
    const own = scOwner(b.scope ?? '', b.project, b.user, b.device);
    if (b.scope && b.scope !== 'system' && b.scope !== 'global' && !own) errs.push({ path: `/${b.scope}`, code: 'required' });
    if (errs.length) return fields(...errs);
    const i = scRows.findIndex((r) => r.scope === b.scope && r.owner === own && r.key === b.key);
    const row = { key: b.key as string, scope: b.scope as string, owner: own, value: b.value, updated_at: new Date().toISOString() };
    if (i >= 0) scRows[i] = row; else scRows.push(row);
    return HttpResponse.json({ key: row.key, scope: row.scope, value: row.value });
  }),
  http.delete(`${B}/settings/scoped`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { reason?: string; key?: string; scope?: string; project?: string; user?: string; device?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    const own = scOwner(b.scope ?? '', b.project, b.user, b.device);
    const i = scRows.findIndex((r) => r.scope === b.scope && r.owner === own && r.key === b.key);
    if (i >= 0) scRows.splice(i, 1);
    return HttpResponse.json({ key: b.key, scope: b.scope, deleted: i >= 0 });
  }),
  http.get(`${B}/settings/ui-prefs`, () => { const g = guard(); if (g) return g; return HttpResponse.json(settingsSidebarState); }),
  http.put(`${B}/settings/ui-prefs`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const h = request.headers.get('If-Match');
    if (!h) return problem(428, 'precondition_required', 'If-Match is required');
    if (Number(h.replace(/"/g, '')) !== settingsSidebarState.version) return problem(412, 'precondition_failed', 'The profile changed; reload and retry');
    const b = (await request.json()) as { settings_sidebar?: Record<string, unknown> };
    settingsSidebarState = { settings_sidebar: b.settings_sidebar ?? {}, version: settingsSidebarState.version + 1 };
    return HttpResponse.json(settingsSidebarState);
  }),
  http.get(`${B}/settings/resolved`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const u = new URL(request.url); const key = u.searchParams.get('key') ?? '';
    const v = viewer(); const me = v ? uid(v.employee_id ?? '9999') : null; // the session user id (sessionBody)
    const pick = (scope: string, own: string | null) => scRows.find((r) => r.scope === scope && r.owner === own && r.key === key);
    const hit = (me && pick('user', me)) || pick('device', u.searchParams.get('device')) || pick('project', u.searchParams.get('project')) || pick('system', null);
    return HttpResponse.json(hit ? { key, found: true, value: hit.value, scope: hit.scope } : { key, found: false, value: null, scope: null });
  }),
  // ------------------------------------------------------------------ settings registry + engine (contracts 0.15.9639, 0.15.9640, 0.15.9642)
  http.get(`${B}/settings/registry`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(regBody()); }),
  http.get(`${B}/settings/registry/completeness`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ complete: true, total_registered: regItems.length, in_settings_missing: [], in_system_values_missing: [], in_scoped_missing: [], rows_missing_owner: [], rows_missing_screen: [], no_screen: [] }); }),
  http.post(`${B}/settings/registry`, async () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(regBody(), { status: 201 }); }),
  http.put(`${B}/settings/registry/:key`, async () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(regBody()); }),
  http.get(`${B}/settings/engine/where-used`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: regItems.map((i) => ({ key: i.key, group: i.group, section: i.editor.section, screen: i.screen, consumers: i.consumers })), total: regItems.length }); }),
  http.get(`${B}/settings/group-values`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ tabs: {}, impacts: [] }); }),
  http.get(`${B}/settings/where-used/:key`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ key: String(params.key), scope: 'portfolio', effective: null, impact: null, projects: { total: 0, limit: 50, offset: 0, items: [] }, gates: [], projects_note: null }); }),
  http.get(`${B}/settings/engine/defaults`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [], limits: { retention_note: 'Retention may delete the earliest audit rows; then shipped is the oldest kept before, not the true shipped value.', never_saved_invisible: 'A setting that was never saved and is not declared in the registry does not appear here; a declared key appears with its registry default.', creation_rows_excluded: 'A creation row with no before is excluded from the shipped basis; the declared registry default is the fallback basis.', scoped_and_personal: 'Scoped settings and personal-appearance settings get no Changed dot; the section comes from the registry editor declaration.' } }); }),
  http.get(`${B}/settings/engine/search`, ({ request }) => { const g = needAdmin(); if (g) return g; const q = (new URL(request.url).searchParams.get('q') ?? '').toLowerCase(); return HttpResponse.json({ items: regItems.filter((i) => !q || i.key.toLowerCase().includes(q) || i.group.toLowerCase().includes(q)).map((i) => ({ key: i.key, group: i.group, kind: i.kind, section: i.editor.section ?? null, screen: i.screen })) }); }),
  http.get(`${B}/settings/engine/constants`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: regItems.filter((i) => i.group === 'constants').map((i) => ({ key: i.key, label_en: i.editor.label_en ?? null, label_ar: i.editor.label_ar ?? null, override: false })) }); }),
  http.get(`${B}/settings/engine/matrix`, () => { const g = needAdmin(); if (g) return g; const domains = [...new Set(regItems.map((i) => i.group))]; return HttpResponse.json({ domains: domains.map((d) => ({ domain: d, keys: regItems.filter((i) => i.group === d).length, missing_owner: regItems.filter((i) => i.group === d && !i.owner_door).length, missing_consumers: regItems.filter((i) => i.group === d && !(i.consumers ?? []).length).length, missing_screen: regItems.filter((i) => i.group === d && !i.screen).length })), items: regItems.map((i) => ({ key: i.key, domain: i.group, definitions: 1, owner_door: i.owner_door, complete: Boolean(i.owner_door && (i.consumers ?? []).length && i.screen) })), summary: { total: regItems.length, domains: domains.length, missing_owner: regItems.filter((i) => !i.owner_door).map((i) => i.key) } }); }),
  http.post(`${B}/settings/engine/rollback`, async ({ request }) => { const g = needAdmin(); if (g) return g; const b = (await request.json()) as { key?: string; scope?: string; reason?: string }; if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' }); const item = regItems.find((i) => i.key === b.key); if (item && b.scope === 'global') { item.current_value = item.default; item.is_set = false; item.value_version = 0; } return HttpResponse.json({ key: b.key, scope: b.scope, rolled_back: true, falls_back_to: 'next_layer_then_registry_default' }); }),
  http.get(`${B}/settings/engine/keys`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: regItems.map((i) => ({ key: i.key, group: i.group, kind: i.kind, guarded: false, label_en: i.editor.label_en ?? null, label_ar: i.editor.label_ar ?? null, section: i.editor.section ?? null, screen: i.screen, owner_door: i.owner_door, scopes: i.scopes, sensitive: i.sensitive })) }); }),
  http.get(`${B}/settings/engine/coverage`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ total_keys: regItems.length, labelled_keys: regItems.length, screened_keys: regItems.filter((i) => i.screen && i.screen !== 'no screen').length, guarded_keys: 0, owned_keys: regItems.filter((i) => i.owner_door).length, central_guard_triggers: 1, domain_settings_rows: 0, settings_history_rows: 0 }); }),
  http.get(`${B}/settings/engine/value`, () => problem(404, 'not_found', 'Not found')),
  http.put(`${B}/settings/engine/value`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { key?: string; scope?: string; value?: unknown; reason?: string };
    const item = regItems.find((i) => i.key === b.key);
    if (!item) return fields({ path: '/key', code: 'unregistered' });
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (b.key === 'notify_admins.cooldown_minutes' && !(typeof b.value === 'number' && Number.isInteger(b.value) && b.value >= 1 && b.value <= 1440))
      return fields({ path: '/value', code: 'invalid' });
    if (b.scope === 'global') { item.current_value = b.value; item.value = typeof b.value === 'string' ? b.value : JSON.stringify(b.value); item.is_set = true; item.value_version += 1; }
    return HttpResponse.json({ key: b.key, scope: b.scope, value: b.value, version: item.value_version });
  }),
  http.delete(`${B}/settings/engine/value`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { key?: string; scope?: string; reason?: string };
    const item = regItems.find((i) => i.key === b.key);
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (item && b.scope === 'global') { item.current_value = item.default; item.is_set = false; item.value_version = 0; }
    return HttpResponse.json({ key: b.key, scope: b.scope, deleted: true });
  }),
  // ------------------------------------------------------------------ PMO type (PMO-13, decision PMO-D01)
  http.get(`${B}/settings/pmo-type`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json(pmoTypeView());
  }),
  http.put(`${B}/settings/pmo-type`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { reason?: string; type?: string; governance_limits?: Partial<typeof settingsState.pmoLimitsState> };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (!PMO_TYPE_VALUES.includes(b.type ?? '')) errs.push({ path: '/type', code: 'invalid' });
    if (errs.length) return fields(...errs);
    const prev = settingsState.pmoTypeState.type;
    setPmoTypeState({ type: b.type as PmoType, version: settingsState.pmoTypeState.version + 1, source: 'global' });
    if (b.governance_limits) setPmoLimitsState({ ...settingsState.pmoLimitsState, ...b.governance_limits, version: settingsState.pmoLimitsState.version + 1 });
    return HttpResponse.json({ type: settingsState.pmoTypeState.type, governance: PMO_TYPE_GOV[settingsState.pmoTypeState.type], previous_type: prev, source: 'global', governance_limits: settingsState.pmoLimitsState });
  }),
  // ------------------------------------------------------------------ carry open meeting actions (contract 0.15.6021)
  // ------------------------------------------------------------------ Connect Mobile full settings contract (contract 0.15.9732)
  http.get(`${B}/settings/connect-mobile-features`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...settingsState.cmState, can_edit: isAdmin() }, tag(settingsState.cmState.version)); }),
  http.get(`${B}/connect-mobile/app-releases`, () => { const g = guard(); if (g) return g; const open = settingsState.cmState.enabled === true && settingsState.cmState.kill_switch !== true; const direct = (settingsState.cmState.settings as { distribution?: { directDownloadEnabled?: boolean } }).distribution?.directDownloadEnabled === true; const items = settingsState.mpaRels.filter((r) => r.enabled && r.scan_status === 'scan_pass' && ['mobile:connect-mobile-android', 'mobile:connect-mobile-ios'].includes(r.card_key) && (isAdmin() || (open && (r.card_key !== 'mobile:connect-mobile-android' || direct)))).map((r) => ({ card_key: r.card_key, version: r.version, fingerprint: r.fingerprint, changelog_en: r.changelog_en, changelog_ar: r.changelog_ar, scan_status: r.scan_status, enabled: r.enabled })); return HttpResponse.json({ items }); }),
  http.put(`${B}/settings/connect-mobile-features`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.cmState.version); if (p) return p;
    const b = (await request.json()) as { value?: Record<string, unknown>; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    const value = b.value ?? {};
    for (const k of Object.keys(value)) {
      const cmText = ['push_apns_team_id', 'push_apns_key_id', 'push_fcm_project_id'];
      if (!['enabled', 'install_prompt', 'android_capacitor', 'ios_capacitor', 'settings', 'push_apns_enabled', 'push_fcm_enabled', 'push_apns_sandbox', ...cmText].includes(k)) errs.push({ path: `/value/${k}`, code: 'unknown_field' });
      else if (k === 'settings' ? (typeof value[k] !== 'object' || value[k] === null) : cmText.includes(k) ? typeof value[k] !== 'string' : typeof value[k] !== 'boolean') errs.push({ path: `/value/${k}`, code: 'invalid' });
    }
    if (errs.length) return fields(...errs);
    const v = viewer()!;
    const inc = (value.settings ?? {}) as Record<string, unknown>;
    const deep: Record<string, unknown> = { ...settingsState.cmState.settings, ...inc };
    for (const sec of ['distribution', 'auth', 'offline', 'connect', 'employee', 'notifications', 'capture', 'location', 'accessibility', 'lifecycle', 'bearer']) {
      deep[sec] = { ...(settingsState.cmState.settings as unknown as Record<string, object>)[sec], ...((inc[sec] as object) ?? {}) };
    }
    const merged = resolveConnectMobileSettings(deep);
    setCmState({ ...settingsState.cmState, ...connectMobileValue(merged),
      kill_switch: merged.killSwitch, offline_enabled: merged.offline.enabled, offline_conflict_rule: merged.offline.conflictRule, bearer_write_enabled: merged.bearer.writeScopeEnabled,
      max_devices_per_user: merged.auth.maxDevicesPerUser, push_enabled: merged.notifications.pushEnabled, push_bundle_id: merged.distribution.bundleId,
      push_apns_enabled: (value.push_apns_enabled as boolean) ?? settingsState.cmState.push_apns_enabled,
      push_fcm_enabled: (value.push_fcm_enabled as boolean) ?? settingsState.cmState.push_fcm_enabled,
      push_apns_sandbox: (value.push_apns_sandbox as boolean) ?? settingsState.cmState.push_apns_sandbox,
      push_apns_team_id: (value.push_apns_team_id as string) ?? settingsState.cmState.push_apns_team_id,
      push_apns_key_id: (value.push_apns_key_id as string) ?? settingsState.cmState.push_apns_key_id,
      push_fcm_project_id: (value.push_fcm_project_id as string) ?? settingsState.cmState.push_fcm_project_id,
      version: settingsState.cmState.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    return HttpResponse.json(settingsState.cmState, tag(settingsState.cmState.version));
  }),
  http.get(`${B}/settings/connect-mobile-push-keys`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(cmPushKeysView()); }),
  http.put(`${B}/settings/connect-mobile-push-keys`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { provider?: string; key?: string | null; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (b.provider !== 'apns' && b.provider !== 'fcm') return fields({ path: '/provider', code: 'invalid' });
    setCmPushKeys({ ...settingsState.cmPushKeys, [`${b.provider}_configured`]: b.key !== null, updated_at: new Date().toISOString() });
    return HttpResponse.json(cmPushKeysView());
  }),
  http.put(`${B}/settings/connect-mobile-google-services`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { google_services_json?: string | null; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    cmActivation = { ...cmActivation, google_services_configured: b.google_services_json !== null };
    setCmPushKeys({ ...settingsState.cmPushKeys, updated_at: new Date().toISOString() });
    return HttpResponse.json(cmPushKeysView());
  }),
  http.put(`${B}/settings/connect-mobile-ios-signing`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { certificate_base64?: string | null; provisioning_profile_base64?: string | null; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    cmActivation = { ...cmActivation,
      ios_certificate_configured: b.certificate_base64 === undefined ? cmActivation.ios_certificate_configured : b.certificate_base64 !== null,
      ios_profile_configured: b.provisioning_profile_base64 === undefined ? cmActivation.ios_profile_configured : b.provisioning_profile_base64 !== null };
    setCmPushKeys({ ...settingsState.cmPushKeys, updated_at: new Date().toISOString() });
    return HttpResponse.json(cmPushKeysView());
  }),
  http.post(`${B}/settings/connect-mobile-test`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { provider?: string };
    return HttpResponse.json({ provider: b.provider ?? '', ok: true, detail: 'Test passed.', checked_at: new Date().toISOString() });
  }),
  http.post(`${B}/settings/connect-mobile-test-send`, () => {
    const g = needAdmin(); if (g) return g;
    const one = { devices: 1, sent: 1, failed: 0, detail: 'Test push sent to your device.' };
    return HttpResponse.json({ ok: true, apns: one, fcm: one, checked_at: new Date().toISOString() });
  }),
  http.get(`${B}/settings/connect-mobile-build`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(cmBuild); }),
  http.put(`${B}/settings/connect-mobile-build`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown> & { token?: string | null; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    cmBuild = { ...cmBuild, enabled: b.enabled === true, owner: String(b.owner ?? ''), repo: String(b.repo ?? ''),
      ref: String(b.ref ?? 'main'), server_url: String(b.server_url ?? ''),
      android_workflow: String(b.android_workflow ?? 'mobile-android.yml'), ios_workflow: String(b.ios_workflow ?? 'mobile-ios.yml'),
      token_configured: b.token === undefined ? cmBuild.token_configured : b.token !== null };
    cmActivation = { ...cmActivation, build_token_configured: cmBuild.token_configured };
    return HttpResponse.json(cmBuild);
  }),
  http.post(`${B}/settings/connect-mobile-build/dispatch`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { platform?: string; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (!cmBuild.enabled) return problem(409, 'invalid_transition', 'The release build is switched off.');
    return HttpResponse.json({ platform: b.platform ?? 'android', dispatched: true,
      workflow: b.platform === 'ios' ? cmBuild.ios_workflow : cmBuild.android_workflow, ref: cmBuild.ref });
  }),
  http.get(`${B}/settings/meeting-carry-over`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(settingsState.mcState, tag(settingsState.mcState.version)); }),
  http.put(`${B}/settings/meeting-carry-over`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.mcState.version); if (p) return p;
    const b = (await request.json()) as Record<string, unknown> & { reason?: string };
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['enabled', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (errs.length) return fields(...errs);
    const v = viewer()!;
    setMcState({ enabled: b.enabled as boolean, version: settingsState.mcState.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    return HttpResponse.json(settingsState.mcState, tag(settingsState.mcState.version));
  }),
  http.get(`${B}/registers/meetings/records/:id/carry-state`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ enabled: settingsState.mcState.enabled, can_carry: false, previous: null, open_count: 0, carried_count: 0, carried_to: [] }); }),
  http.post(`${B}/registers/meetings/records/:id/carry-actions`, () => { const g = guard(); if (g) return g; if (!settingsState.mcState.enabled) return problem(409, 'invalid_transition', 'Carrying open actions is switched off.'); return HttpResponse.json({ carried: 0, skipped: 0, previous_entity_id: null }); }),
  // ------------------------------------------------------------------ system values (contract 0.15.2785)
  http.get(`${B}/settings/system-values/:group`, ({ params }) => { const g = needAdmin(); if (g) return g; const j = svOut(String(params.group)); return j ? HttpResponse.json(j, tag(svState.version)) : problem(404, 'not_found', 'Unknown group'); }),
  http.put(`${B}/settings/system-values/:group`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, svState.version); if (p) return p;
    const grp = String(params.group);
    if (!svOut(grp)) return problem(404, 'not_found', 'Unknown group');
    const b = (await request.json()) as { values?: Record<string, unknown>; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    for (const [k, v] of Object.entries(b.values ?? {})) {
      const it = SV_CATALOGUE.find((c) => c.group === grp && c.key === k);
      if (!it) { errs.push({ path: `/values/${k}`, code: 'unknown_key' }); continue; }
      const ok = (n: unknown) => Number.isInteger(n) && (n as number) >= (it.min ?? 0) && (n as number) <= (it.max ?? 0);
      const good = it.kind === 'bool' ? typeof v === 'boolean' : it.kind === 'int' ? ok(v) : it.kind === 'enum' ? typeof v === 'string' && (it.values ?? []).includes(v) : Array.isArray(v) && v.length >= (it.min_items ?? 1) && v.length <= (it.max_items ?? 1) && v.every(ok);
      if (!good) errs.push({ path: `/values/${k}`, code: 'invalid' });
    }
    if (errs.length) return fields(...errs);
    Object.assign(svState.values, b.values);
    svState.version += 1;
    return HttpResponse.json(svOut(grp), tag(svState.version));
  }),
  // ------------------------------------------------------------------ schedules (contract 0.15.2772)
  http.get(`${B}/settings/schedules`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(scOut(), tag(settingsState.scState.version)); }),
  http.put(`${B}/settings/schedules`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.scState.version); if (p) return p;
    const b = (await request.json()) as Record<string, unknown> & { reason?: string };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    for (const k of Object.keys(SC_DEFAULTS)) { const v = b[k]; if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 23) errs.push({ path: `/${k}`, code: 'invalid' }); }
    if (errs.length) return fields(...errs);
    setScState({ ...settingsState.scState, daily: b.daily as number, storage_purge: b.storage_purge as number, malware_rescan: b.malware_rescan as number, integrity: b.integrity as number, version: settingsState.scState.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(scOut(), tag(settingsState.scState.version));
  }),
  http.post(`${B}/settings/schedules/run-now`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { code?: string; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (!b.code || !SC_RUN.includes(b.code)) errs.push({ path: '/code', code: 'invalid' });
    if (errs.length) return fields(...errs);
    return HttpResponse.json({ job: b.code, started: true }, { status: 202 });
  }),
  http.get(`${B}/settings/ops-limits`, () => { const g = guard(); if (g) return g; const j = opsView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/ops-limits`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ values?: Record<string, unknown>; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['values', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if (!b.values || typeof b.values !== 'object') errs.push({ path: '/values', code: 'required' });
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(b.values ?? {})) {
      const c = OPS_CATALOGUE.find((x) => x.key === k);
      if (!c) errs.push({ path: `/values/${k}`, code: 'unknown' });
      else if (typeof v !== 'number' || !Number.isInteger(v)) errs.push({ path: `/values/${k}`, code: 'invalid' });
      else if (v < c.min || v > c.max) errs.push({ path: `/values/${k}`, code: 'out_of_range' });
      else clean[k] = v;
    }
    if ((clean['session.absolute_hours'] ?? 12) < (clean['session.idle_hours'] ?? 8)) errs.push({ path: '/values/session.absolute_hours', code: 'invalid' });
    if ((clean['password.max_length'] ?? 128) < (clean['password.min_length'] ?? 12)) errs.push({ path: '/values/password.max_length', code: 'invalid' });
    if (errs.length) return fields(...errs);
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, opsLimits.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    if (JSON.stringify(Object.entries(clean).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))) === JSON.stringify(Object.entries(opsLimits.stored).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)))) return problem(409, 'invalid_transition', 'These are already the limits in force.');
    const v = viewer()!;
    Object.assign(opsLimits, { stored: clean, version: opsLimits.version + 1, updated_at: new Date().toISOString(), updated_by: { id: uid(v.employee_id ?? '9999'), display_name: v.name, employee_id: v.employee_id } });
    const j = opsView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.15.1: the shared layout of the side menu
  http.get(`${B}/settings/nav-layout`, () => { const g = guard(); if (g) return g; const j = navView(); return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/nav-layout`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, NL().version); if (p) return p;
    const b = await body<{ layout?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['layout', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (!('layout' in b)) errs.push({ path: '/layout', code: 'required' });
    const clean = b.layout === null ? { layout: null, errors: [] } : cleanNavLayout(b.layout);
    errs.push(...clean.errors);
    if (errs.length) return fields(...errs);
    const cur = NL().layout ?? null;
    if (JSON.stringify(cur) === JSON.stringify(clean.layout)) return problem(409, 'invalid_transition', clean.layout === null ? 'The menu already follows the default layout.' : 'This is already the layout of the menu.');
    Object.assign(NL(), { layout: clean.layout, version: NL().version + 1, updated_at: new Date().toISOString(), updated_by: viewer()!.employee_id! }); save();
    const j = navView();
    return HttpResponse.json(j, tag(j.version));
  }),

  // ------------------------------------------------------------------ 0.14.2 (Q441): the mail notification kinds (System Admin only)
  http.get(`${B}/settings/mail-notification-kinds`, () => {
    const g = needAdmin(); if (g) return g;
    const m = MK();
    return HttpResponse.json({ kinds: [...m.kinds, ...m.unknown], unknown_kinds: m.unknown, catalogue: MAIL_KIND_CATALOGUE, version: m.version, updated_at: m.updated_at, updated_by: m.updated_by ? ref(m.updated_by) : null }, tag(m.version));
  }),
  http.put(`${B}/settings/mail-notification-kinds`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, MK().version); if (p) return p;
    const b = await body<{ kinds?: unknown; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = Object.keys(b).filter((k) => !['kinds', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_field' }));
    if ((b.reason ?? '').trim().length < 3 || (b.reason ?? '').length > 1000) errs.push({ path: '/reason', code: 'required' });
    if (!Array.isArray(b.kinds)) errs.push({ path: '/kinds', code: 'invalid' });
    else if (b.kinds.length > 100) errs.push({ path: '/kinds', code: 'too_many' });
    else (b.kinds as unknown[]).forEach((k, i) => {
      if (typeof k !== 'string' || !/^[a-z][a-z0-9_]{1,59}$/.test(k)) errs.push({ path: `/kinds/${i}`, code: 'invalid' });
      else if (/^(security_|integrity_|audit_integrity|break_glass|retention_)/.test(k)) errs.push({ path: `/kinds/${i}`, code: 'reserved_kind' });
      else if (!MAIL_KIND_CATALOGUE.some((c) => c.kind === k)) errs.push({ path: `/kinds/${i}`, code: 'unknown_kind' });
      else if ((b.kinds as unknown[]).indexOf(k) !== i) errs.push({ path: `/kinds/${i}`, code: 'duplicate' });
    });
    if (errs.length) return fields(...errs);
    Object.assign(MK(), { kinds: [...(b.kinds as string[])].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)), unknown: [], version: MK().version + 1, updated_at: new Date().toISOString(), updated_by: viewer()!.employee_id! }); save();
    const m = MK();
    return HttpResponse.json({ kinds: m.kinds, unknown_kinds: [], catalogue: MAIL_KIND_CATALOGUE, version: m.version, updated_at: m.updated_at, updated_by: ref(m.updated_by!) }, tag(m.version));
  }),

  // ------------------------------------------------------------------ 0.15.261: the mail policy (System Admin only)
  http.get(`${B}/settings/mail-policy`, () => {
    const g = needAdmin(); if (g) return g;
    const m = MP();
    return HttpResponse.json({ ...m, catalogue: MAIL_KIND_CATALOGUE, block_public_sharing: false, updated_by: m.updated_by ? ref(m.updated_by) : null }, tag(m.version));
  }),
  http.put(`${B}/settings/mail-policy`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, MP().version); if (p) return p;
    const b = await body<{ reason?: string; enabled?: boolean; mode?: string; internal_domains?: string[]; kinds?: Record<string, { enabled: boolean; mode: string }> }>(request);
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (b.mode !== 'internal_only' && b.mode !== 'internal_external') errs.push({ path: '/mode', code: 'invalid' });
    (b.internal_domains ?? []).forEach((d, i) => { if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d)) errs.push({ path: `/internal_domains/${i}`, code: 'invalid' }); });
    Object.keys(b.kinds ?? {}).forEach((k) => { if (!MAIL_KIND_CATALOGUE.some((c) => c.kind === k)) errs.push({ path: `/kinds/${k}`, code: 'unknown_kind' }); });
    if (errs.length) return fields(...errs);
    Object.assign(MP(), { enabled: b.enabled!, mode: b.mode!, internal_domains: b.internal_domains ?? [], kinds: b.kinds ?? {}, version: MP().version + 1, updated_at: new Date().toISOString(), updated_by: viewer()!.employee_id! }); save();
    const m = MP();
    return HttpResponse.json({ ...m, catalogue: MAIL_KIND_CATALOGUE, block_public_sharing: false, updated_by: ref(m.updated_by!) }, tag(m.version));
  }),

  // ------------------------------------------------------------------ 0.15.1420: approval limits (read: everyone; write: System Admin)
  http.get(`${B}/settings/approvals/limits`, () => {
    const g = guard(); if (g) return g;
    const m = AL();
    return HttpResponse.json({ ...m, can_edit: isAdmin(), updated_by: m.updated_by ? ref(m.updated_by) : null }, tag(m.version));
  }),
  http.put(`${B}/settings/approvals/limits`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, AL().version); if (p) return p;
    const b = await body<{ reason?: string; rows?: { register_key: string; role: string; level: number; max_amount: number; amount_field: string }[] }>(request);
    const errs: { path: string; code: string }[] = [];
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    (b.rows ?? []).forEach((r, i) => {
      if (!r.register_key?.trim()) errs.push({ path: `/rows/${i}/register_key`, code: 'required' });
      if (!r.role?.trim()) errs.push({ path: `/rows/${i}/role`, code: 'required' });
      if (![1, 2, 3].includes(r.level)) errs.push({ path: `/rows/${i}/level`, code: 'invalid' });
      if (!(r.max_amount >= 0)) errs.push({ path: `/rows/${i}/max_amount`, code: 'invalid' });
      if (!r.amount_field?.trim()) errs.push({ path: `/rows/${i}/amount_field`, code: 'required' });
    });
    if (errs.length) return fields(...errs);
    Object.assign(AL(), { rows: b.rows ?? [], version: AL().version + 1, updated_at: new Date().toISOString(), updated_by: viewer()!.employee_id! }); save();
    const m = AL();
    return HttpResponse.json({ ...m, can_edit: true, updated_by: ref(m.updated_by!) }, tag(m.version));
  }),

  // ------------------------------------------------------------------ SLA rule sets (0.2.6)
  http.get(`${B}/settings/sla-rules`, () => {
    const g = guard(); if (g) return g;
    const act = C().slaSets.find((x) => x.is_active)!;
    return page(act.rules.map((r, i) => ({ id: `99100000-0000-4000-8000-0000000000${10 + i}`, ...r, effective_from: act.effective_from!, reason: act.reason, open_task_count: OPEN_TASKS[r.task_code] ?? 0, set_version: act.version })));
  }),
  http.get(`${B}/workflow/versions`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [{ version: 1, status: 'published', is_current: true, light_revision: 1, parent_version: null, site_count: 150 }] }); }),
  http.get(`${B}/workflow/versions/:v`, ({ params }) => {
    const g = guard(); if (g) return g;
    if (params.v !== '1') return problem(404, 'not_found', 'Version not found');
    return HttpResponse.json({ version: 1, status: 'published', is_current: true, light_revision: 1, milestones: MILESTONES, gates: GATES, placements: TASK_DEFS.map((t) => ({ task_code: t.code, stage_code: t.stage_code, sort_order: t.sort_order })) });
  }),
  http.get(`${B}/settings/task-definitions`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: TASK_DEFS }); }),
  http.get(`${B}/issues/stopped-rows`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [], counts: { total: 0, not_classified: 0 } }); }),
  http.get(`${B}/settings/issue-task-map`, () => {
    const g = needAdmin(); if (g) return g;
    const items = TASK_DEFS.map((t, i) => ({ task_code: t.code, name_en: t.name_en, name_ar: null, stage_code: 'MS1', stage_seq: 1 + Math.floor(i / 5), category: 'Other', blocker_reason: null, is_active: true, not_classified: false }));
    return HttpResponse.json({ items, counts: { total: items.length, not_classified: 0 } });
  }),
  http.put(`${B}/settings/issue-task-map/:task_code`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { category: string; reason?: string | null; is_active?: boolean };
    return HttpResponse.json({ task_code: String(params.task_code), category: b.category, reason: b.reason ?? null, is_active: b.is_active ?? true });
  }),
  http.get(`${B}/settings/sla-rule-sets`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const st = new URL(request.url).searchParams.get('status');
    return page(C().slaSets.filter((x) => !st || x.status === st).sort((a, b) => b.version - a.version).map(slaSummary));
  }),
  http.post(`${B}/settings/sla-rule-sets`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    const unk = Object.keys(b).filter((k) => k !== 'reason').map((k) => ({ path: `/${k}`, code: 'unknown_key' }));
    if (unk.length) return fields(...unk);
    const r = reasonErr(b.reason); if (r) return r;
    if (C().slaSets.some((x) => x.status === 'draft')) return problem(409, 'duplicate', 'A draft already exists', { errors: [{ path: '/', code: 'duplicate' }] });
    const base = C().slaSets.find((x) => x.is_active)!;
    const d: SlaSetRec = { ...base, id: crypto.randomUUID(), version: Math.max(...C().slaSets.map((x) => x.version)) + 1, status: 'draft', is_active: false, effective_from: null, effective_to: null, base_version: base.version, reason: b.reason!.trim(), created_by: me(), created_at: new Date().toISOString(), published_by: null, published_at: null, apply_to_open_tasks: null, affected_open_tasks: null, rules: structuredClone(base.rules), _rev: 1 };
    C().slaSets.push(d); save();
    return HttpResponse.json(slaOut(d), { status: 201, ...tag(d._rev) });
  }),
  http.get(`${B}/settings/sla-rule-sets/:id`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const x = C().slaSets.find((s) => s.id === params.id); if (!x) return problem(404, 'not_found', 'Rule set not found');
    return HttpResponse.json(slaOut(x), tag(x._rev));
  }),
  http.patch(`${B}/settings/sla-rule-sets/:id`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const x = C().slaSets.find((s) => s.id === params.id); if (!x) return problem(404, 'not_found', 'Rule set not found');
    if (x.status !== 'draft') return problem(409, 'invalid_transition', 'Only a draft can be changed');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, x._rev); if (p) return p;
    const b = await body<{ reason?: string; rules?: SlaTaskRule[] } & Record<string, unknown>>(request);
    const unk = Object.keys(b).filter((k) => !['reason', 'rules'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_key' }));
    if (unk.length) return fields(...unk);
    const r = reasonErr(b.reason); if (r) return r;
    if (!Array.isArray(b.rules) || !b.rules.length) return fields({ path: '/rules', code: 'required' });
    const errs = validateSlaRules(b.rules); if (errs.length) return fields(...errs);
    for (const nr of b.rules) { const i = x.rules.findIndex((o) => o.task_code === nr.task_code); if (i < 0) x.rules.push(nr); else x.rules[i] = nr; }
    Object.assign(x, { reason: b.reason!.trim(), rule_count: x.rules.length, _rev: x._rev + 1 }); save();
    return HttpResponse.json(slaOut(x), tag(x._rev));
  }),
  http.post(`${B}/settings/sla-rule-sets/:id/preview`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const x = C().slaSets.find((s) => s.id === params.id); if (!x) return problem(404, 'not_found', 'Rule set not found');
    if (x.status !== 'draft') return problem(409, 'invalid_transition', 'Only a draft can be previewed');
    const b = await body<{ effective_date?: string }>(request);
    const e = dateErrs(b.effective_date, 'sla'); if (e.length) return fields(...e);
    return HttpResponse.json(slaPreview(x, b.effective_date!));
  }),
  http.post(`${B}/settings/sla-rule-sets/:id/publish`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const x = C().slaSets.find((s) => s.id === params.id); if (!x) return problem(404, 'not_found', 'Rule set not found');
    if (x.status !== 'draft') return problem(409, 'invalid_transition', 'Only a draft can be published');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, x._rev); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ effective_date?: string; reason?: string; apply_to_open_tasks?: unknown } & Record<string, unknown>>(request);
    const unk = Object.keys(b).filter((k) => !['effective_date', 'reason', 'apply_to_open_tasks'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_key' }));
    const errs = [...unk, ...((b.reason ?? '').trim().length < 3 ? [{ path: '/reason', code: 'required' }] : []), ...dateErrs(b.effective_date, 'sla'), ...validateSlaRules(x.rules.map((r, i) => ({ ...r, __i: i })))];
    if (b.apply_to_open_tasks !== undefined && typeof b.apply_to_open_tasks !== 'boolean') errs.push({ path: '/apply_to_open_tasks', code: 'invalid' });
    if (!errs.length && JSON.stringify(canon(x.rules)) === JSON.stringify(canon(C().slaSets.find((s) => s.is_active)!.rules))) errs.push({ path: '/', code: 'no_changes' });
    if (errs.length) return fields(...errs);
    // A regional delegate may re-point open tasks only in their own regions; the mock treats any delegate as regional.
    if (b.apply_to_open_tasks && C().actingDelegate) return problem(403, 'action_forbidden', 'A regional delegate can apply a rule only to open tasks in their regions');
    const apply = b.apply_to_open_tasks === true, n = apply ? slaPreview(x, b.effective_date!).changed_due_date_count : 0;
    const today = tripoliToday(), prev = C().slaSets.find((s) => s.is_active)!;
    prev.effective_to = b.effective_date!;
    if (b.effective_date! <= today) { prev.is_active = false; x.is_active = true; }
    Object.assign(x, { status: 'published', effective_from: b.effective_date!, reason: b.reason!.trim(), published_by: me(), published_at: new Date().toISOString(), apply_to_open_tasks: apply, affected_open_tasks: n, _rev: x._rev + 1 }); save();
    return HttpResponse.json({ rule_set: slaSummary(x), affected_open_tasks: n, recalculation_job_id: n ? `job-${crypto.randomUUID().slice(0, 8)}` : null });
  }),

  // ------------------------------------------------------------------ weight sets (0.2.6)
  http.get(`${B}/settings/weight-sets`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url).searchParams, code = u.get('code'), st = u.get('status');
    return HttpResponse.json({ items: C().weightSets.filter((w) => (!code || w.code === code) && (!st || w.status === st)).sort((a, b) => a.code.localeCompare(b.code) || b.version - a.version).map(wOut) });
  }),
  http.post(`${B}/settings/weight-sets`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ code?: string; base_set_id?: string; reason?: string } & Record<string, unknown>>(request);
    const errs = [...Object.keys(b).filter((k) => !['code', 'base_set_id', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_key' })), ...(['project_status', 'health_index', 'delay_attribution'].includes(b.code ?? '') ? [] : [{ path: '/code', code: 'required' }]), ...((b.reason ?? '').trim().length < 3 ? [{ path: '/reason', code: 'required' }] : [])];
    if (errs.length) return fields(...errs);
    if (C().weightSets.some((w) => w.code === b.code && w.status === 'draft')) return problem(409, 'duplicate', 'A draft of this set already exists', { errors: [{ path: '/code', code: 'duplicate' }] });
    const base = b.base_set_id ? C().weightSets.find((w) => w.id === b.base_set_id) : C().weightSets.find((w) => w.code === b.code && w.is_active);
    if (!base) return problem(404, 'not_found', 'No set to copy');
    if (base.code !== b.code) return fields({ path: '/base_set_id', code: 'invalid' });
    const d: WeightRec = { ...structuredClone(base), id: crypto.randomUUID(), version: Math.max(...C().weightSets.filter((w) => w.code === b.code).map((w) => w.version)) + 1, status: 'draft', is_active: false, effective_from: tripoliToday(), effective_to: null, reason: b.reason!.trim(), changed_by: me(), created_at: new Date().toISOString(), published_at: null, _rev: 1 };
    C().weightSets.push(d); save();
    return HttpResponse.json(wOut(d), { status: 201, ...tag(d._rev) });
  }),
  http.get(`${B}/settings/weight-sets/:id`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const x = C().weightSets.find((w) => w.id === params.id); if (!x) return problem(404, 'not_found', 'Weight set not found');
    return HttpResponse.json(wOut(x), tag(x._rev));
  }),
  http.put(`${B}/settings/weight-sets/:id`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const x = C().weightSets.find((w) => w.id === params.id); if (!x) return problem(404, 'not_found', 'Weight set not found');
    if (x.status !== 'draft') return problem(409, 'invalid_transition', 'Only a draft can be changed');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, x._rev); if (p) return p;
    const b = await body<WeightInput>(request);
    const errs = validateWeightInput(b); if (errs.length) return fields(...errs);
    // A draft may be saved while the totals are not 100; the preview reports it and the publish refuses it.
    x.activities = b.activities.map((a) => ({ code: a.code, name_en: a.name_en, name_ar: a.name_ar ?? null, weight: a.weight, items: (a.items ?? []).map((i) => ({ code: i.code, name_en: i.name_en, name_ar: i.name_ar ?? null, weight: i.weight, unit: i.unit ?? null, measure_rule: i.measure_rule ?? null, source: i.source ?? null })) }));
    Object.assign(x, { reason: b.reason.trim(), changed_by: me(), _rev: x._rev + 1 }); save();
    return HttpResponse.json(wOut(x), tag(x._rev));
  }),
  http.post(`${B}/settings/weight-sets/:id/preview`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const x = C().weightSets.find((w) => w.id === params.id); if (!x) return problem(404, 'not_found', 'Weight set not found');
    if (x.status !== 'draft') return problem(409, 'invalid_transition', 'Only a draft can be previewed');
    const errors = weightErrors(x), cur = C().weightSets.find((w) => w.code === x.code && w.is_active);
    const prog = x.code === 'project_status';
    return HttpResponse.json({
      valid: !errors.length, errors, progress_current_pct: prog && cur ? progress(cur) : null, progress_new_pct: prog && !errors.length ? progress(x) : null,
      ...(prog && cur ? { activities: x.activities.map((a) => ({ code: a.code, current_pct: contrib(cur.activities.find((c) => c.code === a.code)), new_pct: errors.length ? null : contrib(a) })) } : {}),
    });
  }),
  http.post(`${B}/settings/weight-sets/:id/publish`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const x = C().weightSets.find((w) => w.id === params.id); if (!x) return problem(404, 'not_found', 'Weight set not found');
    if (x.status !== 'draft') return problem(409, 'invalid_transition', 'Only a draft can be published');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, x._rev); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ effective_date?: string; reason?: string } & Record<string, unknown>>(request);
    const prev = C().weightSets.find((w) => w.code === x.code && w.is_active);
    const errs = [...Object.keys(b).filter((k) => !['effective_date', 'reason'].includes(k)).map((k) => ({ path: `/${k}`, code: 'unknown_key' })), ...((b.reason ?? '').trim().length < 3 ? [{ path: '/reason', code: 'required' }] : []),
      ...dateErrs(b.effective_date, 'weights', x.code), ...weightErrors(x).map(({ path, code, message }) => ({ path, code, message }))] as { path: string; code: string; message?: string }[];
    if (!errs.length && prev && JSON.stringify(wCanon(prev)) === JSON.stringify(wCanon(x))) errs.push({ path: '/', code: 'no_changes' });
    if (errs.length) return fields(...errs);
    const today = tripoliToday();
    if (prev) { prev.effective_to = b.effective_date!; if (b.effective_date! <= today) prev.is_active = false; }
    Object.assign(x, { status: 'published', is_active: b.effective_date! <= today, effective_from: b.effective_date!, reason: b.reason!.trim(), changed_by: me(), published_at: new Date().toISOString(), _rev: x._rev + 1 }); save();
    return HttpResponse.json({ weight_set: wOut(x), previous_set_id: prev?.id ?? null, recalculation_job_id: x.code === 'project_status' ? `job-${crypto.randomUUID().slice(0, 8)}` : null });
  }),

  // ------------------------------------------------------------------ freeze
  http.get(`${B}/settings/structural-freeze`, () => { const g = guard(); if (g) return g; return HttpResponse.json(C().freeze, tag(C().freeze.version)); }),
  http.put(`${B}/settings/structural-freeze`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const f = C().freeze, p = ver(request, f.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ starts_on?: string; ends_on?: string; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!b.starts_on) return fields({ path: '/starts_on', code: 'required' });
    if (!b.ends_on || b.ends_on < b.starts_on) return fields({ path: '/ends_on', code: 'before_start' });
    Object.assign(f, { active: true, starts_on: b.starts_on, ends_on: b.ends_on, lifted: false, lifted_at: null, lifted_by: null, lift_reason: null, version: f.version + 1 }); save();
    return HttpResponse.json(f, tag(f.version));
  }),
  http.post(`${B}/settings/structural-freeze/lift`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const f = C().freeze, p = ver(request, f.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ reason?: string; confirm_text?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (b.confirm_text === undefined) return fields({ path: '/confirm_text', code: 'required' });
    if (b.confirm_text !== 'structural-freeze') return problem(422, 'confirmation_mismatch', 'The typed confirmation does not match', { errors: [{ path: '/confirm_text', code: 'confirmation_mismatch' }] });
    if (f.lifted) return problem(409, 'invalid_transition', 'Already lifted');
    Object.assign(f, { active: false, lifted: true, lifted_at: new Date().toISOString(), lifted_by: me(), lift_reason: b.reason!.trim(), version: f.version + 1 }); save();
    return HttpResponse.json(f, tag(f.version));
  }),

  // ------------------------------------------------------------------ DLP and idle days
  http.get(`${B}/settings/dlp`, () => { const g = guard(); if (g) return g; return HttpResponse.json(C().dlp); }),
  http.post(`${B}/settings/dlp/versions`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ cw_months?: number; te_months?: number; effective_from?: string; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (!int(b.cw_months, 0, 120)) errs.push({ path: '/cw_months', code: 'out_of_range' });
    if (!int(b.te_months, 0, 120)) errs.push({ path: '/te_months', code: 'out_of_range' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.effective_from ?? '')) errs.push({ path: '/effective_from', code: 'required' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    const v = { version: C().dlp.current.version + 1, cw_months: b.cw_months!, te_months: b.te_months!, effective_from: b.effective_from!, reason: b.reason!.trim(), changed_by: me(), changed_at: new Date().toISOString() };
    C().dlp = { current: v, history: [v, ...C().dlp.history] }; save();
    return HttpResponse.json(v, { status: 201 });
  }),
  // 0.15.64 (W8 item 4, migration 0148): the defaults of the Display menu; read by every signed-in user, saved by an admin with a reason and If-Match
  http.get(`${B}/settings/table-display`, () => { const g = guard(); if (g) return g; return HttpResponse.json(TD(), tag(TD().version)); }),
  http.put(`${B}/settings/table-display`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = ver(request, TD().version); if (p) return p;
    const b = await body<{ defaults?: Record<string, unknown>; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    for (const k of Object.keys(b)) if (k !== 'defaults' && k !== 'reason') errs.push({ path: `/${k}`, code: 'unknown_key' });
    const d = b.defaults ?? {};
    for (const k of Object.keys(d)) if (!['size', 'align', 'density', 'wrap', 'zebra', 'groupbar', 'rangeedit', 'pastemax', 'select_all_max'].includes(k)) errs.push({ path: `/defaults/${k}`, code: 'unknown_key' });
    if (!['sm', 'md', 'lg'].includes(String(d.size))) errs.push({ path: '/defaults/size', code: 'invalid' });
    if (!['start', 'center', 'end'].includes(String(d.align))) errs.push({ path: '/defaults/align', code: 'invalid' });
    if (!['compact', 'normal', 'comfortable'].includes(String(d.density))) errs.push({ path: '/defaults/density', code: 'invalid' });
    if (typeof d.wrap !== 'boolean') errs.push({ path: '/defaults/wrap', code: 'invalid' });
    if (typeof d.zebra !== 'boolean') errs.push({ path: '/defaults/zebra', code: 'invalid' });
    if (d.groupbar !== undefined && typeof d.groupbar !== 'boolean') errs.push({ path: '/defaults/groupbar', code: 'invalid' });
    if (d.select_all_max !== undefined && !(Number.isInteger(d.select_all_max) && Number(d.select_all_max) >= 100 && Number(d.select_all_max) <= 5000)) errs.push({ path: '/defaults/select_all_max', code: 'invalid' });
    if (d.rangeedit !== undefined && typeof d.rangeedit !== 'boolean') errs.push({ path: '/defaults/rangeedit', code: 'invalid' });
    if (d.pastemax !== undefined && (!Number.isInteger(d.pastemax) || (d.pastemax as number) < 10 || (d.pastemax as number) > 5000)) errs.push({ path: '/defaults/pastemax', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    C().tableDisplay = { defaults: d as TableDisplaySetting['defaults'], version: TD().version + 1, updated_by: me(), updated_at: new Date().toISOString() }; save();
    return HttpResponse.json(TD(), tag(TD().version));
  }),
  // 0.15.5073 (FT-32 PART 2, migrations 9401 and 9402): the approval workflow and the release records of the App Marketplace.
  http.get(`${B}/settings/marketplace/approvals`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(settingsState.mpaSettings, tag(settingsState.mpaSettings.version)); }),
  http.put(`${B}/settings/marketplace/approvals`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = ver(request, settingsState.mpaSettings.version); if (p) return p;
    const b = await body<{ request_ttl_days?: number; alerts?: boolean; retention_days?: number; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (!int(b.request_ttl_days, 1, 365)) errs.push({ path: '/request_ttl_days', code: 'out_of_range' });
    if (typeof b.alerts !== 'boolean') errs.push({ path: '/alerts', code: 'required' });
    if (!int(b.retention_days, 30, 3650)) errs.push({ path: '/retention_days', code: 'out_of_range' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    setMpaSettings({ request_ttl_days: b.request_ttl_days!, alerts: b.alerts!, retention_days: b.retention_days!, version: settingsState.mpaSettings.version + 1 });
    return HttpResponse.json(settingsState.mpaSettings, tag(settingsState.mpaSettings.version));
  }),
  http.get(`${B}/settings/marketplace/requests`, () => { const g = needAdmin(); if (g) return g; mpaExpire(); return HttpResponse.json([...settingsState.mpaReqs].reverse()); }),
  http.post(`${B}/settings/marketplace/requests`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await body<{ card_key?: string; action?: string; note?: string | null; release_id?: string | null }>(request);
    const errs: { path: string; code: string }[] = [];
    if (!/^[a-z]+:[a-z0-9_.-]{1,79}$/.test(b.card_key ?? '')) errs.push({ path: '/card_key', code: 'invalid' });
    if (!['install', 'remove', 'suspend', 'resume', 'rollback'].includes(b.action ?? '')) errs.push({ path: '/action', code: 'invalid' });
    if (b.action === 'rollback' && !b.release_id) errs.push({ path: '/release_id', code: 'required' });
    if (errs.length) return fields(...errs);
    const open = settingsState.mpaReqs.find((r) => r.status === 'open' && r.requested_by === mpaMe() && r.card_key === b.card_key && r.action === b.action);
    if (open) return HttpResponse.json({ id: open.id });
    const now = Date.now();
    const rec: MpaReq = { id: crypto.randomUUID(), card_key: b.card_key!, action: b.action!, release_id: b.release_id ?? null, requested_by: mpaMe(), requester_name: viewer()!.name, note: b.note ?? null, status: 'open', created_at: new Date(now).toISOString(), expires_at: new Date(now + settingsState.mpaSettings.request_ttl_days * 86400000).toISOString(), decided_by: null, decider_name: null, decided_at: null, decision_reason: null, applied_by: null, applier_name: null, applied_at: null, row_version: 1 };
    settingsState.mpaReqs.push(rec);
    return HttpResponse.json({ id: rec.id });
  }),
  http.post(`${B}/settings/marketplace/requests/:id/withdraw`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = settingsState.mpaReqs.find((x) => x.id === params.id);
    if (!r) return problem(404, 'not_found', 'The request does not exist.');
    if (r.requested_by !== mpaMe()) return problem(403, 'action_forbidden', 'Only the requester withdraws.');
    if (r.status !== 'open') return problem(409, 'invalid_transition', 'Only an open request can be withdrawn.');
    Object.assign(r, { status: 'withdrawn', decided_by: mpaMe(), decider_name: viewer()!.name, decided_at: new Date().toISOString(), row_version: r.row_version + 1 });
    return HttpResponse.json({ ok: true });
  }),
  http.put(`${B}/settings/marketplace/requests/:id/decision`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const r = settingsState.mpaReqs.find((x) => x.id === params.id);
    if (!r) return problem(404, 'not_found', 'The request does not exist.');
    const p = ver(request, r.row_version); if (p) return p;
    const b = await body<{ approve?: boolean; reason?: string }>(request);
    if (typeof b.approve !== 'boolean' || (b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (r.status !== 'open') return problem(409, 'invalid_transition', 'The request was already decided.');
    if (r.requested_by === mpaMe()) return problem(409, 'invalid_transition', 'The requester may not decide an own request.');
    Object.assign(r, { status: b.approve ? 'approved' : 'declined', decided_by: mpaMe(), decider_name: viewer()!.name, decided_at: new Date().toISOString(), decision_reason: b.reason!.trim(), row_version: r.row_version + 1 });
    return HttpResponse.json({ id: r.id, status: r.status, row_version: r.row_version }, tag(r.row_version));
  }),
  http.post(`${B}/settings/marketplace/requests/:id/apply`, ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const r = settingsState.mpaReqs.find((x) => x.id === params.id);
    if (!r) return problem(404, 'not_found', 'The request does not exist.');
    const p = ver(request, r.row_version); if (p) return p;
    if (r.status !== 'approved') return problem(409, 'invalid_transition', 'Only an approved request can be applied.');
    if (r.requested_by === mpaMe()) return problem(409, 'invalid_transition', 'The requester may not apply an own request.');
    if (r.decided_by === mpaMe()) return problem(409, 'invalid_transition', 'The approver may not apply an own decision.');
    if (r.action === 'rollback') {
      const rel = settingsState.mpaRels.find((x) => x.id === r.release_id);
      if (!rel) return problem(404, 'not_found', 'The rollback target release does not exist.');
      if (rel.card_key !== r.card_key) return fields({ path: '/release_id', code: 'invalid' });
      const why = mpaCompat(rel);
      if (why.length) return fields({ path: '/release_id', code: 'incompatible' });
    }
    Object.assign(r, { status: 'applied', applied_by: mpaMe(), applier_name: viewer()!.name, applied_at: new Date().toISOString(), row_version: r.row_version + 1 });
    return HttpResponse.json({ id: r.id, status: 'applied', row_version: r.row_version }, tag(r.row_version));
  }),
  http.get(`${B}/settings/marketplace/releases`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(settingsState.mpaRels.map(mpaRelView)); }),
  http.post(`${B}/settings/marketplace/releases`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Partial<MpaRel> & { reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (!/^[a-z]+:[a-z0-9_.-]{1,79}$/.test(b.card_key ?? '')) errs.push({ path: '/card_key', code: 'invalid' });
    if (!(b.version ?? '').trim()) errs.push({ path: '/version', code: 'required' });
    if (!['scan_pending', 'scan_pass', 'scan_fail'].includes(b.scan_status ?? '')) errs.push({ path: '/scan_status', code: 'invalid' });
    if (b.scan_status === 'scan_pass' && (!(b.fingerprint ?? '').trim() || !(b.scan_result ?? '').trim() || !b.scanned_at || Date.parse(b.scanned_at) > Date.now())) errs.push({ path: '/scan_status', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (settingsState.mpaRels.some((x) => x.card_key === b.card_key && x.version === b.version)) return problem(409, 'duplicate', 'That version is already recorded.');
    const rec: MpaRel = { id: crypto.randomUUID(), card_key: b.card_key!, version: b.version!, fingerprint: b.fingerprint ?? null, compat_min: b.compat_min ?? null, compat_max: b.compat_max ?? null, changelog_en: b.changelog_en ?? null, changelog_ar: b.changelog_ar ?? null, scan_status: b.scan_status!, scan_result: b.scan_result ?? null, scanned_at: b.scanned_at ?? null, depends_on: b.depends_on ?? [], conflicts: b.conflicts ?? [], enabled: false, released_by_name: viewer()!.name, released_at: new Date().toISOString(), row_version: 1 };
    settingsState.mpaRels.push(rec);
    return HttpResponse.json({ id: rec.id });
  }),
  http.put(`${B}/settings/marketplace/releases/:id/enabled`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const r = settingsState.mpaRels.find((x) => x.id === params.id);
    if (!r) return problem(404, 'not_found', 'The release does not exist.');
    const p = ver(request, r.row_version); if (p) return p;
    const b = await body<{ enabled?: boolean; reason?: string }>(request);
    if (typeof b.enabled !== 'boolean' || (b.reason ?? '').trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (b.enabled && mpaCompat(r).length) return fields({ path: '/enabled', code: 'incompatible' });
    r.enabled = b.enabled; r.row_version += 1;
    return HttpResponse.json({ id: r.id, enabled: r.enabled, row_version: r.row_version }, tag(r.row_version));
  }),
  // 0.15.102 (migration 0196): the interface features; read by every signed-in user, saved by an admin with a reason and If-Match
  http.get(`${B}/settings/ui-features`, () => { const g = guard(); if (g) return g; return HttpResponse.json(UF(), tag(UF().version)); }),
  // 0.15.10181 (migration 10181): the shipped defaults; the mock holds no changes, so no Changed dot shows in dev
  // C2-6 (migration 10361): recent changes and the PMO settings digest; the mock holds no changes
  http.get(`${B}/settings/changes`, ({ request }) => { const g = guard(); if (g) return g; const u = new URL(request.url); return HttpResponse.json({ days: Number(u.searchParams.get('days') ?? 7), exclude_mine: u.searchParams.get('exclude_mine') !== 'false', section: u.searchParams.get('section'), items: [], page: { limit: 50, next_cursor: null, total: 0 } }); }),
  http.get(`${B}/pmo/settings-digest`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ week: '2026-12-07', from: '2026-12-07T00:00:00Z', to: '2026-12-13T23:59:59Z', empty: true, truncated: false, change_count: 0, groups: [] }); }),
  http.post(`${B}/pmo/settings-digest/deliveries`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ week: '2026-12-07', sent: false, skipped: 'empty_week', change_count: 0 }); }),
  http.get(`${B}/pmo/settings-digest/settings`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ version: 1, enabled: false, day: 1, time: '09:00', channel: 'in_app', recipients: [], unsubscribed: [] }); }),
  http.put(`${B}/pmo/settings-digest/settings`, async ({ request }) => { const g = guard(); if (g) return g; const b = await body<Record<string, unknown>>(request); const rest = { ...b }; delete rest.reason; return HttpResponse.json({ version: 2, ...rest }); }),
  http.post(`${B}/pmo/settings-digest/unsubscriptions`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ version: 2, enabled: false, day: 1, time: '09:00', channel: 'in_app', recipients: [], unsubscribed: [] }); }),
  http.get(`${B}/settings/defaults`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [], limits: { retention_note: 'Retention may delete the earliest audit rows; then shipped is the oldest kept before, not the true shipped value.', never_saved_invisible: 'A setting that was never saved has no audit row and does not appear here.', creation_rows_excluded: 'A creation row with no before is excluded from the shipped basis.', scoped_and_personal: 'Scoped settings and personal-appearance settings get no Changed dot; the web maps keys to sections and dots only mapped keys.' } }); }),
  // 0.15.10182 (migration 10182): the settings of the Settings; the mock holds the seed until an admin saves
  http.get(`${B}/settings/system`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(SYS(), tag(SYS().version)); }),
  http.put(`${B}/settings/system`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = ver(request, SYS().version); if (p) return p;
    const b = await body<{ notify?: Record<string, unknown>; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    for (const k of Object.keys(b)) if (!['notify', 'reason'].includes(k)) errs.push({ path: `/${k}`, code: 'unknown_key' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    const n = b.notify ?? {};
    for (const k of Object.keys(n)) if (!['enabled', 'channel', 'sensitive'].includes(k)) errs.push({ path: `/notify/${k}`, code: 'unknown_key' });
    if (typeof n.enabled !== 'boolean') errs.push({ path: '/notify/enabled', code: 'invalid' });
    if (!['in_app', 'email'].includes(String(n.channel))) errs.push({ path: '/notify/channel', code: 'invalid' });
    const cats = ['security', 'identity', 'mail-policy', 'retention', 'pmo'];
    if (!Array.isArray(n.sensitive) || n.sensitive.some((x) => !cats.includes(String(x))) || new Set(n.sensitive).size !== (n.sensitive as unknown[]).length) errs.push({ path: '/notify/sensitive', code: 'invalid' });
    if (errs.length) return fields(...errs);
    SYS().notify = { enabled: n.enabled as boolean, channel: n.channel as 'in_app' | 'email', sensitive: n.sensitive as ('identity' | 'mail-policy' | 'pmo' | 'retention' | 'security')[] };
    SYS().version += 1;
    return HttpResponse.json(SYS(), tag(SYS().version));
  }),
  http.put(`${B}/settings/ui-features`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = ver(request, UF().version); if (p) return p;
    const b = await body<{ sections?: Record<string, Record<string, unknown>>; reason?: string } & Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    for (const k of Object.keys(b)) if (k !== 'sections' && k !== 'reason') errs.push({ path: `/${k}`, code: 'unknown_key' });
    const sec = b.sections ?? {};
    const oneOf = (o: Record<string, unknown>, path: string, k: string, list: string[]) => { if (!list.includes(String(o[k]))) errs.push({ path: `${path}/${k}`, code: 'invalid' }); };
    for (const [name, o] of Object.entries(sec)) {
      const path = `/sections/${name}`;
      if (name === 'avatars') {
        for (const k of Object.keys(o)) if (!['style', 'shape', 'palette', 'in_lists'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        oneOf(o, path, 'style', ['initials', 'gradient', 'geometric', 'none']); oneOf(o, path, 'shape', ['circle', 'rounded']); oneOf(o, path, 'palette', ['brand', 'varied']);
        if (typeof o.in_lists !== 'boolean') errs.push({ path: `${path}/in_lists`, code: 'invalid' });
      } else if (name === 'new_badge') {
        for (const k of Object.keys(o)) if (!['enabled', 'days'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (typeof o.enabled !== 'boolean') errs.push({ path: `${path}/enabled`, code: 'invalid' });
        if (!Number.isInteger(o.days)) errs.push({ path: `${path}/days`, code: 'invalid' });
        else if ((o.days as number) < 1 || (o.days as number) > 90) errs.push({ path: `${path}/days`, code: 'out_of_range' });
      } else if (name === 'inbox') {
        for (const k of Object.keys(o)) if (!['tabs_enabled', 'default_tab', 'priority_kinds'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (typeof o.tabs_enabled !== 'boolean') errs.push({ path: `${path}/tabs_enabled`, code: 'invalid' });
        oneOf(o, path, 'default_tab', ['all', 'priority', 'mentions', 'tasks', 'approvals', 'system']);
        const kinds = ['mention', 'followed_change', 'task_assigned', 'task_returned', 'task_rejected', 'task_approved', 'approval_due', 'reassigned', 'absence_alert', 'idle_task_alert', 'no_holder', 'system'];
        if (!Array.isArray(o.priority_kinds) || o.priority_kinds.some((x) => !kinds.includes(String(x)))) errs.push({ path: `${path}/priority_kinds`, code: 'invalid' });
      } else if (name === 'panel') {
        for (const k of Object.keys(o)) if (!['mode', 'width', 'show_tabs'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        oneOf(o, path, 'mode', ['popover', 'side_panel']); oneOf(o, path, 'width', ['narrow', 'medium', 'wide']);
        if (typeof o.show_tabs !== 'boolean') errs.push({ path: `${path}/show_tabs`, code: 'invalid' });
      } else if (name === 'view_pills') {
        for (const k of Object.keys(o)) if (k !== 'enabled') errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (typeof o.enabled !== 'boolean') errs.push({ path: `${path}/enabled`, code: 'invalid' });
      } else if (name === 'unsaved_guard') {
        const keys = ['enabled', 'settings', 'dialogs', 'drawers', 'inline', 'composers', 'navigation', 'pages'];
        for (const k of Object.keys(o)) if (!keys.includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        for (const k of keys) if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: o[k] === undefined ? 'required' : 'invalid' });
      } else if (name === 'data_hub') {
        for (const k of Object.keys(o)) if (!['widgets', 'badge', 'default_view', 'change_days'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (typeof o.badge !== 'boolean') errs.push({ path: `${path}/badge`, code: 'invalid' });
        if (o.change_days !== undefined) {
          if (typeof o.change_days !== 'number' || !Number.isInteger(o.change_days)) errs.push({ path: `${path}/change_days`, code: 'invalid' });
          else if ((o.change_days as number) < 7 || (o.change_days as number) > 365) errs.push({ path: `${path}/change_days`, code: 'out_of_range' });
        }
        const w = o.widgets as Record<string, unknown> | undefined;
        if (!w || typeof w !== 'object') errs.push({ path: `${path}/widgets`, code: 'invalid' });
        else for (const k of Object.keys(w)) {
          if (!['quick_bar', 'batches', 'template_changes', 'recent', 'health', 'admin'].includes(k)) errs.push({ path: `${path}/widgets/${k}`, code: 'unknown_key' });
          else if (typeof w[k] !== 'boolean') errs.push({ path: `${path}/widgets/${k}`, code: 'invalid' });
        }
        const v = o.default_view as Record<string, unknown> | undefined;
        if (!v || typeof v !== 'object') errs.push({ path: `${path}/default_view`, code: 'invalid' });
        else for (const k of Object.keys(v)) {
          if (!['templates', 'uploads', 'exports', 'master_import'].includes(k)) errs.push({ path: `${path}/default_view/${k}`, code: 'unknown_key' });
          else if (!['cards', 'rows', 'table', 'compact'].includes(String(v[k]))) errs.push({ path: `${path}/default_view/${k}`, code: 'invalid' });
        }
      } else if (name === 'dash_number_format') {
        for (const k of Object.keys(o)) {
          if (!['grouping', 'arabic_digits'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'dash_empty_state') {
        for (const k of Object.keys(o)) {
          if (!['na_label', 'empty_actions'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'dash_default_filter') {
        for (const k of Object.keys(o)) {
          if (!['enabled', 'banner'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'dash_compare_all') {
        for (const k of Object.keys(o)) {
          if (!['all_cards', 'remember'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'dash_keyboard') {
        for (const k of Object.keys(o)) {
          if (!['card_keys', 'still'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }

      } else if (name === 'calendar_feed') {
        for (const k of Object.keys(o)) {
          if (!['dlp_end', 'tool_calibration', 'meeting', 'field_trip', 'vehicle_due', 'pm_due'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'time_tracking') {
        for (const k of Object.keys(o)) if (!['enabled', 'allow_timer', 'billable_flag', 'require_note', 'max_hours_per_day', 'week_start', 'lock_days'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        for (const k of ['enabled', 'allow_timer', 'billable_flag', 'require_note'] as const) if (o[k] !== undefined && typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        if (o.max_hours_per_day !== undefined && (!Number.isInteger(o.max_hours_per_day) || (o.max_hours_per_day as number) < 1 || (o.max_hours_per_day as number) > 24)) errs.push({ path: `${path}/max_hours_per_day`, code: 'out_of_range' });
        if (o.lock_days !== undefined && (!Number.isInteger(o.lock_days) || (o.lock_days as number) < 0 || (o.lock_days as number) > 30)) errs.push({ path: `${path}/lock_days`, code: 'out_of_range' });
        if (o.week_start !== undefined) oneOf(o, path, 'week_start', ['sat', 'sun', 'mon']);

      } else if (name === 'dash_print') {
        for (const k of Object.keys(o)) {
          if (!['filter_header', 'card_csv'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'due_dates') {
        const bools = ['enabled', 'snag', 'issue', 'risk', 'meeting_action', 'document'];
        for (const k of Object.keys(o)) {
          if (bools.includes(k)) { if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' }); }
          else if (k === 'lead_days') { if (!Array.isArray(o[k]) || (o[k] as unknown[]).length > 6 || !(o[k] as unknown[]).every((v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 90)) errs.push({ path: `${path}/${k}`, code: 'invalid' }); }
        }
      } else if (name === 'acceptance') {
        const bools = ['fail_opens_snag', 'gate_requires_pass', 'pass_rate_in_report'];
        for (const k of Object.keys(o)) {
          if (bools.includes(k)) { if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' }); }
          else if (['snag_type_id', 'snag_severity'].includes(k)) { if (typeof o[k] !== 'string') errs.push({ path: `${path}/${k}`, code: 'invalid' }); }
          else if (k === 'snag_scope') { if (o[k] !== 'CW' && o[k] !== 'TE') errs.push({ path: `${path}/${k}`, code: 'invalid' }); }
          else if (k === 'gate_codes') { if (!Array.isArray(o[k]) || (o[k] as unknown[]).length > 20 || (o[k] as unknown[]).some((c) => typeof c !== 'string' || !/^[A-Za-z0-9_.-]{1,30}$/.test(c))) errs.push({ path: `${path}/${k}`, code: 'invalid' }); }
          else if (['pass_rate_amber', 'pass_rate_red'].includes(k)) { if (!Number.isInteger(o[k]) || (o[k] as number) < 0 || (o[k] as number) > 100) errs.push({ path: `${path}/${k}`, code: 'invalid' }); }
          else errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        }
      } else if (name === 'row_quick') {
        for (const k of Object.keys(o)) {
          if (!['hover_actions', 'add_key'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'field_pwa') {
        for (const k of Object.keys(o)) if (!['enabled', 'cache_hours', 'max_queue', 'max_photo_mb', 'sync_seconds', 'show_distance', 'distance_unit', 'conflict_enabled', 'conflict_auto_merge', 'conflict_manual_fields', 'conflict_attachment_fields', 'conflict_keep_both', 'conflict_notify_owner', 'conflict_max_retries', 'conflict_backoff_base_seconds', 'conflict_backoff_cap_seconds'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (typeof o.enabled !== 'boolean') errs.push({ path: `${path}/enabled`, code: 'invalid' });
        for (const k of ['conflict_enabled', 'conflict_auto_merge', 'conflict_keep_both', 'conflict_notify_owner'] as const) if (o[k] !== undefined && typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        for (const k of ['conflict_manual_fields', 'conflict_attachment_fields'] as const) if (o[k] !== undefined && (!Array.isArray(o[k]) || (o[k] as unknown[]).length > 200 || (o[k] as unknown[]).some((e) => typeof e !== 'string' || e.length > 200))) errs.push({ path: `${path}/${k}`, code: 'invalid' });
        for (const [k, lo, hi] of [['conflict_max_retries', 0, 50], ['conflict_backoff_base_seconds', 1, 86400], ['conflict_backoff_cap_seconds', 1, 604800]] as const) if (o[k] !== undefined && (!Number.isInteger(o[k]) || (o[k] as number) < lo || (o[k] as number) > hi)) errs.push({ path: `${path}/${k}`, code: 'invalid' });
        if (o.show_distance !== undefined && typeof o.show_distance !== 'boolean') errs.push({ path: `${path}/show_distance`, code: 'invalid' });
        if (o.distance_unit !== undefined && o.distance_unit !== 'km' && o.distance_unit !== 'mi') errs.push({ path: `${path}/distance_unit`, code: 'invalid' });
        for (const [k, lo, hi] of [['cache_hours', 1, 168], ['max_queue', 5, 200], ['max_photo_mb', 1, 25], ['sync_seconds', 15, 600]] as const) {
          const n = o[k];
          if (typeof n !== 'number' || !Number.isInteger(n) || n < lo || n > hi) errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'map') {
        for (const k of Object.keys(o)) if (!['enabled', 'tile_url', 'min_zoom', 'max_zoom', 'attribution', 'center_lat', 'center_lon', 'default_zoom', 'weather_mode', 'weather_note_en', 'weather_note_ar', 'route_link_url', 'tile_source', 'google_enabled', 'google_layer', 'geocoding_provider', 'google_region', 'gis_enabled', 'gis_provider', 'gis_layers_visible', 'gis_cluster_radius_px', 'gis_geofence_radius_m', 'gis_field_collection_enabled', 'gis_offline_enabled', 'gis_require_geofence', 'gis_max_accuracy_m', 'gis_notify_on_collection', 'gis_ai_draft_enabled', 'gis_route_max_stops'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (typeof o.enabled !== 'boolean') errs.push({ path: `${path}/enabled`, code: 'invalid' });
        if (typeof o.tile_url !== 'string' || !isSafeTileTemplate(o.tile_url)) errs.push({ path: `${path}/tile_url`, code: 'invalid' });
        if (o.route_link_url !== undefined && (typeof o.route_link_url !== 'string' || (o.route_link_url !== '' && (!/^https:\/\/[A-Za-z0-9.-]+(\/[A-Za-z0-9._~%/{}?=&,+:@!-]*)?$/.test(o.route_link_url) || !o.route_link_url.includes('{points}'))))) errs.push({ path: `${path}/route_link_url`, code: 'invalid' });
        for (const k of ['min_zoom', 'max_zoom', 'default_zoom'] as const) { const n = o[k]; if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 19) errs.push({ path: `${path}/${k}`, code: 'invalid' }); }
        if (typeof o.min_zoom === 'number' && typeof o.max_zoom === 'number' && o.max_zoom < o.min_zoom) errs.push({ path: `${path}/max_zoom`, code: 'out_of_range' });
        if (typeof o.attribution !== 'string' || o.attribution.length > 200) errs.push({ path: `${path}/attribution`, code: 'invalid' });
        if (typeof o.center_lat !== 'number' || o.center_lat < -85 || o.center_lat > 85) errs.push({ path: `${path}/center_lat`, code: 'invalid' });
        if (typeof o.center_lon !== 'number' || o.center_lon < -180 || o.center_lon > 180) errs.push({ path: `${path}/center_lon`, code: 'invalid' });
        if (!['off', 'manual', 'forecast'].includes(o.weather_mode as string)) errs.push({ path: `${path}/weather_mode`, code: 'invalid' });
        if (typeof o.weather_note_en !== 'string' || o.weather_note_en.length > 500) errs.push({ path: `${path}/weather_note_en`, code: 'invalid' });
        if (typeof o.weather_note_ar !== 'string' || o.weather_note_ar.length > 500) errs.push({ path: `${path}/weather_note_ar`, code: 'invalid' });
        oneOf(o, path, 'tile_source', ['self_hosted', 'google']);
        oneOf(o, path, 'google_layer', ['roadmap', 'satellite']);
        oneOf(o, path, 'geocoding_provider', ['none', 'google']);
        if (typeof o.google_enabled !== 'boolean') errs.push({ path: `${path}/google_enabled`, code: 'invalid' });
        if (typeof o.google_region !== 'string' || (o.google_region !== '' && !/^[A-Za-z]{2}$/.test(o.google_region))) errs.push({ path: `${path}/google_region`, code: 'invalid' });
        if ((o.tile_source === 'google' || o.geocoding_provider === 'google') && o.google_enabled !== true) errs.push({ path: `${path}/google_enabled`, code: 'invalid' });
        // 0.15.12308 (migration 12308): the GIS layer keys are optional in a stored section; when present they are checked exactly as the database checks them.
        for (const k of ['gis_enabled', 'gis_field_collection_enabled', 'gis_offline_enabled', 'gis_require_geofence', 'gis_notify_on_collection', 'gis_ai_draft_enabled'] as const) if (o[k] !== undefined && typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        if (o.gis_provider !== undefined && o.gis_provider !== 'osm' && o.gis_provider !== 'google') errs.push({ path: `${path}/gis_provider`, code: 'invalid' });
        if (o.gis_provider === 'google' && o.google_enabled !== true) errs.push({ path: `${path}/gis_provider`, code: 'invalid' });
        if (o.gis_layers_visible !== undefined && (!Array.isArray(o.gis_layers_visible) || o.gis_layers_visible.length > 50 || o.gis_layers_visible.some((e) => typeof e !== 'string' || e.length > 60))) errs.push({ path: `${path}/gis_layers_visible`, code: 'invalid' });
        for (const [k, lo, hi] of [['gis_cluster_radius_px', 0, 200], ['gis_geofence_radius_m', 10, 100000], ['gis_max_accuracy_m', 1, 10000], ['gis_route_max_stops', 1, 200]] as const) if (o[k] !== undefined && (!Number.isInteger(o[k]) || (o[k] as number) < lo || (o[k] as number) > hi)) errs.push({ path: `${path}/${k}`, code: 'invalid' });
      } else if (name === 'derived_dates') {
        for (const k of Object.keys(o)) {
          if (!['warranty_end', 'equipment_next_due', 'equipment_interval_months', 'template_tokens'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (k === 'equipment_interval_months') { if (!Number.isInteger(o[k]) || (o[k] as number) < 1 || (o[k] as number) > 120) errs.push({ path: `${path}/${k}`, code: 'out_of_range' }); }
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'comment_engine') {
        for (const k of Object.keys(o)) {
          if (k !== 'enabled') errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
          else if (typeof o[k] !== 'boolean') errs.push({ path: `${path}/${k}`, code: 'invalid' });
        }
      } else if (name === 'field_registers') {
        for (const k of Object.keys(o)) if (k !== 'keys') errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        const ks = o.keys;
        if (ks !== undefined && (!Array.isArray(ks) || ks.length > 20 || ks.some((x) => typeof x !== 'string' || !/^[a-z0-9_]{2,40}$/.test(x)))) errs.push({ path: `${path}/keys`, code: 'invalid' });
      } else if (name === 'triage') {
        for (const key of Object.keys(o)) if (!['keys', 'later', 'group', 'bulk_confirm'].includes(key)) errs.push({ path: `${path}/${key}`, code: 'unknown_key' });
        if (o.keys !== undefined && typeof o.keys !== 'boolean') errs.push({ path: `${path}/keys`, code: 'invalid' });
        if (o.later !== undefined && !['tomorrow', 'next_sunday', 'in_a_week'].includes(o.later as string)) errs.push({ path: `${path}/later`, code: 'invalid' });
        if (o.bulk_confirm !== undefined && (!Number.isInteger(o.bulk_confirm) || (o.bulk_confirm as number) < 2 || (o.bulk_confirm as number) > 500)) errs.push({ path: `${path}/bulk_confirm`, code: 'out_of_range' });
        if (o.group !== undefined && !['none', 'record', 'kind'].includes(o.group as string)) errs.push({ path: `${path}/group`, code: 'invalid' });
      } else if (name === 'notify_bundle') {
        for (const key of Object.keys(o)) if (!['enabled', 'min_count', 'window_hours', 'mark_all_on_open'].includes(key)) errs.push({ path: `${path}/${key}`, code: 'unknown_key' });
        for (const key of ['enabled', 'mark_all_on_open']) if (o[key] !== undefined && typeof o[key] !== 'boolean') errs.push({ path: `${path}/${key}`, code: 'invalid' });
        const rng: Record<string, [number, number]> = { min_count: [2, 20], window_hours: [1, 168] };
        for (const [key, [lo, hi]] of Object.entries(rng)) if (o[key] !== undefined && (!Number.isInteger(o[key]) || (o[key] as number) < lo || (o[key] as number) > hi)) errs.push({ path: `${path}/${key}`, code: 'out_of_range' });
      } else if (name === 'contractor_watch') {
        const bools = ['enabled', 'include_expiring', 'include_missing', 'show_ok'];
        for (const key of Object.keys(o)) if (![...bools, 'min_score', 'min_late_tasks'].includes(key)) errs.push({ path: `${path}/${key}`, code: 'unknown_key' });
        for (const key of bools) if (o[key] !== undefined && typeof o[key] !== 'boolean') errs.push({ path: `${path}/${key}`, code: 'invalid' });
        if (o.min_score !== undefined && (!Number.isInteger(o.min_score) || (o.min_score as number) < 0 || (o.min_score as number) > 100)) errs.push({ path: `${path}/min_score`, code: 'out_of_range' });
        if (o.min_late_tasks !== undefined && (!Number.isInteger(o.min_late_tasks) || (o.min_late_tasks as number) < 0 || (o.min_late_tasks as number) > 1000)) errs.push({ path: `${path}/min_late_tasks`, code: 'out_of_range' });
      } else if (name === 'cpm') {
        for (const key of Object.keys(o)) if (!['enabled', 'show_float', 'near_days', 'deadline', 'deadline_offset_days', 'min_duration_days'].includes(key)) errs.push({ path: `${path}/${key}`, code: 'unknown_key' });
        for (const key of ['enabled', 'show_float']) if (o[key] !== undefined && typeof o[key] !== 'boolean') errs.push({ path: `${path}/${key}`, code: 'invalid' });
        if (o.deadline !== undefined && !['baseline', 'none'].includes(o.deadline as string)) errs.push({ path: `${path}/deadline`, code: 'invalid' });
        const rng: Record<string, [number, number]> = { near_days: [0, 90], min_duration_days: [0, 30], deadline_offset_days: [-365, 365] };
        for (const [key, [lo, hi]] of Object.entries(rng)) if (o[key] !== undefined && (!Number.isInteger(o[key]) || (o[key] as number) < lo || (o[key] as number) > hi)) errs.push({ path: `${path}/${key}`, code: 'out_of_range' });
      } else if (name === 'whatif') {
        // Items 80+137 (migration 9700): what-if scenario controls on the site timeline.
        for (const key of Object.keys(o)) if (!['enabled', 'max_delta_days', 'max_moves', 'show_float_impact'].includes(key)) errs.push({ path: `${path}/${key}`, code: 'unknown_key' });
        for (const key of ['enabled', 'show_float_impact']) if (o[key] !== undefined && typeof o[key] !== 'boolean') errs.push({ path: `${path}/${key}`, code: 'invalid' });
        const rng: Record<string, [number, number]> = { max_delta_days: [1, 3650], max_moves: [1, 50] };
        for (const [key, [lo, hi]] of Object.entries(rng)) if (o[key] !== undefined && (!Number.isInteger(o[key]) || (o[key] as number) < lo || (o[key] as number) > hi)) errs.push({ path: `${path}/${key}`, code: 'out_of_range' });
      } else if (name === 'pmo_wbs') {
        for (const key of Object.keys(o)) if (!['enabled', 'levelling_enabled', 'near_days', 'max_moves', 'horizon_weeks'].includes(key)) errs.push({ path: `${path}/${key}`, code: 'unknown_key' });
        for (const key of ['enabled', 'levelling_enabled']) if (o[key] !== undefined && typeof o[key] !== 'boolean') errs.push({ path: `${path}/${key}`, code: 'invalid' });
        const rng: Record<string, [number, number]> = { near_days: [0, 30], max_moves: [1, 100], horizon_weeks: [1, 26] };
        for (const [key, [lo, hi]] of Object.entries(rng)) if (o[key] !== undefined && (!Number.isInteger(o[key]) || (o[key] as number) < lo || (o[key] as number) > hi)) errs.push({ path: `${path}/${key}`, code: 'out_of_range' });
      } else if (name === 'field_first') {
        for (const key of Object.keys(o)) if (!['tab_bar', 'pull_refresh', 'one_hand'].includes(key)) errs.push({ path: `${path}/${key}`, code: 'unknown_key' });
        for (const key of ['tab_bar', 'pull_refresh', 'one_hand']) if (o[key] !== undefined && typeof o[key] !== 'boolean') errs.push({ path: `${path}/${key}`, code: 'invalid' });
      } else if (name === 'my_day') {
        for (const k of Object.keys(o)) if (!['enabled', 'change_days'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (o.enabled !== undefined && typeof o.enabled !== 'boolean') errs.push({ path: `${path}/enabled`, code: 'invalid' });
        if (o.change_days !== undefined && (!Number.isInteger(o.change_days) || (o.change_days as number) < 1 || (o.change_days as number) > 30)) errs.push({ path: `${path}/change_days`, code: 'out_of_range' });
      } else if (name === 'finance_hub') {
        for (const k of Object.keys(o)) if (!['widgets', 'settle_warn_days', 'aging_days', 'match_tolerance_pct', 'block_payment'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (o.match_tolerance_pct !== undefined && (typeof o.match_tolerance_pct !== 'number' || o.match_tolerance_pct < 0 || o.match_tolerance_pct > 100)) errs.push({ path: `${path}/match_tolerance_pct`, code: 'invalid' });
        if (o.block_payment !== undefined && typeof o.block_payment !== 'boolean') errs.push({ path: `${path}/block_payment`, code: 'invalid' });
        const w = o.widgets as Record<string, unknown> | undefined;
        if (!w || typeof w !== 'object') errs.push({ path: `${path}/widgets`, code: 'invalid' });
        else for (const k of Object.keys(w)) {
          if (!['advances', 'invoices', 'controls', 'quick_links', 'templates', 'outstanding'].includes(k)) errs.push({ path: `${path}/widgets/${k}`, code: 'unknown_key' });
          else if (typeof w[k] !== 'boolean') errs.push({ path: `${path}/widgets/${k}`, code: 'invalid' });
        }
        if (!Number.isInteger(o.settle_warn_days)) errs.push({ path: `${path}/settle_warn_days`, code: 'invalid' });
        else if ((o.settle_warn_days as number) < 1 || (o.settle_warn_days as number) > 365) errs.push({ path: `${path}/settle_warn_days`, code: 'out_of_range' });
        const a = o.aging_days;
        if (!Array.isArray(a) || a.length < 2 || a.length > 6 || !a.every((x) => Number.isInteger(x) && x >= 1 && x <= 365) || a.some((x, i) => i > 0 && (a[i - 1] as number) >= (x as number))) errs.push({ path: `${path}/aging_days`, code: 'invalid' });
      } else if (name === 'polling') {
        for (const k of Object.keys(o)) if (!['menu_seconds', 'presence_seconds', 'data_hub_seconds'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        for (const k of ['menu_seconds', 'presence_seconds', 'data_hub_seconds'] as const) {
          const n = o[k];
          if (n === undefined) continue;
          if (typeof n !== 'number' || !Number.isInteger(n)) errs.push({ path: `${path}/${k}`, code: 'invalid' });
          else if (n < 5 || n > 600) errs.push({ path: `${path}/${k}`, code: 'out_of_range' });
        }
      } else if (name === 'records') {
        for (const k of Object.keys(o)) if (k !== 'recent_max') errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (o.recent_max !== undefined) {
          if (typeof o.recent_max !== 'number' || !Number.isInteger(o.recent_max)) errs.push({ path: `${path}/recent_max`, code: 'invalid' });
          else if ((o.recent_max as number) < 1 || (o.recent_max as number) > 50) errs.push({ path: `${path}/recent_max`, code: 'out_of_range' });
        }
      } else if (name === 'site_hub') {
        for (const k of Object.keys(o)) if (!['pinned', 'scopes', 'default_scopes', 'hidden_cols', 'names'].includes(k)) errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        if (o.pinned !== undefined) {
          if (typeof o.pinned !== 'number' || !Number.isInteger(o.pinned) || o.pinned < 0) errs.push({ path: `${path}/pinned`, code: 'invalid' });
          else if (o.pinned > 6) errs.push({ path: `${path}/pinned`, code: 'out_of_range' });
        }
        for (const lk of ['scopes', 'default_scopes'] as const) {
          const v = o[lk];
          if (v === undefined) continue;
          if (!Array.isArray(v)) errs.push({ path: `${path}/${lk}`, code: 'invalid' });
          else if (v.length > 20) errs.push({ path: `${path}/${lk}`, code: 'out_of_range' });
          else if (v.some((x) => typeof x !== 'string' || !/^[a-z][a-z0-9_]{0,40}$/.test(x)) || new Set(v).size !== v.length) errs.push({ path: `${path}/${lk}`, code: 'invalid' });
        }
        if (o.hidden_cols !== undefined) {
          const v = o.hidden_cols;
          if (!Array.isArray(v)) errs.push({ path: `${path}/hidden_cols`, code: 'invalid' });
          else if (v.length > 400) errs.push({ path: `${path}/hidden_cols`, code: 'out_of_range' });
          else if (v.some((x) => typeof x !== 'number' || !Number.isInteger(x) || x < 0 || x > 9999)) errs.push({ path: `${path}/hidden_cols`, code: 'invalid' });
        }
        if (o.names !== undefined) {
          const v = o.names as { key?: unknown; en?: unknown; ar?: unknown }[];
          const norm = (x: unknown) => String(x ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
          const badName = (x: { key?: unknown; en?: unknown; ar?: unknown }) => !x || typeof x !== 'object' || Array.isArray(x)
            || Object.keys(x).some((k) => !['key', 'en', 'ar'].includes(k)) || typeof x.key !== 'string' || !/^[a-z][a-z0-9_]{0,40}$/.test(x.key)
            || typeof x.en !== 'string' || x.en.trim().length < 1 || x.en.trim().length > 60
            || typeof x.ar !== 'string' || x.ar.trim().length < 1 || x.ar.trim().length > 60;
          if (!Array.isArray(v)) errs.push({ path: `${path}/names`, code: 'invalid' });
          else if (v.length > 20) errs.push({ path: `${path}/names`, code: 'out_of_range' });
          else if (v.some(badName) || v.filter((x) => x.key === 'hub').length !== 1
            || new Set(v.map((x) => x.key)).size !== v.length
            || new Set(v.map((x) => norm(x.en))).size !== v.length
            || new Set(v.map((x) => norm(x.ar))).size !== v.length) errs.push({ path: `${path}/names`, code: 'invalid' });
        }
      } else if (name === 'charts') {
        for (const k of Object.keys(o)) if (k !== 'tones') errs.push({ path: `${path}/${k}`, code: 'unknown_key' });
        const tn = o.tones;
        if (tn !== undefined) {
          if (!Array.isArray(tn) || tn.some((x) => typeof x !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(x))) errs.push({ path: `${path}/tones`, code: 'invalid' });
          else if (tn.length < 4 || tn.length > 12) errs.push({ path: `${path}/tones`, code: 'out_of_range' });
        }
      } else if (name === 'contract_lifecycle') {
        // 0.15.9636 (PMO-12): the contract lifecycle thresholds (Settings > Screens > Contract lifecycle).
        for (const key of Object.keys(o)) if (!['enabled', 'expiry_warn_days', 'renewal_warn_days', 'critical_days', 'default_currency', 'amendment_approval_levels', 'require_reason'].includes(key)) errs.push({ path: `${path}/${key}`, code: 'unknown_key' });
        for (const key of ['enabled', 'require_reason']) if (o[key] !== undefined && typeof o[key] !== 'boolean') errs.push({ path: `${path}/${key}`, code: 'invalid' });
        const rng: Record<string, [number, number]> = { expiry_warn_days: [1, 365], renewal_warn_days: [1, 365], critical_days: [0, 90], amendment_approval_levels: [1, 3] };
        for (const [key, [lo, hi]] of Object.entries(rng)) if (o[key] !== undefined && (!Number.isInteger(o[key]) || (o[key] as number) < lo || (o[key] as number) > hi)) errs.push({ path: `${path}/${key}`, code: 'out_of_range' });
        if (o.default_currency !== undefined && (typeof o.default_currency !== 'string' || !/^[A-Z]{3}$/.test(o.default_currency))) errs.push({ path: `${path}/default_currency`, code: 'invalid' });
      } else if (name === 'quality_capa') {
        // 0.15.11990: quality failure -> NCR -> CAPA settings (ui.features section quality_capa, seed in uiFeatures.ts).
        const keys = ['enabled', 'ncr_severities', 'sla_days', 'critical_blocks_acceptance', 'independent_reviewer', 'effectiveness_days', 'recheck_required', 'overdue_escalation_days', 'recurrence_escalation_count', 'ai_draft_enabled', 'initiation'];
        for (const key of Object.keys(o)) if (!keys.includes(key)) errs.push({ path: `${path}/${key}`, code: 'unknown_key' });
        for (const key of ['enabled', 'critical_blocks_acceptance', 'independent_reviewer', 'recheck_required', 'ai_draft_enabled']) if (o[key] !== undefined && typeof o[key] !== 'boolean') errs.push({ path: `${path}/${key}`, code: 'invalid' });
        if (o.ncr_severities !== undefined && (!Array.isArray(o.ncr_severities) || o.ncr_severities.some((x) => typeof x !== 'string' || !x.trim()))) errs.push({ path: `${path}/ncr_severities`, code: 'invalid' });
        const sla = o.sla_days as Record<string, unknown> | undefined;
        if (sla !== undefined && (typeof sla !== 'object' || sla === null || Array.isArray(sla) || Object.values(sla).some((v) => !Number.isInteger(v) || (v as number) < 0 || (v as number) > 3650))) errs.push({ path: `${path}/sla_days`, code: 'invalid' });
        const rng: Record<string, [number, number]> = { effectiveness_days: [0, 3650], overdue_escalation_days: [0, 3650], recurrence_escalation_count: [1, 100] };
        for (const [key, [lo, hi]] of Object.entries(rng)) if (o[key] !== undefined && (!Number.isInteger(o[key]) || (o[key] as number) < lo || (o[key] as number) > hi)) errs.push({ path: `${path}/${key}`, code: 'out_of_range' });
        const ini = o.initiation as Record<string, unknown> | undefined;
        if (ini !== undefined) {
          if (typeof ini !== 'object' || ini === null || Array.isArray(ini)) errs.push({ path: `${path}/initiation`, code: 'invalid' });
          else {
            const ikeys = ['enabled', 'plan_required', 'min_acceptance_criteria', 'min_qc_checkpoints', 'require_measurable_criteria', 'require_independent_effectiveness_reviewer', 'ai_draft_enabled', 'notify_on_blocked'];
            for (const key of Object.keys(ini)) if (!ikeys.includes(key)) errs.push({ path: `${path}/initiation/${key}`, code: 'unknown_key' });
            for (const key of ['enabled', 'plan_required', 'require_measurable_criteria', 'require_independent_effectiveness_reviewer', 'ai_draft_enabled', 'notify_on_blocked']) if (ini[key] !== undefined && typeof ini[key] !== 'boolean') errs.push({ path: `${path}/initiation/${key}`, code: 'invalid' });
            for (const key of ['min_acceptance_criteria', 'min_qc_checkpoints']) if (ini[key] !== undefined && (!Number.isInteger(ini[key]) || (ini[key] as number) < 0 || (ini[key] as number) > 100)) errs.push({ path: `${path}/initiation/${key}`, code: 'out_of_range' });
          }
        }
      } else errs.push({ path, code: 'unknown_key' });
    }
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    C().uiFeatures = { sections: { ...UF().sections, ...sec } as UiFeaturesSetting['sections'], version: UF().version + 1, updated_by: me(), updated_at: new Date().toISOString() }; save();
    return HttpResponse.json(UF(), tag(UF().version));
  }),
  // 0.15.9635 (migration 9635): Google Maps as a settings option (status, geocoding, the write-only API key)
  http.get(`${B}/maps/google/status`, () => {
    const g = guard(); if (g) return g;
    const m = (UF().sections as unknown as Record<string, Record<string, unknown>>).map ?? {};
    const enabled = m.google_enabled === true;
    const available = enabled && settingsState.mapGoogleKey;
    return HttpResponse.json({ available, enabled, key_configured: settingsState.mapGoogleKey, tile_source: m.tile_source ?? 'self_hosted', google_layer: m.google_layer ?? 'roadmap', geocoding: available && m.geocoding_provider === 'google', region: m.google_region ?? '' });
  }),
  http.get(`${B}/maps/google/geocode`, ({ request }) => {
    const g = guard(); if (g) return g;
    const q = new URL(request.url).searchParams.get('q') ?? '';
    if (q.trim() === '') return problem(422, 'validation_failed', 'An address.');
    return HttpResponse.json({ results: [{ lat: 32.9, lon: 13.2, label: 'Tripoli, Libya', place_id: 'mock-tripoli' }] });
  }),
  http.get(`${B}/settings/map-google-key`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ key_configured: settingsState.mapGoogleKey, version: settingsState.mapGoogleKeyVersion }, tag(settingsState.mapGoogleKeyVersion)); }),
  http.put(`${B}/settings/map-google-key`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, settingsState.mapGoogleKeyVersion); if (p) return p;
    const b = await body<{ reason?: string; key?: string; clear?: boolean }>(request);
    const errs: { path: string; code: string }[] = [];
    if (typeof b.reason !== 'string' || b.reason.trim().length < 3) errs.push({ path: '/reason', code: 'invalid' });
    if (b.clear === true) { if (b.key) errs.push({ path: '/key', code: 'invalid' }); }
    else if (typeof b.key !== 'string' || !/^[A-Za-z0-9_-]{20,100}$/.test(b.key)) errs.push({ path: '/key', code: 'invalid' });
    if (errs.length) return fields(...errs);
    setMapGoogleKey(b.clear === true ? false : true);
    setMapGoogleKeyVersion(settingsState.mapGoogleKeyVersion + 1);
    save();
    return HttpResponse.json({ key_configured: settingsState.mapGoogleKey, version: settingsState.mapGoogleKeyVersion }, tag(settingsState.mapGoogleKeyVersion));
  }),
  // 9886: the due-date overdue escalation policy
  http.get(`${B}/settings/due-date-escalation`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(DDE(), tag(DDE().version)); }),
  http.put(`${B}/settings/due-date-escalation`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, DDE().version); if (p) return p;
    const b = await body<Partial<DdeState> & { reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const errs: { path: string; code: string }[] = [];
    if (b.enabled !== undefined && typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'invalid' });
    if (b.overdue_days !== undefined && !(Array.isArray(b.overdue_days) && b.overdue_days.length >= 1 && b.overdue_days.length <= 6 && b.overdue_days.every((d) => int(d, 1, 90)))) errs.push({ path: '/overdue_days', code: 'invalid' });
    if (b.escalate_after_days !== undefined && !int(b.escalate_after_days, 0, 90)) errs.push({ path: '/escalate_after_days', code: 'invalid' });
    if (b.quiet_start !== undefined && !int(b.quiet_start, 0, 23)) errs.push({ path: '/quiet_start', code: 'invalid' });
    if (b.quiet_end !== undefined && !int(b.quiet_end, 0, 23)) errs.push({ path: '/quiet_end', code: 'invalid' });
    if (b.channels && (b.channels.email || b.channels.push)) errs.push({ path: '/channels', code: 'invalid' });
    if (errs.length) return fields(...errs);
    const rest: Partial<DdeState> = { ...b }; delete (rest as { reason?: string }).reason;
    Object.assign(DDE(), rest, { channels: { in_app: rest.channels?.in_app ?? DDE().channels.in_app, email: false, push: false }, version: DDE().version + 1 }); save();
    return HttpResponse.json(DDE(), tag(DDE().version));
  }),
  // 0.15.640 (migration 0760): the expiry radar
  http.get(`${B}/settings/expiry-radar`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(C().expiryRadar, tag(C().expiryRadar.version)); }),
  http.put(`${B}/settings/expiry-radar`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, C().expiryRadar.version); if (p) return p;
    const b = await body<{ enabled?: boolean; registers?: { register_key: string; field: string; lead_days: number[]; enabled?: boolean; recipients?: string; repeat_days?: number; overdue_days?: number }[]; contract_payments?: { enabled?: boolean; lead_days?: number[] }; delegation_ends?: { enabled?: boolean; lead_days?: number[]; roles?: boolean; delegations?: boolean; groups?: boolean }; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if (!Array.isArray(b.registers)) errs.push({ path: '/registers', code: 'required' });
    const cands = C().expiryRadar.candidates;
    (b.registers ?? []).forEach((r, i) => {
      const c = cands.find((x) => x.register_key === r.register_key);
      if (!c) errs.push({ path: `/registers/${i}/register_key`, code: 'invalid' });
      else if (!c.fields.some((x) => x.code === r.field)) errs.push({ path: `/registers/${i}/field`, code: 'invalid' });
      const l = r.lead_days ?? [];
      if (!Array.isArray(l) || l.length < 1 || l.length > 6) errs.push({ path: `/registers/${i}/lead_days`, code: 'invalid' });
      else if (!l.every((d) => int(d, 1, 365))) errs.push({ path: `/registers/${i}/lead_days`, code: 'out_of_range' });
      else if (new Set(l).size !== l.length) errs.push({ path: `/registers/${i}/lead_days`, code: 'duplicate' });
      if (r.recipients !== undefined && !['matrix', 'responsible', 'both'].includes(r.recipients)) errs.push({ path: `/registers/${i}/recipients`, code: 'invalid' });
      if (r.overdue_days !== undefined && !int(r.overdue_days, 0, 365)) errs.push({ path: `/registers/${i}/overdue_days`, code: 'out_of_range' });
      if (r.repeat_days !== undefined && !int(r.repeat_days, 0, 365)) errs.push({ path: `/registers/${i}/repeat_days`, code: 'out_of_range' });
    });
    // 4731: the two reminder sources; absent keeps the stored values, as the real API does
    for (const name of ['contract_payments', 'delegation_ends'] as const) {
      const s = b[name];
      if (s === undefined) continue;
      if (typeof s.enabled !== 'boolean') errs.push({ path: `/${name}/enabled`, code: 'invalid' });
      const l = s.lead_days ?? [];
      if (!Array.isArray(l) || l.length < 1 || l.length > 6) errs.push({ path: `/${name}/lead_days`, code: 'invalid' });
      else if (!l.every((d) => int(d, 1, 365))) errs.push({ path: `/${name}/lead_days`, code: 'out_of_range' });
      else if (new Set(l).size !== l.length) errs.push({ path: `/${name}/lead_days`, code: 'duplicate' });
    }
    for (const t of ['roles', 'delegations', 'groups'] as const) {
      if (b.delegation_ends?.[t] !== undefined && typeof b.delegation_ends[t] !== 'boolean') errs.push({ path: `/delegation_ends/${t}`, code: 'invalid' });
    }
    const r = reasonErr(b.reason); if (r) return r;
    if (errs.length) return fields(...errs);
    const regs = b.registers!.map((r) => {
      const c = cands.find((x) => x.register_key === r.register_key)!;
      const fl = c.fields.find((x) => x.code === r.field)!;
      return { register_key: r.register_key, name_en: c.name_en, name_ar: c.name_ar, field: r.field, field_label_en: fl.label_en, field_label_ar: fl.label_ar, lead_days: [...r.lead_days].sort((x, y) => x - y), enabled: r.enabled ?? true, recipients: (r.recipients ?? 'matrix') as 'matrix' | 'responsible' | 'both', repeat_days: r.repeat_days ?? 0, overdue_days: r.overdue_days ?? 0 };
    });
    C().expiryRadar = { ...C().expiryRadar, enabled: b.enabled!, registers: regs,
      contract_payments: b.contract_payments ? { enabled: b.contract_payments.enabled!, lead_days: [...b.contract_payments.lead_days!].sort((x, y) => x - y) } : C().expiryRadar.contract_payments,
      delegation_ends: b.delegation_ends ? { enabled: b.delegation_ends.enabled!, lead_days: [...b.delegation_ends.lead_days!].sort((x, y) => x - y), roles: b.delegation_ends.roles ?? C().expiryRadar.delegation_ends.roles, delegations: b.delegation_ends.delegations ?? C().expiryRadar.delegation_ends.delegations, groups: b.delegation_ends.groups ?? C().expiryRadar.delegation_ends.groups } : C().expiryRadar.delegation_ends,
      version: C().expiryRadar.version + 1, updated_at: new Date().toISOString(), updated_by: { id: 'u-admin', display_name: 'Admin User' } }; save();
    return HttpResponse.json(C().expiryRadar, tag(C().expiryRadar.version));
  }),
  http.get(`${B}/settings/idle-task-alert`, () => { const g = guard(); if (g) return g; return HttpResponse.json(C().idle, tag(C().idle.version)); }),
  http.put(`${B}/settings/idle-task-alert`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = ver(request, C().idle.version); if (p) return p;
    const b = await body<{ enabled?: boolean; working_days?: number; reason?: string }>(request);
    const errs: { path: string; code: string }[] = [];
    if (!int(b.working_days, 1, 30)) errs.push({ path: '/working_days', code: 'out_of_range' });
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'required' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    C().idle = { enabled: b.enabled!, working_days: b.working_days!, version: C().idle.version + 1, updated_by: me() }; db().admin.idleDays = b.working_days!; save();
    return HttpResponse.json(C().idle, tag(C().idle.version));
  }),

  // ------------------------------------------------------------------ team / scope match of Procurement (0.9.1, Q97)
  // 0.12.9 (P4b): codes of the catalogue, groups, read-only for Procurement and Contractors (can_edit), step-up when eligibility changes
  http.get(`${B}/settings/team-scope-match`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...SM(), can_edit: isAdmin() }, tag(SM().version)); }),
  http.put(`${B}/settings/team-scope-match`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, SM().version); if (p) return p;
    const b = await body<TeamScopeMatchInput & { reason?: string } & Record<string, unknown>>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const errs = validateScopeMatch(b);
    if (errs.length) return fields(...errs);
    const { codes, catalogue, scopes } = errs.result;
    if (matchRules({ catalogue, scopes }) !== matchRules({ catalogue: SM().catalogue as Cat[], scopes: SM().scopes.map((s) => ({ ...s, allowed_groups: [...(s.allowed_groups ?? [])].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)) })) }) && !stepUpValid()) return stepUp();
    C().scopeMatch = { specializations: codes, groups: ['CW', 'TE'], catalogue, scopes, version: SM().version + 1, can_edit: true, updated_at: new Date().toISOString(), updated_by: me() } as TeamScopeMatch;
    save();
    return HttpResponse.json(C().scopeMatch, tag(C().scopeMatch.version));
  }),

  // ------------------------------------------------------------------ contractor rules and the two reports (0.12.9, P4b: Q142, Q145, Q147, D145b)
  // LS-5 (0.15.1092): the Company Type to party type conversion, a Settings-managed list
  http.get(`${B}/settings/party-type-map`, () => { const g = guard(); if (g) return g; return HttpResponse.json(PTM(), tag(PTM().version)); }),
  http.put(`${B}/settings/party-type-map`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, PTM().version); if (p) return p;
    const b = await body<{ reason?: string; map?: { source: string; party_type: string }[] }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!Array.isArray(b.map)) return fields({ path: '/map', code: 'invalid' });
    const seen = new Set<string>();
    for (const [i, m] of b.map.entries()) {
      const src = String(m?.source ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (!src) return fields({ path: `/map/${i + 1}/source`, code: 'invalid' });
      if (seen.has(src)) return fields({ path: `/map/${i + 1}`, code: 'duplicate' });
      seen.add(src);
      if (!PTM().party_types.includes(String(m?.party_type))) return fields({ path: `/map/${i + 1}/party_type`, code: 'unknown_type' });
    }
    for (const m of b.map) {
      const src = String(m.source).toLowerCase().replace(/[^a-z0-9]+/g, '');
      const row = PTM().map.find((x) => x.source === src);
      if (row) row.party_type = String(m.party_type); else PTM().map.push({ source: src, party_type: String(m.party_type) });
    }
    PTM().version += 1;
    save();
    return HttpResponse.json(PTM(), tag(PTM().version));
  }),
  http.get(`${B}/settings/contractor-rules`, () => { const g = guard(); if (g) return g; return HttpResponse.json(CR(), tag(CR().version)); }),
  http.put(`${B}/settings/contractor-rules`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, CR().version); if (p) return p;
    const b = await body<ContractorRulesInput & { reason?: string } & Record<string, unknown>>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const errs = validateContractorRules(b);
    if (errs.length) return fields(...errs);
    const same = (x: string[], y: string[]) => [...x].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).join('|') === [...y].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).join('|');
    if ((!same(b.cw_delivery_scopes, CR().cw_delivery_scopes) || !same(b.internal_team_types, CR().internal_team_types)) && !stepUpValid()) return stepUp();
    const { reason: _r, ...rest } = b;
    void _r;
    C().contractorRules = { ...(rest as ContractorRulesInput), version: CR().version + 1, updated_at: new Date().toISOString(), updated_by: me() };
    save();
    return HttpResponse.json(C().contractorRules, tag(C().contractorRules.version));
  }),
  http.get(`${B}/reports/team-scope-mismatch`, () => { const g = guard(); if (g) return g; return HttpResponse.json(MISMATCH); }),
  http.get(`${B}/settings/sla-tasks`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: SLA_TASKS, counts: slaCounts() }); }),
  http.put(`${B}/settings/sla-tasks/:task/no-sla`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { no_sla?: boolean; reason?: string };
    const row = SLA_TASKS.find((x) => x.task_code === params.task);
    if (!row) return problem(404, 'not_found', 'Not found');
    if (row.mode === 'set') return problem(422, 'validation_failed', 'Validation failed');
    if (!b.reason || b.reason.trim().length < 3) return problem(422, 'validation_failed', 'Validation failed');
    row.mode = b.no_sla ? 'none' : 'undecided'; row.none_reason = b.no_sla ? b.reason.trim() : null;
    return HttpResponse.json({ task_code: row.task_code, is_none: !!b.no_sla });
  }),
  http.get(`${B}/reports/gecol-hlc-counts`, () => { const g = guard(); if (g) return g; return HttpResponse.json(GECOL_HLC_COUNTS); }),
  http.get(`${B}/reports/contractor-performance`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ as_of: '2026-11-26T12:00:00.000Z', thresholds: settingsState.perf.thresholds, items: PERF_ROWS }); }),
  http.get(`${B}/settings/contractor-performance`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ thresholds: settingsState.perf.thresholds, version: settingsState.perf.version, can_edit: true, updated_at: null, updated_by: null }, tag(settingsState.perf.version)); }),
  http.put(`${B}/settings/contractor-performance`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, settingsState.perf.version); if (p) return p;
    const b = await body<{ reason?: string; thresholds: typeof PERF_DEFAULT }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    setPerf({ thresholds: b.thresholds, version: settingsState.perf.version + 1 });
    return HttpResponse.json({ thresholds: settingsState.perf.thresholds, version: settingsState.perf.version, can_edit: true, updated_at: new Date().toISOString(), updated_by: null }, tag(settingsState.perf.version));
  }),
  // ------------------------------------------------------------------ company score (K5, migration 0878)
  http.get(`${B}/reports/company-score`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ as_of: '2026-11-28T12:00:00.000Z', weights: settingsState.scoreCfg.weights, adjust_bound: settingsState.scoreCfg.adjust_bound, grace_days: settingsState.scoreCfg.grace_days, items: [scoreOf()] }); }),
  http.get(`${B}/companies/:id/score`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...scoreOf(), adjust_bound: settingsState.scoreCfg.adjust_bound }); }),
  http.get(`${B}/settings/company-score`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...settingsState.scoreCfg, can_edit: true }, tag(settingsState.scoreCfg.version)); }),
  http.put(`${B}/settings/company-score`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, settingsState.scoreCfg.version); if (p) return p;
    const b = await body<{ reason?: string; weights: Record<string, number>; adjust_bound: number; delay_ceiling: number; grace_days: number; cost_ceiling_pct: number }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (Object.values(b.weights).reduce((a, x) => a + x, 0) !== 100) return fields({ path: '/weights', code: 'sum_not_100' });
    setScoreCfg({ weights: b.weights, adjust_bound: b.adjust_bound, delay_ceiling: b.delay_ceiling, grace_days: b.grace_days, cost_ceiling_pct: b.cost_ceiling_pct, version: settingsState.scoreCfg.version + 1 });
    return HttpResponse.json({ ...settingsState.scoreCfg, can_edit: true }, tag(settingsState.scoreCfg.version));
  }),
  http.get(`${B}/settings/company-score/custom-factors`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ ...settingsState.customF, measures: MEASURES, can_edit: true }, tag(settingsState.customF.version)); }),
  http.put(`${B}/settings/company-score/custom-factors`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, settingsState.customF.version); if (p) return p;
    const b = await body<{ reason?: string; factors: CF[] }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (b.factors.filter((f) => f.enabled).reduce((a, f) => a + f.weight, 0) > 50) return fields({ path: '/factors', code: 'weights_over_50' });
    setCustomF({ factors: b.factors, version: settingsState.customF.version + 1 });
    return HttpResponse.json({ ...settingsState.customF, measures: MEASURES, can_edit: true }, tag(settingsState.customF.version));
  }),
  http.get(`${B}/companies/:id/score/history`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [...settingsState.frozen].sort((a, b) => (a.period < b.period ? 1 : -1)).map((f) => ({ party_id: '00000000-0000-4000-8000-0000000000c1', name: 'Delta Build', ...f, change: null, direction: 'none', previous_period: null })) }); }),
  http.get(`${B}/reports/company-score/history`, ({ request }) => {
    const g = guard(); if (g) return g;
    const period = new URL(request.url).searchParams.get('period') ?? '';
    return HttpResponse.json({ period, items: settingsState.frozen.filter((f) => f.period === period).map((f) => ({ party_id: '00000000-0000-4000-8000-0000000000c1', name: 'Delta Build', ...f })) });
  }),
  http.post(`${B}/reports/company-score/freeze`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ period: string; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!settingsState.frozen.some((f) => f.period === b.period)) { setFrozen([...settingsState.frozen, { period: b.period, total: scoreOf().total, rank: 1, rank_of: 1 }]); return HttpResponse.json({ period: b.period, written: 1, skipped: 0 }); }
    return HttpResponse.json({ period: b.period, written: 0, skipped: 1 });
  }),
  http.post(`${B}/companies/:id/score/adjustment`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ points: number; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (Math.abs(b.points) > settingsState.scoreCfg.adjust_bound) return fields({ path: '/points', code: 'out_of_range' });
    setScoreAdj(b.points === 0 ? null : { points: b.points, reason: (b.reason ?? '').trim() });
    return HttpResponse.json({ ok: true });
  }),

  http.get(`${B}/settings/finance-budgets`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ budgets: settingsState.fbud.budgets, version: settingsState.fbud.version, can_edit: true, updated_at: null, updated_by: null }, tag(settingsState.fbud.version)); }),
  http.put(`${B}/settings/finance-budgets`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, settingsState.fbud.version); if (p) return p;
    const b = await body<{ reason?: string; budgets: typeof settingsState.fbud.budgets }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const seen = new Set<string>();
    for (const [i, l] of b.budgets.lines.entries()) {
      if (seen.has(`${l.scope}:${l.ref}`)) return problem(422, 'validation_failed', 'One line per site or contractor.', { errors: [{ path: `/budgets/lines/${i + 1}/ref`, code: 'duplicate' }] });
      seen.add(`${l.scope}:${l.ref}`);
    }
    setFbud({ budgets: b.budgets, version: settingsState.fbud.version + 1 });
    return HttpResponse.json({ budgets: settingsState.fbud.budgets, version: settingsState.fbud.version, can_edit: true, updated_at: new Date().toISOString(), updated_by: null }, tag(settingsState.fbud.version));
  }),
  // ------------------------------------------------------------------ PMO finance (0.15.9613, migration 9613)
  http.get(`${B}/settings/pmo-finance`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pmfSettingsView(), tag(settingsState.pmfSettings.version)); }),
  http.put(`${B}/settings/pmo-finance`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const p = ver(request, settingsState.pmfSettings.version); if (p) return p;
    const b = await body<{ reason?: string; base_currency?: string; match_tolerance_pct?: number; require_invoice_match?: boolean }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!/^[A-Z]{3}$/.test(b.base_currency ?? '') || typeof b.match_tolerance_pct !== 'number' || b.match_tolerance_pct < 0 || b.match_tolerance_pct > 100 || typeof b.require_invoice_match !== 'boolean') return fields({ path: '/base_currency', code: 'invalid' });
    setPmfSettings({ base_currency: b.base_currency!, match_tolerance_pct: b.match_tolerance_pct, require_invoice_match: b.require_invoice_match, version: settingsState.pmfSettings.version + 1 });
    return HttpResponse.json(pmfSettingsView(), tag(settingsState.pmfSettings.version));
  }),
  http.get(`${B}/pmo-finance/funding`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ base_currency: settingsState.pmfSettings.base_currency, can_edit: isAdmin(), sources: settingsState.pmfSources }); }),
  http.post(`${B}/pmo-finance/funding`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; name?: string; funder_party_id?: string; site_id?: string; contract_ref?: string; currency?: string; committed_amount?: number; notes?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!b.name?.trim() || !/^[A-Z]{3}$/.test(b.currency ?? '') || typeof b.committed_amount !== 'number' || b.committed_amount < 0) return fields({ path: '/name', code: 'invalid' });
    const now = new Date().toISOString();
    const src: PmfSource = { id: crypto.randomUUID(), name: b.name.trim(), funder_party_id: b.funder_party_id ?? null, funder_name: null, site_id: b.site_id ?? null, site_code: null, site_name: null, contract_ref: b.contract_ref ?? null, currency: b.currency!, committed_amount: b.committed_amount, committed_base: b.currency === settingsState.pmfSettings.base_currency ? b.committed_amount : null, disbursed: 0, disbursed_base: b.currency === settingsState.pmfSettings.base_currency ? 0 : null, remaining: b.committed_amount, remaining_base: b.currency === settingsState.pmfSettings.base_currency ? b.committed_amount : null, rates_missing: b.currency !== settingsState.pmfSettings.base_currency, disbursements: 0, status: 'active', notes: b.notes ?? null, created_at: now, updated_at: now };
    setPmfSources([src, ...settingsState.pmfSources]);
    return HttpResponse.json(src);
  }),
  http.put(`${B}/pmo-finance/funding/:id`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; status?: string; notes?: string | null }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const src = settingsState.pmfSources.find((x) => x.id === params.id);
    if (!src) return problem(404, 'not_found', 'This funding source does not exist.');
    if (b.status !== 'active' && b.status !== 'closed') return fields({ path: '/status', code: 'invalid' });
    src.status = b.status; if (b.notes !== undefined) src.notes = b.notes; src.updated_at = new Date().toISOString();
    return HttpResponse.json(src);
  }),
  http.post(`${B}/pmo-finance/funding/:id/disbursements`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; amount?: number; currency?: string; received_date?: string; note?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const src = settingsState.pmfSources.find((x) => x.id === params.id);
    if (!src) return problem(404, 'not_found', 'This funding source does not exist.');
    if (src.status !== 'active') return fields({ path: '/source_id', code: 'closed' });
    if (typeof b.amount !== 'number' || b.amount <= 0 || !/^[A-Z]{3}$/.test(b.currency ?? '')) return fields({ path: '/amount', code: 'invalid' });
    src.disbursements += 1;
    if (b.currency === src.currency) {
      src.disbursed = (src.disbursed ?? 0) + b.amount;
      src.remaining = src.committed_amount - src.disbursed;
      if (src.currency === settingsState.pmfSettings.base_currency) { src.disbursed_base = src.disbursed; src.remaining_base = src.remaining; }
    } else { src.rates_missing = true; }
    src.updated_at = new Date().toISOString();
    return HttpResponse.json(src);
  }),
  http.get(`${B}/pmo-finance/fx-rates`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ rates: settingsState.pmfRates, can_edit: isAdmin() }); }),
  http.post(`${B}/pmo-finance/fx-rates`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; from_currency?: string; to_currency?: string; rate?: number; effective_date?: string; source?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!/^[A-Z]{3}$/.test(b.from_currency ?? '') || !/^[A-Z]{3}$/.test(b.to_currency ?? '') || b.from_currency === b.to_currency || typeof b.rate !== 'number' || b.rate <= 0) return fields({ path: '/rate', code: 'invalid' });
    const now = new Date().toISOString();
    const row = { id: crypto.randomUUID(), from_currency: b.from_currency!, to_currency: b.to_currency!, rate: b.rate, effective_date: b.effective_date ?? '', source: b.source ?? null, created_at: now };
    const i = settingsState.pmfRates.findIndex((x) => x.from_currency === row.from_currency && x.to_currency === row.to_currency && x.effective_date === row.effective_date);
    if (i >= 0) settingsState.pmfRates[i] = { ...row, id: settingsState.pmfRates[i]!.id }; else setPmfRates([row, ...settingsState.pmfRates]);
    return HttpResponse.json(settingsState.pmfRates.find((x) => x.from_currency === row.from_currency && x.to_currency === row.to_currency && x.effective_date === row.effective_date)!);
  }),
  http.get(`${B}/pmo-finance/cost-classes`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ classes: settingsState.pmfClasses, can_edit: isAdmin() }); }),
  http.post(`${B}/pmo-finance/cost-classes`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; scope?: string; ref?: string; cost_class?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if ((b.scope !== 'site' && b.scope !== 'party') || !b.ref || (b.cost_class !== 'capex' && b.cost_class !== 'opex')) return fields({ path: '/cost_class', code: 'invalid' });
    const row = { scope: b.scope as 'site' | 'party', ref: b.ref, cost_class: b.cost_class as 'capex' | 'opex', updated_at: new Date().toISOString(), updated_by: null };
    const i = settingsState.pmfClasses.findIndex((x) => x.scope === row.scope && x.ref === row.ref);
    if (i >= 0) settingsState.pmfClasses[i] = row; else setPmfClasses([...settingsState.pmfClasses, row]);
    return HttpResponse.json(row);
  }),
  http.get(`${B}/pmo-finance/ledger`, ({ request }) => {
    const g = guard(); if (g) return g;
    const status = new URL(request.url).searchParams.get('status');
    const entries = status ? settingsState.pmfEntries.filter((e) => e.status === status) : settingsState.pmfEntries;
    return HttpResponse.json({ available: true, base_currency: settingsState.pmfSettings.base_currency, match_tolerance_pct: settingsState.pmfSettings.match_tolerance_pct, require_invoice_match: settingsState.pmfSettings.require_invoice_match, can_edit: isAdmin(), count: entries.length, entries });
  }),
  http.post(`${B}/pmo-finance/ledger/entries`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; source?: string; entry_ref?: string; entry_date?: string; amount?: number; currency?: string; description?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if ((b.source !== 'invoice' && b.source !== 'advance' && b.source !== 'manual') || !b.entry_ref?.trim() || typeof b.amount !== 'number' || b.amount === 0 || !/^[A-Z]{3}$/.test(b.currency ?? '')) return fields({ path: '/amount', code: 'invalid' });
    if (settingsState.pmfEntries.some((e) => e.source === b.source && e.entry_ref === b.entry_ref)) return fields({ path: '/entry_ref', code: 'duplicate' });
    const e: PmfEntry = { id: crypto.randomUUID(), source: b.source, entry_ref: b.entry_ref.trim(), entry_date: b.entry_date ?? '', amount: b.amount, currency: b.currency!, description: b.description ?? null, matched_total: 0, matched_count: 0, status: 'unmatched', matches: [], created_at: new Date().toISOString() };
    setPmfEntries([e, ...settingsState.pmfEntries]);
    return HttpResponse.json(e);
  }),
  http.post(`${B}/pmo-finance/ledger/entries/:entryId/matches`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; invoice_entity_id?: string; amount?: number; note?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const e = settingsState.pmfEntries.find((x) => x.id === params.entryId);
    if (!e) return problem(404, 'not_found', 'This ledger entry does not exist.');
    if (typeof b.amount !== 'number' || b.amount === 0 || (b.amount > 0) !== (e.amount > 0)) return fields({ path: '/amount', code: 'invalid' });
    if (Math.abs(e.matched_total + b.amount) > Math.abs(e.amount)) return fields({ path: '/amount', code: 'exceeds_entry' });
    if (e.matches.some((m) => m.invoice_entity_id === b.invoice_entity_id)) return fields({ path: '/invoice_entity_id', code: 'duplicate' });
    e.matches = [...e.matches, { id: crypto.randomUUID(), invoice_entity_id: b.invoice_entity_id ?? '', matched_amount: b.amount, currency: e.currency, note: b.note ?? null, created_at: new Date().toISOString() }];
    e.matched_total += b.amount; e.matched_count = e.matches.length; e.status = pmfEntryStatus(e);
    return HttpResponse.json(e);
  }),
  http.post(`${B}/pmo-finance/ledger/matches/:matchId/unmatch`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const e = settingsState.pmfEntries.find((x) => x.matches.some((m) => m.id === params.matchId));
    if (!e) return problem(404, 'not_found', 'This match does not exist.');
    const m = e.matches.find((x) => x.id === params.matchId)!;
    e.matches = e.matches.filter((x) => x.id !== params.matchId);
    e.matched_total -= m.matched_amount; e.matched_count = e.matches.length; e.status = pmfEntryStatus(e);
    return HttpResponse.json({ id: m.id, entry_id: e.id, removed: true });
  }),
  http.get(`${B}/pmo-finance/ledger/reconciliation`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pmfRecon()); }),
  http.get(`${B}/settings/start-checklist`, () => {
    const g = needAdmin(); if (g) return g;
    const items = [['calendar', true, 1, 'sla/calendar'], ['holidays', true, 9, 'sla/calendar'], ['sla_rules', false, 0, 'sla/rules'], ['weights', false, 0, 'sla/weights'], ['mail_kinds', false, 0, 'alerts/mail'], ['alert_rules', false, 0, 'alerts/rules'], ['register_links', false, 0, 'registers/columns'], ['budgets', false, 0, 'screens/finance-hub'], ['staff', false, 1, 'security/staff']] as const;
    return HttpResponse.json({ items: items.map(([key, done, count, l]) => ({ key, done, count, link: `/admin/settings/${l}` })), done: 2, total: items.length });
  }),
  http.get(`${B}/reports/contractors-completeness`, () => { const g = guard(); if (g) return g; return HttpResponse.json(COMPLETENESS); }),

  // ------------------------------------------------------------------ link triggers (0.15.488, migration 0629): proposals only
  http.get(`${B}/settings/link-triggers`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({
      links: [{ register_key: 'invoices', field_code: 'procurement_record_id', target_register: 'procurement', source_fields: [{ code: 'due_date', field_type: 'date' }, { code: 'stage', field_type: 'list' }], target_fields: [{ code: 'delivery_date', field_type: 'date' }, { code: 'stage', field_type: 'list' }] }],
      triggers: LINK_TRIGGERS.map((x) => ({ ...x, target_register: 'procurement', open_proposals: LINK_PROPOSALS.filter((p) => p.status === 'open').length })),
    });
  }),
  http.post(`${B}/settings/link-triggers`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    if (typeof b.reason !== 'string' || b.reason.trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (LINK_TRIGGERS.some((x) => x.register_key === b.register_key && x.field_code === b.field_code && x.target_field === b.target_field)) return fields({ path: '/target_field', code: 'duplicate' });
    const id = `00000000-0000-4000-8000-00000000c${String(LINK_TRIGGERS.length + 1).padStart(3, '0')}`;
    LINK_TRIGGERS.push({ id, register_key: String(b.register_key), field_code: String(b.field_code), source_field: String(b.source_field), target_field: String(b.target_field), enabled: b.enabled === true, rev: 1 });
    return HttpResponse.json({ id });
  }),
  http.put(`${B}/settings/link-triggers/:id`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const x = LINK_TRIGGERS.find((t) => t.id === String(params.id));
    if (!x) return problem(404, 'not_found', 'Not found');
    if (typeof b.reason !== 'string' || b.reason.trim().length < 3) return fields({ path: '/reason', code: 'required' });
    if (b.target_field !== x.target_field) return fields({ path: '/target_field', code: 'immutable' });
    x.source_field = String(b.source_field); x.enabled = b.enabled === undefined ? x.enabled : b.enabled === true; x.rev += 1;
    return HttpResponse.json({ id: x.id });
  }),
  http.post(`${B}/settings/link-triggers/:id/preview`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    if (!LINK_TRIGGERS.some((t) => t.id === String(params.id))) return problem(404, 'not_found', 'Not found');
    return HttpResponse.json({ dry_run: true, total: 1, items: [{ source_code: 'INV-001', target_register: 'procurement', target_code: 'PO-001', before: '2031-01-01', after: '2031-02-01' }] });
  }),
  http.get(`${B}/me/link-proposals`, ({ request }) => {
    const g = guard(); if (g) return g;
    const st = new URL(request.url).searchParams.get('status') ?? 'open';
    return HttpResponse.json({ items: LINK_PROPOSALS.filter((p) => st === 'all' || p.status === st) });
  }),
  http.post(`${B}/link-proposals/:id/apply`, ({ params }) => {
    const g = guard(); if (g) return g;
    const p = LINK_PROPOSALS.find((x) => x.id === String(params.id));
    if (!p) return problem(404, 'not_found', 'Not found');
    if (p.status !== 'open') return problem(409, 'invalid_transition', 'The proposal is closed already.');
    p.status = 'applied';
    return HttpResponse.json({ id: p.id, status: 'applied', new_record: '00000000-0000-4000-8000-00000000d001' });
  }),
  http.post(`${B}/link-proposals/:id/dismiss`, ({ params }) => {
    const g = guard(); if (g) return g;
    const p = LINK_PROPOSALS.find((x) => x.id === String(params.id));
    if (!p) return problem(404, 'not_found', 'Not found');
    if (p.status !== 'open') return problem(409, 'invalid_transition', 'The proposal is closed already.');
    p.status = 'dismissed';
    return HttpResponse.json({ id: p.id, status: 'dismissed' });
  }),
  // ------------------------------------------------------------------ alert rules (0.15.242, migration 0342): notifications only
  http.get(`${B}/settings/alert-rules/link-orphans`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ links: [
      { register_key: 'invoices', field_code: 'procurement_record_id', target_register: 'procurement', rows_with_value: 12, orphan_rows: 2, examples: ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2'] },
      { register_key: 'financial_advances', field_code: 'advance_id', target_register: 'financial_advances', rows_with_value: 5, orphan_rows: 0, examples: [] },
    ] });
  }),
  http.get(`${B}/settings/alert-rules/:id/dry-run`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ rule_id: String(params.id), would_fire: 2, notifications: 5, targets: [{ period_key: 'week:2026-11-22', target: 'issues.risk_entity_id' }, { period_key: 'week:2026-11-22', target: 'invoices.advance_id' }] });
  }),
  http.get(`${B}/settings/alert-rules/:id/log`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ runs: [{ run_at: '2026-11-28T03:00:00Z', fired: 2 }], fires: [{ fired_at: '2026-11-28T03:00:00Z', period_key: 'week:2026-11-22', target: 'issues.risk_entity_id' }] });
  }),
  http.get(`${B}/settings/alert-rules/runs`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ runs: [
      { id: 2, rule_id: ALERT_RULES[0]?.id ?? '00000000-0000-4000-8000-000000000001', rule_code: ALERT_RULES[0]?.code ?? 'rule', kind: ALERT_RULES[0]?.kind ?? 'weekly_status_missing', run_at: '2026-11-28T03:00:00Z', fired: 3 },
      { id: 1, rule_id: ALERT_RULES[0]?.id ?? '00000000-0000-4000-8000-000000000001', rule_code: ALERT_RULES[0]?.code ?? 'rule', kind: ALERT_RULES[0]?.kind ?? 'weekly_status_missing', run_at: '2026-11-27T03:00:00Z', fired: 0 },
    ] });
  }),
  http.get(`${B}/settings/alert-rules`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({
      rules: ALERT_RULES,
      source_states: [
        { kind: 'report_threshold', state: 'ready' },
        { kind: 'pmo_evm_variance', state: 'awaiting_source' },
        { kind: 'pmo_risk_threshold', state: 'awaiting_source' },
        { kind: 'pmo_gate_due', state: 'awaiting_source' },
        { kind: 'pmo_benefits_review_due', state: 'awaiting_source' },
        { kind: 'pmo_budget_overrun', state: 'awaiting_source' },
        { kind: 'pmo_capacity_crisis', state: 'awaiting_source' },
      ],
      catalogue: {
        kinds: [{ kind: 'weekly_status_missing', params: [] }, { kind: 'record_idle', params: ['register_key', 'state', 'days'] }, { kind: 'kpi_threshold', params: ['kpi', 'op', 'value'] }, { kind: 'advance_unsettled', params: ['days'] }, { kind: 'invoice_due_soon', params: ['days'] }, { kind: 'link_orphans', params: ['register_key', 'field_code', 'min_rows'] }, { kind: 'sla_breach', params: ['party_type', 'min_late_days', 'min_snags'] }, { kind: 'link_empty', params: ['register_key', 'field_code', 'min_rows'] }, { kind: 'dlp_ending', params: ['days_before'] }, { kind: 'result_failed', params: ['register_key', 'field_code', 'fail_values', 'snag_field', 'auto_snag'] }, { kind: 'date_approaching', params: ['register_key', 'date_field', 'days_before', 'overdue_days'] }, { kind: 'stock_below_reorder', params: ['draft_pr'] }, { kind: 'region_progress_drop', params: ['points', 'days'] }, { kind: 'stuck_site', params: ['days'] }, { kind: 'task_overdue', params: ['days_late', 'repeat_days', 'holders'] }, { kind: 'contractor_rejection_spike', params: ['days', 'min_rejections', 'factor'] }, { kind: 'link_conflict', params: ['register_key', 'field_code', 'min_rows'] }, { kind: 'company_doc_expiry', params: ['type_code', 'days', 'repeat_weekly'] }],
        kpis: [{ code: 'sla_breach', label_en: 'SLA breaches (open tasks past the maximum)', label_ar: 'تجاوزات SLA', unit: 'pct', direction: 'lower' }, { code: 'stale_tasks', label_en: 'Stale tasks (idle for N working days)', label_ar: 'مهام راكدة', unit: 'pct', direction: 'lower' }],
        audiences: ['system_admin', 'module'],
        templates: [
          { id: 'weekly-status', kind: 'weekly_status_missing', params: {}, audience: { type: 'system_admin' }, link: '/status-updates', title_en: 'Weekly status missing: {{region}}', title_ar: 'التحديث الأسبوعي غير مسلّم: {{region}}', body_en: 'No weekly status update for {{region}} for the week of {{week}}.', body_ar: 'لا يوجد تحديث أسبوعي للمنطقة {{region}} لأسبوع {{week}}.' },
          { id: 'issue-stuck', kind: 'record_idle', params: { register_key: 'issues', state: 'entry', days: 7 }, audience: { type: 'system_admin' }, link: null, title_en: 'Issue idle for {{days}} days: {{record}}', title_ar: 'مشكلة بلا حركة منذ {{days}} أيام: {{record}}', body_en: '{{record}} has been {{state}} for at least {{days}} days.', body_ar: '{{record}} في حالة {{state}} منذ {{days}} أيام على الأقل.' },
        ],
        registers: [{ register_key: 'issues', name_en: 'Issue Log', name_ar: 'سجل البلاغات', module_key: 'sites' }, { register_key: 'change_control', name_en: 'Change Control Log', name_ar: 'سجل التحكم بالتغيير', module_key: 'sites' }],
        date_fields: [{ register_key: 'issues', code: 'target_date', label_en: 'Target Date', label_ar: 'التاريخ المستهدف' }, { register_key: 'change_control', code: 'review_date', label_en: 'Review Date', label_ar: 'تاريخ المراجعة' }],
        modules: [{ key: 'sites', name_en: 'Sites' }, { key: 'procurement', name_en: 'Procurement' }],
      },
    });
  }),
  http.post(`${B}/settings/alert-rules`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(b.reason as string | undefined); if (r) return r;
    if (typeof b.kind !== 'string' || !['weekly_status_missing', 'record_idle', 'task_overdue', 'kpi_threshold', 'advance_unsettled', 'invoice_due_soon', 'link_orphans', 'sla_breach', 'link_empty', 'dlp_ending', 'result_failed', 'date_approaching', 'stock_below_reorder', 'region_progress_drop', 'stuck_site', 'contractor_rejection_spike', 'link_conflict', 'company_doc_expiry'].includes(b.kind)) return fields({ path: '/kind', code: 'invalid' });
    if (ALERT_RULES.some((x) => x.code === b.code)) return fields({ path: '/code', code: 'conflict' });
    const row = {
      id: `00000000-0000-4000-8000-${String(ALERT_RULES.length + 1).padStart(12, '0')}`,
      code: String(b.code), kind: b.kind as 'weekly_status_missing' | 'record_idle' | 'task_overdue' | 'kpi_threshold' | 'advance_unsettled' | 'invoice_due_soon' | 'link_orphans' | 'sla_breach' | 'link_empty' | 'dlp_ending' | 'result_failed' | 'date_approaching' | 'stock_below_reorder' | 'region_progress_drop' | 'stuck_site' | 'contractor_rejection_spike' | 'link_conflict' | 'company_doc_expiry',
      params: (b.params ?? {}) as Record<string, unknown>, audience: (b.audience ?? { type: 'system_admin' }) as Record<string, unknown>,
      title_en: String(b.title_en ?? ''), title_ar: String(b.title_ar ?? ''), body_en: String(b.body_en ?? ''), body_ar: String(b.body_ar ?? ''),
      link: (b.link ?? null) as string | null, enabled: b.enabled !== false, locked: b.locked === true, version: 1,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    };
    ALERT_RULES.push(row);
    return HttpResponse.json({ id: row.id, version: 1 }, { status: 201 });
  }),
  http.put(`${B}/settings/alert-rules/:id`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const row = ALERT_RULES.find((x) => x.id === params.id);
    if (!row) return problem(404, 'not_found', 'The alert rule.');
    const p = ver(request, row.version); if (p) return p;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(b.reason as string | undefined); if (r) return r;
    if (row.locked && b.locked !== false) return fields({ path: '/locked', code: 'rule_locked' });
    Object.assign(row, {
      kind: b.kind ?? row.kind, params: b.params ?? row.params, audience: b.audience ?? row.audience,
      title_en: b.title_en ?? row.title_en, title_ar: b.title_ar ?? row.title_ar, body_en: b.body_en ?? row.body_en, body_ar: b.body_ar ?? row.body_ar,
      link: b.link === undefined ? row.link : b.link, enabled: b.enabled ?? row.enabled, locked: b.locked ?? row.locked, version: row.version + 1, updated_at: new Date().toISOString(),
    });
    return HttpResponse.json({ id: row.id, version: row.version });
  }),
  // ------------------------------------------------------------------ automation rules (I-1 stage 1, contract 0.15.4297, migration 4297): trigger + conditions + actions
  http.get(`${B}/settings/automation-flows/:id/preview`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const row = AUTOMATION_FLOWS.find((x) => x.id === String(params.id));
    if (!row) return problem(404, 'not_found', 'The automation rule.');
    return HttpResponse.json({ rule_id: row.id, dry_run: true, enabled: row.enabled, is_starter: row.is_starter, armed_at: row.armed_at, total: 1, targets: [{ period_key: 'state:approved:0', target: '00000000-0000-4000-8000-000000000005', label: 'ISS-1' }], actions: row.actions.map((a) => String(a.type)) });
  }),
  http.get(`${B}/settings/automation-flows/:id/log`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const row = AUTOMATION_FLOWS.find((x) => x.id === String(params.id));
    if (!row) return problem(404, 'not_found', 'The automation rule.');
    return HttpResponse.json({ rule_id: row.id, fires: [{ rule_id: row.id, period_key: 'state:approved:0', target: '00000000-0000-4000-8000-000000000005', fired_at: '2026-12-07T03:00:00Z' }] });
  }),
  http.get(`${B}/settings/automation-flows`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({
      rules: AUTOMATION_FLOWS,
      alert_rules: ALERT_RULES.filter((r) => ['weekly_status_missing', 'record_idle'].includes(r.kind)),
      link_triggers: { links: [], triggers: [{ id: '00000000-0000-4000-8000-000000000006', register_key: 'issues', field_code: 'risk_entity_id', source_field: 'risk_entity_id', target_field: 'risk_entity_id', enabled: true, open_proposals: 0 }] },
      catalogue: AUTOMATION_CATALOGUE,
      orchestration: settingsState.ORCHESTRATION,
      governance: settingsState.GOVERNANCE,
    });
  }),
  http.post(`${B}/settings/automation-flows`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(b.reason as string | undefined); if (r) return r;
    const t = (b.trigger ?? {}) as Record<string, unknown>;
    if (typeof t.kind !== 'string' || !['state_changed', 'date_reached', 'record_idle', 'version_created', 'weekly_status_missing', 'pmo_event', 'engine_event', 'record_event', 'scheduled', 'settings_changed'].includes(t.kind)) return fields({ path: '/trigger', code: 'invalid' });
    if (AUTOMATION_FLOWS.some((x) => x.code === b.code)) return fields({ path: '/code', code: 'conflict' });
    const row: AutomationFlowRow = {
      id: `00000000-0000-4000-8000-${String(AUTOMATION_FLOWS.length + 2).padStart(12, '0')}`,
      code: String(b.code), name_en: String(b.name_en ?? ''), name_ar: String(b.name_ar ?? ''),
      trigger: t, conditions: (b.conditions ?? null) as Record<string, unknown> | null,
      actions: (b.actions ?? []) as Record<string, unknown>[], enabled: b.enabled === true, is_starter: false, armed_at: b.enabled === true ? new Date().toISOString() : null, version: 1,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    };
    AUTOMATION_FLOWS.push(row);
    return HttpResponse.json({ id: row.id, version: 1 }, { status: 201 });
  }),
  http.put(`${B}/settings/automation-flows/orchestration-settings`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(b.reason as string | undefined); if (r) return r;
    const cfg = { ...b }; delete cfg.reason;
    setORCHESTRATION({ ...settingsState.ORCHESTRATION, ...(cfg as typeof settingsState.ORCHESTRATION), version: settingsState.ORCHESTRATION.version + 1 });
    return HttpResponse.json(settingsState.ORCHESTRATION);
  }),
  http.put(`${B}/settings/automation-flows/governance-settings`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(b.reason as string | undefined); if (r) return r;
    const cfg = { ...b }; delete cfg.reason;
    setGOVERNANCE({ ...settingsState.GOVERNANCE, ...(cfg as typeof settingsState.GOVERNANCE), version: settingsState.GOVERNANCE.version + 1 });
    return HttpResponse.json(settingsState.GOVERNANCE);
  }),
  http.get(`${B}/settings/automation-flows/governance-preview`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ dry_run: true, enabled: settingsState.GOVERNANCE.enabled, approval: 0, duplicate: 0, data_quality: 0, quarantine: 0, permission: 0, doors: settingsState.GOVERNANCE.doors });
  }),
  http.put(`${B}/settings/automation-flows/:id`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'Send the ETag you last read in If-Match.');
    const row = AUTOMATION_FLOWS.find((x) => x.id === params.id);
    if (!row) return problem(404, 'not_found', 'The automation rule.');
    const p = ver(request, row.version); if (p) return p;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(b.reason as string | undefined); if (r) return r;
    Object.assign(row, {
      name_en: b.name_en ?? row.name_en, name_ar: b.name_ar ?? row.name_ar,
      trigger: b.trigger ?? row.trigger, conditions: b.conditions === undefined ? row.conditions : b.conditions,
      actions: b.actions ?? row.actions, enabled: b.enabled ?? row.enabled, armed_at: (b.enabled ?? row.enabled) ? (row.armed_at ?? new Date().toISOString()) : null, version: row.version + 1, updated_at: new Date().toISOString(),
    });
    return HttpResponse.json({ id: row.id, version: row.version });
  }),

  // 99982: the Automations tab of a record (any signed-in reader of the record, not admin-only)
  http.get(`${B}/register-records/:id/automations`, ({ params }) => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({
      record_id: String(params.id), register_key: 'issues',
      fired: [{ code: 'starter-returned', name_en: 'Tell the people who enter when a record is returned', name_ar: 'إبلاغ من يدخل البيانات عند إعادة سجل', trigger: { kind: 'state_changed', to: ['returned'] }, period_key: 'state:returned:1', target: String(params.id), fired_at: '2026-12-23T03:00:00Z' }],
      watching: AUTOMATION_FLOWS.filter((r) => r.enabled).map((r) => ({ code: r.code, name_en: r.name_en, name_ar: r.name_ar, trigger: r.trigger, enabled: r.enabled, is_starter: r.is_starter, armed_at: r.armed_at })),
    });
  }),

  // ------------------------------------------------------------------ notification policy
  // sealed dormant SMTP/VAPID store (migration 12225): OFF by default, secret write-only, never activates
  http.get(`${B}/admin/mail/transport`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ channel: 'smtp', enabled: false, config: {}, has_secret: false, version: 1, updated_at: null, effective_enabled: false, activation_gate: 'server_environment' }); }),
  http.put(`${B}/admin/mail/transport`, async ({ request }) => { const g = needAdmin(); if (g) return g; const b = await request.json() as Record<string, unknown>; return HttpResponse.json({ channel: 'smtp', enabled: b.enabled === true, config: b.config ?? {}, has_secret: typeof b.secret === 'string', version: 2, updated_at: null, effective_enabled: false, activation_gate: 'server_environment' }); }),
  http.get(`${B}/admin/web-push/transport`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ channel: 'vapid', enabled: false, config: {}, has_secret: false, version: 1, updated_at: null, effective_enabled: false, activation_gate: 'server_environment' }); }),
  http.put(`${B}/admin/web-push/transport`, async ({ request }) => { const g = needAdmin(); if (g) return g; const b = await request.json() as Record<string, unknown>; return HttpResponse.json({ channel: 'vapid', enabled: b.enabled === true, config: b.config ?? {}, has_secret: typeof b.secret === 'string', version: 2, updated_at: null, effective_enabled: false, activation_gate: 'server_environment' }); }),
  http.post(`${B}/admin/web-push/generate`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ enabled: true, public_key: 'B'.repeat(87), subject: 'mailto:admin@example.com', sender_name: null, version: 2 }); }),
  http.post(`${B}/admin/web-push/test`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ sent: 1, failed: 0, browsers: 1 }); }),
  http.get(`${B}/admin/web-push/subscriptions`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [], total: 0 }); }),
  http.delete(`${B}/admin/web-push/subscriptions/:id`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ removed: 1 }); }),
  http.get(`${B}/settings/notification-policy/catalogue`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: CATALOGUE }); }),
  http.get(`${B}/settings/notification-policy`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(C().policy, tag(C().policy.version)); }),
  http.put(`${B}/settings/notification-policy`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const cur = C().policy, p = ver(request, cur.version); if (p) return p;
    const b = await body<NotificationPolicyInput & Record<string, unknown>>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const errs = validatePolicy(b); if (errs.length) return fields(...errs);
    // Security and system rows and the rate cap are System-Admin-only (no delegate) and need step-up.
    const sensitive = JSON.stringify(b.matrix.filter((m) => ['security', 'system'].includes(CATALOGUE.find((c) => c.code === m.type_code)!.category))) !== JSON.stringify(cur.matrix.filter((m) => ['security', 'system'].includes(CATALOGUE.find((c) => c.code === m.type_code)!.category)).map(({ mandatory: _m, ...x }) => (void _m, x)))
      || b.thresholds.rate_cap_per_hour !== cur.thresholds.rate_cap_per_hour;
    if (sensitive) {
      if (C().actingDelegate) return problem(403, 'delegate_forbidden', 'Only a System Admin acting without delegation may change this');
      if (!stepUpValid()) return stepUp();
    }
    C().policy = { ...cur, ...b, matrix: b.matrix, columns: b.columns ?? cur.columns, work_days: b.work_days_follow_calendar ? [0, 1, 2, 3, 4] : b.work_days ?? cur.work_days, version: cur.version + 1, updated_by: me() } as never; delete (C().policy as never as Record<string, unknown>).reason; save();
    return HttpResponse.json(C().policy, tag(C().policy.version));
  }),

  // Migration 0543: partial credit for in-progress tasks, off by default (M9: the GET handler was missing).
  http.get(`${B}/settings/partial-credit`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(settingsState.PC, tag(settingsState.PC.version)); }),
  http.put(`${B}/settings/partial-credit`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = ver(request, settingsState.PC.version); if (p) return p;
    const b = await body<{ enabled?: unknown; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (typeof b.enabled !== 'boolean') return fields({ path: '/enabled', code: 'required' });
    setPC({ enabled: b.enabled, version: settingsState.PC.version + 1, updated_at: new Date().toISOString(), updated_by: me() });
    save();
    return HttpResponse.json(settingsState.PC, tag(settingsState.PC.version));
  }),

  // ENG-24 (0.15.3030): the unified notifications switch, off by default (in memory, reset with the module).
    http.get(`${B}/settings/notification-intelligence`, () => { const g = guard(); if (g) return g; const j = { ...notificationIntelligence, can_edit: isAdmin(), items: [], fatigue: null }; return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/notification-intelligence`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ enabled?: boolean; fatigue_cap_per_day?: number; collapse_window_minutes?: number; urgent_score_floor?: number; kind_weights?: Record<string, number>; reason?: string }>(request);
    if (typeof b.enabled !== 'boolean' || !Number.isInteger(b.fatigue_cap_per_day) || (b.reason ?? '').trim().length < 3) return fields({ path: '/enabled', code: 'invalid' });
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, notificationIntelligence.version); if (p) return p;
    if (!stepUpValid()) return stepUp();
    Object.assign(notificationIntelligence, { enabled: b.enabled, fatigue_cap_per_day: b.fatigue_cap_per_day, collapse_window_minutes: b.collapse_window_minutes, urgent_score_floor: b.urgent_score_floor, kind_weights: b.kind_weights ?? {}, version: notificationIntelligence.version + 1, updated_at: new Date().toISOString() });
    save();
    const j = { ...notificationIntelligence, can_edit: isAdmin(), items: [], fatigue: null };
    return HttpResponse.json(j, tag(j.version));
  }),
http.get(`${B}/settings/notifications-module`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(C().notificationsModule, tag(C().notificationsModule.version)); }),
  http.put(`${B}/settings/notifications-module`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const cur = C().notificationsModule, p = ver(request, cur.version); if (p) return p;
    const b = await body<Record<string, unknown>>(request);
    for (const k of Object.keys(b)) if (!['reason', 'enabled'].includes(k)) return fields({ path: `/${k}`, code: 'unknown_key' });
    if (typeof b.enabled !== 'boolean') return fields({ path: '/enabled', code: 'invalid' });
    const r = reasonErr(typeof b.reason === 'string' ? b.reason : undefined); if (r) return r;
    if (C().actingDelegate) return problem(403, 'delegate_forbidden', 'Only a System Admin acting without delegation may change this');
    if (!stepUpValid()) return stepUp();
    C().notificationsModule = { enabled: b.enabled, version: cur.version + 1, updated_at: new Date().toISOString(), updated_by: me().id }; save();
    return HttpResponse.json(C().notificationsModule, tag(C().notificationsModule.version));
  }),

  // ------------------------------------------------------------------ log retention
  http.get(`${B}/settings/log-retention`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(C().retention, tag(C().retention.version)); }),
  http.put(`${B}/settings/log-retention`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const cur = C().retention, p = ver(request, cur.version); if (p) return p;
    const b = await body<Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    for (const k of Object.keys(b)) if (!['reason', 'system_log_days', 'security_log_days', 'audit_log_days'].includes(k)) errs.push({ path: `/${k}`, code: 'unknown_key' });
    if (!int(b.system_log_days, 90, 3650)) errs.push({ path: '/system_log_days', code: 'below_minimum' });
    if (!int(b.security_log_days, 365, 3650)) errs.push({ path: '/security_log_days', code: 'below_minimum' });
    if (!int(b.audit_log_days, 365, 3650)) errs.push({ path: '/audit_log_days', code: 'below_minimum' });
    if (String(b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    const reduced = (b.system_log_days as number) < cur.system_log_days || (b.security_log_days as number) < cur.security_log_days || (b.audit_log_days as number) < (cur.audit_log_days ?? 365);
    if (reduced && !stepUpValid()) return stepUp();
    C().retention = { ...cur, system_log_days: b.system_log_days as number, security_log_days: b.security_log_days as number, audit_log_days: b.audit_log_days as number, version: cur.version + 1, updated_by: me() };
    if (reduced) db().notifications.unshift({ id: crypto.randomUUID(), kind: 'system', title: 'Mandatory alert: log retention was reduced', created_at: new Date().toISOString(), read_at: null, link: '/admin/settings/retention' } as never);
    save();
    return HttpResponse.json(C().retention, tag(C().retention.version));
  }),

  // ------------------------------------------------------------------ legal hold (1844, off by default)
  http.get(`${B}/settings/log-legal-hold`, () => { const g = needAdmin(); if (g) return g; const lh = (C().legalHold ??= { enabled: false, scope: ['audit_log'], matter: '', hold_until: null, notify_on_release: true, active: false, version: 1, updated_at: null, updated_by: null }); return HttpResponse.json(lh, tag(lh.version)); }),
  http.put(`${B}/settings/log-legal-hold`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const cur = (C().legalHold ??= { enabled: false, scope: ['audit_log'], matter: '', hold_until: null, notify_on_release: true, active: false, version: 1, updated_at: null, updated_by: null });
    const p = ver(request, cur.version); if (p) return p;
    const b = await body<Record<string, unknown>>(request);
    const errs: { path: string; code: string }[] = [];
    for (const k of Object.keys(b)) if (!['reason', 'enabled', 'scope', 'matter', 'hold_until', 'notify_on_release'].includes(k)) errs.push({ path: `/${k}`, code: 'unknown_key' });
    if (typeof b.enabled !== 'boolean') errs.push({ path: '/enabled', code: 'invalid' });
    if (b.enabled && String(b.matter ?? '').trim().length < 3) errs.push({ path: '/matter', code: 'required' });
    if (b.enabled && (!Array.isArray(b.scope) || b.scope.length === 0)) errs.push({ path: '/scope', code: 'invalid' });
    if (String(b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    const weakened = cur.enabled && (!b.enabled || (Array.isArray(b.scope) && cur.scope.some((x) => !(b.scope as string[]).includes(x))));
    if (weakened && !stepUpValid()) return stepUp();
    C().legalHold = { enabled: b.enabled as boolean, scope: (b.scope as never) ?? cur.scope, matter: String(b.matter ?? cur.matter), hold_until: (b.hold_until as string | null) ?? null, notify_on_release: (b.notify_on_release as boolean) ?? true, active: !!(b.enabled && ((b.scope as string[]) ?? cur.scope).length > 0 && (!(b.hold_until as string | null) || new Date(b.hold_until as string) > new Date())), version: cur.version + 1, updated_at: new Date().toISOString(), updated_by: me() };
    save();
    return HttpResponse.json(C().legalHold, tag(C().legalHold.version));
  }),

  // ------------------------------------------------------------------ staff field visibility (item 8)
  http.get(`${B}/staff-registry/visibility`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(C().visibility, tag(C().visibility.version)); }),
  http.put(`${B}/staff-registry/visibility`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ fields?: Record<string, unknown>; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!b.fields || !Object.keys(b.fields).length) return fields({ path: '/fields', code: 'required' });
    Object.assign(C().visibility.fields, b.fields); C().visibility.version += 1; save();
    return HttpResponse.json(C().visibility, tag(C().visibility.version));
  }),
  // -------------------------------------------------------------- staff registry list + create (9102)
  http.get(`${B}/staff-registry`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const u = new URL(request.url).searchParams;
    const q = (u.get('q') ?? '').trim().toLowerCase(), team = u.get('team'), region = u.get('region'), status = u.get('status');
    const limit = Math.min(Number(u.get('limit') ?? 50), 200), start = Number(u.get('cursor') ?? 0);
    const all = STAFF.filter((s) =>
      (!q || `${s.employee_id} ${s.name_en} ${s.name_ar} ${s.email} ${s.phone}`.toLowerCase().includes(q)) &&
      (!team || s.team === team) && (!region || s.region === region) && (!status || s.status === status));
    return HttpResponse.json({ items: all.slice(start, start + limit).map((s) => ({ ...s, version: 1 })), page: { limit, next_cursor: start + limit < all.length ? String(start + limit) : null, total: all.length } });
  }),
  http.post(`${B}/staff-registry`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ employee_id?: string; name_en?: string; name_ar?: string; email?: string; phone?: string; position?: string; team?: string; region?: string; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const eid = (b.employee_id ?? '').trim();
    if (!/^[0-9]{4}$/.test(eid)) return fields({ path: '/employee_id', code: 'invalid' });
    if (STAFF.some((s) => s.employee_id === eid) || STAFF.some((s) => s.email.toLowerCase() === (b.email ?? '').toLowerCase()) || STAFF.some((s) => s.phone === b.phone)) return problem(409, 'duplicate', 'Another registry row has this employee ID, email or phone.');
    const row = { employee_id: eid, name_en: b.name_en ?? '', name_ar: b.name_ar ?? '', email: b.email ?? '', phone: b.phone ?? '', position: b.position ?? '', team: b.team ?? 'none', region: b.region ?? 'All', status: 'active', main_role: (b as Record<string, unknown>).main_role ?? null, notes: (b as Record<string, unknown>).notes ?? null, hidden_fields: (b as Record<string, unknown>).hidden_fields ?? [] };
    STAFF.push(row);
    return HttpResponse.json({ ...row, version: 1 }, { status: 201, headers: { ETag: '"1"' } });
  }),
  // -------------------------------------------------------------- staff status, bulk, import (9103)
  http.post(`${B}/staff-registry/bulk-deactivate`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ employee_ids?: string[]; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const done: unknown[] = []; const skipped: unknown[] = []; const failed: unknown[] = [];
    for (const id of [...new Set(b.employee_ids ?? [])]) {
      const row = STAFF.find((x) => x.employee_id === id);
      if (!row) failed.push({ employee_id: id, code: 'not_found', message: 'This employee ID is not in the staff registry.' });
      else if (row.status === 'inactive') skipped.push({ employee_id: id, code: 'invalid_transition', message: 'Already inactive.' });
      else { row.status = 'inactive'; done.push({ employee_id: id, version: 2, already_inactive: false, sessions_revoked: 0 }); }
    }
    save();
    return HttpResponse.json({ bulk_action_id: crypto.randomUUID(), summary: { requested: [...new Set(b.employee_ids ?? [])].length, done: done.length, skipped: skipped.length, failed: failed.length }, done, skipped, failed });
  }),
  http.get(`${B}/staff-registry/import/template`, () => {
    const g = needAdmin(); if (g) return g;
    return new HttpResponse('TPL-STAFF', { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="TPL-STAFF.xlsx"' } });
  }),
  http.post(`${B}/staff-registry/import`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const form = await request.formData().catch(() => null);
    const mode = form?.get('mode') === 'apply' ? 'apply' : 'preview';
    const rows = [{ row_no: 2, employee_id: '9098', action: 'new', errors: [] }];
    if (mode === 'apply' && !STAFF.some((x) => x.employee_id === '9098')) {
      STAFF.push({ employee_id: '9098', name_en: 'Imported Staff', name_ar: 'موظف مستورد', email: 'imported.staff@example.com', phone: '+218 91 234 5698', position: 'Site Engineer', team: 'cw', region: 'Tripoli', status: 'active' });
      save();
    }
    return HttpResponse.json({ batch_id: mode === 'apply' ? crypto.randomUUID() : null, applied: mode === 'apply', template_id: 'TPL-STAFF', template_version: 1, summary: { new: 1, changed: 0, unchanged: 0, error: 0 }, rows });
  }),
  http.post(`${B}/staff-registry/:emp/deactivate`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const row = STAFF.find((x) => x.employee_id === params.emp);
    if (!row) return problem(404, 'not_found', 'Not in the registry');
    row.status = 'inactive'; save();
    return HttpResponse.json({ ...row, hidden_fields: [], version: 2 }, tag(2));
  }),
  http.post(`${B}/staff-registry/:emp/reactivate`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = await body<{ reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const row = STAFF.find((x) => x.employee_id === params.emp);
    if (!row) return problem(404, 'not_found', 'Not in the registry');
    row.status = 'active'; save();
    return HttpResponse.json({ ...row, hidden_fields: [], version: 3 }, tag(3));
  }),
  http.patch(`${B}/staff-registry/:emp`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!byIdSafe(params.emp as string)) return problem(404, 'not_found', 'Not in the registry');
    if (!stepUpValid()) return stepUp();
    const b = await body<{ hidden_fields?: string[]; reason?: string } & Record<string, unknown>>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (b.hidden_fields) C().hidden[params.emp as string] = b.hidden_fields;
    // 9102: the save door also takes the row fields; the mock applies them to the seeded row, as people_save_staff does.
    const row = STAFF.find((s) => s.employee_id === params.emp);
    if (row) { for (const k of ['name_en', 'name_ar', 'email', 'phone', 'position', 'team', 'region'] as const) if (typeof b[k] === 'string') row[k] = b[k] as string; const extra = row as unknown as Record<string, unknown>; for (const k of ['main_role', 'notes', 'hidden_fields']) if (k in b) extra[k] = b[k]; }
    save();
    return HttpResponse.json({ ...(row ?? { employee_id: params.emp }), hidden_fields: C().hidden[params.emp as string] ?? [], version: 2 });
  }),

  // ------------------------------------------------------------------ security log, integrity, jobs
  http.get(`${B}/security-log`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin() && viewer()?.key !== 'auditor') return problem(403, 'action_forbidden', 'Needs view_security_log');
    const u = new URL(request.url).searchParams, ev = (u.get('event') ?? '').split(',').filter(Boolean), q = (u.get('q') ?? '').toLowerCase(), from = u.get('from'), to = u.get('to'), out = u.get('outcome');
    C().secLogReads += 1; save(); // every read is audited server-side
    const items = SEC_FILTER({ ev, q, from, to, out }).map((e) => (isAdmin() ? e : { ...e, ip: null }));
    return page(items);
  }),
  http.post(`${B}/security-log/exports`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Needs the export grant');
    await request.json().catch(() => ({}));
    const id = `job-${crypto.randomUUID().slice(0, 8)}`; C().jobs[id] = { polls: 0 }; save();
    return HttpResponse.json({ id, kind: 'security_export', status: 'queued' }, { status: 202 });
  }),
  http.get(`${B}/jobs/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const j = C().jobs[params.id as string]; if (!j) return problem(404, 'not_found', 'Job not found');
    j.polls += 1; save();
    const done = j.polls >= 2;
    return HttpResponse.json({ id: params.id, kind: 'security_export', status: done ? 'done' : 'running', progress: done ? 1 : 0.5, result_file_id: done ? '9a000000-0000-4000-8000-000000000001' : null });
  }),
  http.get(`${B}/files/9a000000-0000-4000-8000-000000000001/download`, () => {
    const g = guard(); if (g) return g;
    return new HttpResponse('id,at,event,outcome\n', { headers: { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="security-log.csv"' } });
  }),
  ...(['audit', 'security'] as const).map((log) => http.get(`${B}/${log}-log/integrity`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const u = new URL(request.url).searchParams, f = u.get('from_seq'), t = u.get('to_seq');
    if (f && t && Number(t) < Number(f)) return fields({ path: '/to_seq', code: 'before_from_seq' });
    const n = log === 'audit' ? 1842 : SEC_LOG_LEN(), broken = C().tampered && log === 'security';
    return HttpResponse.json({
      log, status: broken ? 'broken' : 'ok', row_count: n, first_seq: 1, last_seq: n, head_hash: (log === 'audit' ? 'a1' : 'b2').repeat(32), checked_at: new Date().toISOString(),
      breaks: broken ? [{ seq: 17, kind: 'hash_mismatch', expected_hash: 'c3'.repeat(32), found_hash: 'd4'.repeat(32) }] : [],
    });
  })),
  http.post(`${B}/__mock/tamper`, () => { C().tampered = true; save(); return new HttpResponse(null, { status: 204 }); }),
  http.post(`${B}/__mock/acting-delegate`, async ({ request }) => { C().actingDelegate = !!(await body<{ on?: boolean }>(request)).on; save(); return new HttpResponse(null, { status: 204 }); }),

  // ------------------------------------------------------------------ online now
  http.get(`${B}/sessions/active`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const u = new URL(request.url).searchParams, st = u.get('status'), q = (u.get('q') ?? '').toLowerCase(), now = Date.now();
    const items = C().sessions.map((s) => ({
      session_id: s.id, user: ref(s.emp), status: s.idleMin < 5 ? 'online' : 'idle', last_activity_at: new Date(now - s.idleMin * 60_000).toISOString(), current_screen: s.screen,
      signed_in_at: new Date(now - 3 * 3600e3).toISOString(), client_type: s.client, ip: `10.20.1.${s.emp.slice(-2)}`, is_current: !!s.current && s.emp === viewer()!.employee_id,
    })).filter((s) => (!st || s.status === st) && (!q || `${s.user.display_name} ${s.user.employee_id}`.toLowerCase().includes(q)));
    return page(items);
  }),
  http.post(`${B}/sessions/:id/revoke`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const s = C().sessions.find((x) => x.id === params.id); if (!s) return problem(404, 'not_found', 'Session not found');
    if (s.current && s.emp === viewer()!.employee_id) return problem(403, 'self_beneficiary', 'Use sign out for your own session');
    if (!stepUpValid()) return stepUp();
    const r = reasonErr((await body<{ reason?: string }>(request)).reason); if (r) return r;
    C().sessions = C().sessions.filter((x) => x.id !== s.id); save();
    return HttpResponse.json({ user: ref(s.emp), revoked_count: 1 });
  }),
  http.post(`${B}/users/:uid/sessions/revoke`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const rows = C().sessions.filter((x) => uid(x.emp) === params.uid && !(x.current && x.emp === viewer()!.employee_id));
    if (!C().sessions.some((x) => uid(x.emp) === params.uid)) return problem(404, 'not_found', 'User has no sessions');
    if (!stepUpValid()) return stepUp();
    const r = reasonErr((await body<{ reason?: string }>(request)).reason); if (r) return r;
    C().sessions = C().sessions.filter((x) => !rows.includes(x)); save();
    return HttpResponse.json({ user: ref(rows[0]?.emp ?? '1001'), revoked_count: rows.length });
  }),
  http.get(`${B}/pmo/risks/appetite/settings`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settings: { enabled: false, currency: 'USD', appetite_statement: '', max_exposure_amount: 0, max_single_risk_amount: 0, max_critical_risks: 0, reserve_method: 'expected_monetary_value', contingency_pct: 10, management_reserve_pct: 5, review_cadence_days: 30 }, version: 1, updated_at: null }); }),
  http.put(`${B}/pmo/risks/appetite/settings`, async ({ request }) => { const g = needAdmin(); if (g) return g; const b = await body<{ settings?: object; reason?: string; version?: number }>(request); if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required'); return HttpResponse.json({ settings: b.settings, version: (b.version ?? 1) + 1, updated_at: new Date().toISOString() }); }),
  http.get(`${B}/settings/pmo-exports`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pmoExportView()); }),
  http.put(`${B}/settings/pmo-exports`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const values = { ...b }; delete values.reason;
    pmoExportState = { ...pmoExportState, ...values, pdf_chromium_path: values.pdf_chromium_path === undefined ? pmoExportState.pdf_chromium_path : (typeof values.pdf_chromium_path === 'string' && values.pdf_chromium_path.trim() ? values.pdf_chromium_path.trim() : null), updated_at: new Date().toISOString(), updated_by: null, version: pmoExportState.version + 1, can_edit: true } as typeof pmoExportState;
    return HttpResponse.json(pmoExportView());
  }),
  http.post(`${B}/settings/pmo-exports/pdf-test`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ pdf_engine_enabled?: boolean; pdf_chromium_path?: string | null; pdf_no_sandbox?: boolean }>(request);
    const enabled = b.pdf_engine_enabled ?? pmoExportState.pdf_engine_enabled;
    const path = b.pdf_chromium_path === undefined ? pmoExportState.pdf_chromium_path : (b.pdf_chromium_path || null);
    if (enabled === false) return HttpResponse.json({ ok: false, detail: 'The PDF engine is switched off. Activate it in Settings > PMO export, then test again.' });
    if (path !== null && (!/^\/[A-Za-z0-9._/-]+$/.test(path) || path.includes('..'))) return HttpResponse.json({ ok: false, detail: 'The PDF engine (Chromium on the server) was not found at the entered path or the usual paths.' });
    return HttpResponse.json({ ok: true, bytes: 2048 });
  }),
  http.delete(`${B}/settings/pmo-exports/pdf-engine`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const r = reasonErr((await body<{ reason?: string }>(request)).reason); if (r) return r;
    pmoExportState = { ...pmoExportState, pdf_engine_enabled: false, pdf_chromium_path: null, pdf_no_sandbox: false, updated_at: new Date().toISOString(), updated_by: null, version: pmoExportState.version + 1, can_edit: true };
    return HttpResponse.json(pmoExportView());
  }),
  http.post(`${B}/pmo/exports/site-package`, async ({ request }) => { const g = guard(); if (g) return g; const b = await body<{ site_id: string; format?: string }>(request); return HttpResponse.json({ id: '00000000-0000-4000-8000-0000000000b1', kind: 'pmo_export', export_kind: 'site_package', format: b.format ?? 'pdf', parts: ['tasks'], site_id: b.site_id, site_code: 'S-001', status: 'queued', progress: 0, row_count: null, created_at: new Date().toISOString(), finished_at: null, expires_at: null }, { status: 202 }); }),
  http.post(`${B}/pmo/exports/bulk`, async ({ request }) => { const g = guard(); if (g) return g; const b = await body<{ site_ids: string[]; format?: string }>(request); return HttpResponse.json({ id: '00000000-0000-4000-8000-0000000000b2', kind: 'pmo_export', export_kind: 'bulk', format: b.format ?? 'pdf', parts: ['tasks'], site_ids: b.site_ids, skipped: [], status: 'queued', progress: 0, row_count: null, created_at: new Date().toISOString(), finished_at: null, expires_at: null }, { status: 202 }); }),
  http.get(`${B}/pmo/exports`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [], page: { limit: 50, next_cursor: null } }); }),
  http.get(`${B}/pmo-integration/connectors`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pmoConnectorsView()); }),
  http.patch(`${B}/pmo-integration/connectors/:key`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const c = pmoConnectors.find((x) => x.key === params.key); if (!c) return problem(404, 'not_found', 'Unknown connector');
    const b = await body<{ state?: string; health?: string; error_code?: string | null; error_message?: string | null; reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!['pending', 'active', 'paused', 'down', 'not_configured'].includes(b.state ?? '')) return problem(422, 'validation', 'Unknown connector state');
    if (!['ok', 'degraded', 'down', 'unknown'].includes(b.health ?? '')) return problem(422, 'validation', 'Unknown connector health');
    if (b.error_code != null && !['unmerged_dependency', 'connector_down', 'missing_erp_contract', 'data_unavailable', 'not_configured'].includes(b.error_code)) return problem(422, 'validation', 'Unknown connector error code');
    if (b.state === 'active' && b.health === 'ok' && b.error_code) return problem(422, 'validation', 'An active and healthy connector carries no error');
    if (b.error_code && !(b.error_message ?? '').trim()) return problem(422, 'validation', 'An error message is required with an error code');
    c.state = b.state as PmoMockConnector['state']; c.health = b.health as PmoMockConnector['health'];
    c.error_code = b.error_code ?? null; c.error_message = b.error_code ? (b.error_message ?? null) : null;
    c.error_since = c.error_code ? (c.error_since ?? new Date().toISOString()) : null;
    if (c.state === 'active') c.last_seen_at = new Date().toISOString();
    c.updated_at = new Date().toISOString();
    c.admin_set = true;
    return HttpResponse.json(pmoConnectorView(c));
  }),
  http.get(`${B}/pmo-integration/wiring`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pmoWiringView()); }),
  http.post(`${B}/pmo-integration/wiring/verify`, () => { const g = guard(); if (g) return g; const at = new Date().toISOString(); for (const m of PMO_WIRING_MODULES) pmoWiringChecks.unshift({ id: `chk-${pmoWiringChecks.length}`, checked_at: at, checked_by: null, kind: 'module', item_key: m.key, status: m.status, detail: m.detail, evidence: m.evidence }); for (const l of PMO_WIRING_LINKS) pmoWiringChecks.unshift({ id: `chk-${pmoWiringChecks.length}`, checked_at: at, checked_by: null, kind: 'link', item_key: l.key, status: l.status, detail: l.detail, evidence: l.evidence }); return HttpResponse.json(pmoWiringView()); }),
  http.get(`${B}/pmo-integration/wiring/checks`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: pmoWiringChecks.slice(0, 100) }); }),
  http.get(`${B}/pmo-integration/error-states`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pmoErrorStatesView()); }),
  // ------------------------------------------------------------------ pmo baseline (PMO bundle J-3, contracts 0.15.9680-0.15.9686)
  http.get(`${B}/pmo-baseline/status`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pbStatus()); }),
  http.get(`${B}/pmo-baseline/versions`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ versions: [...PB().versions].reverse() }); }),
  http.get(`${B}/pmo-baseline/versions/:id`, ({ params }) => { const g = guard(); if (g) return g; const v = PB().versions.find((x) => x.id === params.id); if (!v) return problem(404, 'not_found', 'Baseline version not found'); return HttpResponse.json(v); }),
  http.post(`${B}/pmo-baseline/versions/draft`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ label?: string; reason?: string; cut_off_date?: string | null; project_id?: string | null; seed?: string }>(request);
    if ((b.label ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A label of at least 3 characters is required');
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const approved = [...s.versions].reverse().find((v) => v.status === 'approved');
    const v: PmoBaselineVersionRow = { id: crypto.randomUUID(), version: Math.max(...s.versions.map((x) => x.version)) + 1, label: b.label ?? '', status: 'draft', cut_off_date: b.cut_off_date ?? null, approved_at: null, approved_by: null, project_id: b.project_id ?? null, entries: b.seed === 'proposal' ? [] : (approved?.entries.map((e) => ({ ...e })) ?? []), costs: [] };
    s.versions.push(v);
    return HttpResponse.json(v, { status: 201 });
  }),
  http.post(`${B}/pmo-baseline/versions/:id/entries`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ site_id?: string; milestone_code?: string; baseline_date?: string | null; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const v = s.versions.find((x) => x.id === params.id);
    if (!v) return problem(404, 'not_found', 'Baseline version not found');
    if (v.status !== 'draft') return problem(422, 'validation_failed', 'Only a draft version can be edited');
    const code = b.milestone_code ?? 'MS1';
    if (b.baseline_date) {
      const prev = v.entries.filter((e) => e.site_id === b.site_id && e.baseline_date !== null && e.milestone_code < code).sort((x, y) => y.milestone_code.localeCompare(x.milestone_code))[0];
      if (prev && prev.baseline_date !== null && b.baseline_date < prev.baseline_date) return problem(422, 'validation_failed', 'A milestone date must not be earlier than the previous milestone date.');
    }
    v.entries = v.entries.filter((e) => !(e.site_id === b.site_id && e.milestone_code === code));
    v.entries.push({ site_id: b.site_id ?? '', milestone_code: code, baseline_date: b.baseline_date ?? null });
    return HttpResponse.json(v);
  }),
  http.post(`${B}/pmo-baseline/versions/:id/approve`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; cut_off_date?: string | null }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const v = s.versions.find((x) => x.id === params.id);
    if (!v) return problem(404, 'not_found', 'Baseline version not found');
    if (v.status !== 'draft') return problem(422, 'validation_failed', 'Only a draft version can be approved');
    const cut = b.cut_off_date ?? v.cut_off_date;
    if (!cut) return problem(422, 'validation_failed', 'A cut-off date is required before approval.');
    if (v.entries.length === 0) return problem(422, 'validation_failed', 'A baseline version with no entries cannot be approved.');
    for (const o of s.versions) if (o.status === 'approved') o.status = 'superseded';
    v.status = 'approved'; v.cut_off_date = cut; v.approved_at = new Date().toISOString(); v.approved_by = 'pm';
    return HttpResponse.json(v);
  }),
  http.post(`${B}/pmo-baseline/versions/:id/costs`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ site_id?: string; currency?: string; planned_cost?: number; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const v = s.versions.find((x) => x.id === params.id);
    if (!v) return problem(404, 'not_found', 'Baseline version not found');
    if (v.status !== 'draft') return problem(422, 'validation_failed', 'Only a draft version can be edited');
    v.costs = v.costs.filter((c) => !(c.site_id === b.site_id && c.currency === b.currency));
    v.costs.push({ site_id: b.site_id ?? '', currency: b.currency ?? 'LYD', planned_cost: b.planned_cost ?? 0 });
    return HttpResponse.json(v);
  }),
  http.post(`${B}/pmo-baseline/versions/:id/match-costs`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const v = s.versions.find((x) => x.id === params.id);
    if (!v) return problem(404, 'not_found', 'Baseline version not found');
    if (v.status !== 'approved') return problem(422, 'validation_failed', 'Only an approved version can be matched');
    if (!v.cut_off_date) return problem(422, 'validation_failed', 'The version has no cut-off date, so there is no data date to match against.');
    let matched = 0;
    for (const c of v.costs) {
      const period = s.periods.find((p) => p.currency === c.currency && p.start_date <= v.cut_off_date! && v.cut_off_date! <= p.end_date && p.status === 'open');
      const existing = s.matches.find((m) => m.version_id === v.id && m.site_id === c.site_id && m.currency === c.currency);
      const row: PmoCostMatchRow = existing ?? { version_id: v.id, site_id: c.site_id, currency: c.currency, planned_cost: c.planned_cost, actual_invoices: 0, actual_labour: null, labour_hours: 0, labour_cost_complete: true, actual_cost: 0, variance: 0, period_id: null };
      row.planned_cost = c.planned_cost; row.period_id = period?.id ?? null; row.actual_cost = row.actual_invoices + (row.actual_labour ?? 0); row.variance = row.actual_cost - row.planned_cost;
      if (!existing) s.matches.push(row);
      matched += 1;
    }
    return HttpResponse.json({ version_id: v.id, cut_off_date: v.cut_off_date, matched });
  }),
  http.get(`${B}/pmo-baseline/evm/:site_id`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ site_id: String(params.site_id), status: 'valid', reasons: [], warnings: [], baseline_version_id: '11111111-1111-4111-8111-111111111111', cut_off_date: '2026-03-01', period_id: '44444444-4444-4444-8444-444444444444', currency: 'LYD', planned: 100000, earned: 50000, actual: 40000, cpi: 1.25, spi: 1, eac: 80000, vac: 20000, progress_pct: 50, as_of: '2026-03-01', currencies: [{ currency: 'LYD', planned: 100000, earned: 50000, actual: 40000, cpi: 1.25, spi: 1, eac: 80000, vac: 20000 }] }); }),
  http.get(`${B}/pmo-baseline/evm/:site_id/availability`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ site_id: String(params.site_id), available: true, reasons: [], warnings: [] }); }),
  http.get(`${B}/pmo-baseline/progress/:site_id`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ site_id: String(params.site_id), total: 2, done: 1, progress_pct: 50, as_of: '2026-03-01' }); }),
  http.get(`${B}/pmo-baseline/actuals/:site_id`, ({ params }) => { const g = guard(); if (g) return g; return HttpResponse.json({ site_id: String(params.site_id), completion_pct: 50, tasks_total: 2, tasks_done: 1, hours_total: 2, hours_without_rate: 0, labour_by_currency: [{ currency: 'LYD', hours: 2, cost: 100 }], default_rate_hours: 0, default_rate_cost: null, cost_available: true, weeks_approved: 1, weeks_submitted_not_approved: 0, tasks: [], as_of: '2026-03-01' }); }),
  http.get(`${B}/pmo-baseline/periods`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ periods: [...PB().periods] }); }),
  http.get(`${B}/pmo-baseline/periods/match`, ({ request }) => { const g = guard(); if (g) return g; const u = new URL(request.url); const date = u.searchParams.get('date') ?? ''; const currency = u.searchParams.get('currency') ?? ''; const p = PB().periods.find((x) => x.currency === currency && x.start_date <= date && date <= x.end_date); return HttpResponse.json({ period: p ?? null }); }),
  http.post(`${B}/pmo-baseline/periods`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ code?: string; label?: string; start_date?: string; end_date?: string; currency?: string; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(b.code ?? '')) return problem(422, 'validation_failed', 'The period code must start with a letter or digit and use only capitals, digits, dash and underscore');
    const s = PB();
    if (s.periods.some((p) => p.code === b.code)) return problem(422, 'validation_failed', 'The period code is already in use');
    if (s.periods.some((p) => p.currency === b.currency && (b.start_date ?? '') <= p.end_date && (b.end_date ?? '') >= p.start_date)) return problem(422, 'validation_failed', 'The period overlaps an existing period for the same currency');
    const row: PmoFinancialPeriodRow = { id: crypto.randomUUID(), code: b.code ?? '', label: b.label ?? '', start_date: b.start_date ?? '', end_date: b.end_date ?? '', currency: b.currency ?? 'LYD', status: 'open', created_at: new Date().toISOString() };
    s.periods.push(row);
    return HttpResponse.json(row, { status: 201 });
  }),
  http.post(`${B}/pmo-baseline/periods/:id/close`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const p = s.periods.find((x) => x.id === params.id);
    if (!p) return problem(404, 'not_found', 'Financial period not found');
    if (p.status !== 'open') return problem(422, 'validation_failed', 'Only an open period can be closed');
    p.status = 'closed';
    return HttpResponse.json(p);
  }),
  http.post(`${B}/pmo-baseline/person-rates`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ person_id?: string; hourly_rate?: number; currency?: string; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const row: PmoPersonRateRow = { person_id: b.person_id ?? '', hourly_rate: b.hourly_rate ?? 0, currency: b.currency ?? 'LYD', updated_at: new Date().toISOString() };
    s.rates = s.rates.filter((r) => r.person_id !== row.person_id);
    s.rates.push(row);
    return HttpResponse.json(row);
  }),
  http.get(`${B}/pmo-baseline/scenarios`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ scenarios: [...PB().scenarios] }); }),
  http.get(`${B}/pmo-baseline/scenarios/:id`, ({ params }) => { const g = guard(); if (g) return g; const x = PB().scenarios.find((s) => s.id === params.id); if (!x) return problem(404, 'not_found', 'Scenario not found'); return HttpResponse.json(x); }),
  http.post(`${B}/pmo-baseline/scenarios`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ code?: string; kind?: string; label?: string; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(b.code ?? '')) return problem(422, 'validation_failed', 'The scenario code must start with a lowercase letter or digit and use only lowercase, digits, dash and underscore');
    const s = PB();
    if (s.scenarios.some((x) => x.code === b.code)) return problem(422, 'validation_failed', 'The scenario code is already in use');
    const row: PmoScenarioRow = { id: crypto.randomUUID(), code: b.code ?? '', kind: (b.kind ?? 'combined') as PmoScenarioRow['kind'], label: b.label ?? '', status: 'draft', refs: [], created_at: new Date().toISOString() };
    s.scenarios.push(row);
    return HttpResponse.json(row, { status: 201 });
  }),
  http.post(`${B}/pmo-baseline/scenarios/:id/links`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ source_kind?: string; source_id?: string; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const x = s.scenarios.find((v) => v.id === params.id);
    if (!x) return problem(404, 'not_found', 'Scenario not found');
    if (x.status === 'archived') return problem(422, 'validation_failed', 'An archived scenario cannot be linked');
    if (x.refs.some((r) => r.source_kind === b.source_kind && r.source_id === b.source_id)) return problem(422, 'validation_failed', 'The scenario already links this source');
    x.refs.push({ id: crypto.randomUUID(), source_kind: (b.source_kind ?? 'funding') as PmoScenarioRefRow['source_kind'], source_id: b.source_id ?? '', created_at: new Date().toISOString() });
    return HttpResponse.json(x);
  }),
  http.post(`${B}/pmo-baseline/scenarios/:id/status`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ status?: string; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PB();
    const x = s.scenarios.find((v) => v.id === params.id);
    if (!x) return problem(404, 'not_found', 'Scenario not found');
    const next = b.status ?? x.status;
    if (next === 'archived' && x.status !== 'active') return problem(422, 'validation_failed', 'Only an active scenario can be archived');
    if (next === 'active' && x.status !== 'draft') return problem(422, 'validation_failed', 'Only a draft scenario can be activated');
    x.status = next as PmoScenarioRow['status'];
    return HttpResponse.json(x);
  }),
  http.get(`${B}/pmo-baseline/evm/settings`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settings: { enabled: false, currency: 'USD', variance_threshold_pct: 10, variance_threshold_amount: 0, require_variance_narrative: true, eac_method: 'cpi_spi', forecast_methods: ['cpi', 'cpi_spi', 'budget_rate', 'bottom_up'] }, version: 1, updated_at: null }); }),
  http.post(`${B}/pmo-baseline/evm/settings`, async ({ request }) => { const g = needAdmin(); if (g) return g; const b = await body<{ settings?: object; reason?: string; version?: number }>(request); if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required'); return HttpResponse.json({ settings: b.settings, version: (b.version ?? 1) + 1, updated_at: new Date().toISOString() }); }),
  http.post(`${B}/pmo-baseline/evm-records/:kind`, async ({ params, request }) => { const g = needAdmin(); if (g) return g; const b = await body<{ reason?: string }>(request); if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required'); return HttpResponse.json({ kind: String(params.kind), saved: true }); }),
  http.get(`${B}/pmo-baseline/plc-budget/budgets`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  http.post(`${B}/pmo-baseline/plc-budget/assess`, async () => { const g = guard(); if (g) return g; return HttpResponse.json({ writes: false }); }),
  http.post(`${B}/pmo-baseline/procurement-match/assess`, async () => { const g = guard(); if (g) return g; return HttpResponse.json({ writes: false }); }),
  http.post(`${B}/pmo-baseline/plc-budget/budgets`, async () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ id: crypto.randomUUID() }, { status: 201 }); }),
  http.post(`${B}/pmo-baseline/plc-budget/budgets/:id/drawdown`, async ({ params }) => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ id: params.id }); }),
  http.post(`${B}/pmo-baseline/plc-governance/layer`, async () => { const g = guard(); if (g) return g; return HttpResponse.json({ layer: null }); }),
  http.get(`${B}/pmo-baseline/counters`, () => { const g = guard(); if (g) return g; return HttpResponse.json(pbCounters()); }),
  http.post(`${B}/pmo-baseline/rollup`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await body<{ project_ids?: string[] | null }>(request);
    const s = PB();
    const ids = b.project_ids ?? null;
    const projects = (ids ?? [null]).map((pid) => {
      const versions = s.versions.filter((v) => v.project_id === pid);
      const sites = [...new Set(versions.flatMap((v) => v.entries.map((e) => e.site_id)))];
      return { project_id: pid, versions: versions.length, sites: sites.length, sites_with_approved_baseline: sites.length, evm_valid: 0, evm_unavailable: 0, planned_cost: 0, actual_cost: 0 };
    });
    return HttpResponse.json({ projects, j1_pending: true, totals: { projects: projects.length, sites: projects.reduce((n, p) => n + p.sites, 0), evm_valid: 0, evm_unavailable: 0 } });
  }),

  // ------------------------------------------------------------------ N-140 Ask (migration 3210, contract 0.15.3210): the guarded ask.features, off by default
  http.get(`${B}/ask/features`, () => { const g = guard(); if (g) return g; return HttpResponse.json(askPublic()); }),
  http.post(`${B}/ask`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!settingsState.askState.enabled) return problem(403, 'action_forbidden', 'Ask is off');
    const b = (await request.json()) as { question?: string; confirmed?: { screen: string; filter: unknown; note?: string } };
    const q = (b.question ?? '').trim();
    if (q.length < 2) return fields({ path: '/question', code: 'too_short' });
    if (q.length > settingsState.askState.max_question_chars) return fields({ path: '/question', code: 'too_long' });
    const bundle = (engine: string, narrative: string | null) => ({
      narrative,
      table: engine === 'search' ? { columns: ['group', 'title', 'href'], rows: [['site', 'GM117', '/sites/00000000-0000-4000-8000-000000000117']] } : null,
      chart: engine === 'digest' ? { kind: 'bar', series: [{ label: 'Weekly status missing', value: 2 }] } : null,
      query_plan: { engine, understood: q, filters: {}, selection_count: 0, surface: null, screen: null, period: null, requires_confirmation: false, steps: ['understand', 'execute_as_caller', 'cite_sources'] },
      preview: { kind: 'answer', requires_confirmation: false },
      quick_actions: [
        { key: 'compare_period', label_en: 'Compare with last period', label_ar: 'قارن بالفترة الماضية', kind: 'follow_up', question: 'what about last period?' },
        { key: 'digest', label_en: 'What happened this week', label_ar: 'ماذا حدث هذا الأسبوع', kind: 'follow_up', question: 'what happened this week' },
      ],
      followups: [],
      context: (b as { context?: unknown }).context ?? null,
      state: { engine, term: null, period: null, filters: {}, selection_count: 0, surface: null },
    });
    if (/^(how many|count|كم|عدد)\??$/i.test(q))
      return HttpResponse.json({
        engine: 'clarification', resolved: { engine: 'clarification' }, confirm_query: settingsState.askState.confirm_query,
        clarification: { needed: true, reason: 'count_without_object', options: [
          { key: 'sites', label_en: 'Sites', label_ar: 'المواقع', question: 'how many sites' },
          { key: 'kpi', label_en: 'Indicators', label_ar: 'المؤشرات', question: 'progress this week' },
        ] },
        ...bundle('clarification', null),
      });
    // 3230: the anomaly digest (the caller's own alert-rule notifications, grouped; flags from the strip)
    if (/digest|summary|what happened|ملخص|موجز/i.test(q))
      return HttpResponse.json({
        engine: 'digest', resolved: { engine: 'digest', days: 7 }, confirm_query: settingsState.askState.confirm_query,
        digest: { days: 7, total: 2, items: [{ title: 'Weekly status missing', fires: 2, last_fired_at: new Date().toISOString(), link: '/dashboard' }] },
        checks: [], hints: ['checks_clear'], text: 'Alerts in the last 7 days: 2.', ...bundle('digest', 'Alerts in the last 7 days: 2.'),
      });
    // 3220: the local-model tier - a generated query waits for the caller to echo it back as `confirmed`
    if (settingsState.askState.tier === 'local_model') {
      if (b.confirmed)
        return HttpResponse.json({
          engine: 'model', resolved: { engine: 'model', screen: b.confirmed.screen, note: b.confirmed.note ?? null }, confirm_query: settingsState.askState.confirm_query,
          count: { screen: 'sites', total: 3, sample: [{ title: 'GM117 - GM117 Tripoli', href: '/sites/00000000-0000-4000-8000-000000000117' }] },
          links: [{ key: 'sites', href: '/sites' }], text: 'Matching sites: 3.', ...bundle('model', 'Matching sites: 3.'),
        });
      return HttpResponse.json({
        engine: 'model', resolved: { engine: 'model', screen: 'sites', note: 'Sites in progress' }, confirm_query: true, pending: true,
        generated: { screen: 'sites', filter: { op: 'and', items: [{ field: 'overall_status', operator: 'is', value: 'in_progress' }] }, note: 'Sites in progress' },
      });
    }
    return HttpResponse.json({
      engine: 'search', resolved: { term: q }, confirm_query: settingsState.askState.confirm_query,
      groups: [{ type: 'site', total: 1, items: [{ title: 'GM117', subtitle: 'Tripoli', href: '/sites/00000000-0000-4000-8000-000000000117' }] }],
      links: [{ key: 'dashboard', href: '/dashboard' }], text: 'GM117', ...bundle('search', 'GM117'),
    });
  }),
  http.post(`${B}/ask/extensions`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!settingsState.askState.enabled) return problem(403, 'action_forbidden', 'Ask is off');
    const b = (await request.json()) as { action?: string; mode?: string; text?: string; rating?: string; target?: string };
    if (b.action === 'feedback') return HttpResponse.json({ action: 'feedback', recorded: true });
    const ext = settingsState.askState.extensions as unknown as Record<string, { enabled?: boolean }>;
    if (!ext[b.action ?? '']?.enabled) return problem(403, 'action_forbidden', 'Extension is off');
    if (b.action === 'writing') return HttpResponse.json({ action: 'writing', mode: b.mode ?? 'draft', status: 'draft', draft: b.text ?? '', is_draft: true });
    if (b.action === 'report_from_chat') return HttpResponse.json({ action: 'report_from_chat', format: 'markdown', report: '# Ask report' });
    if (b.action === 'convert') return HttpResponse.json({ action: 'convert', proposal: { target: b.target ?? 'task' }, wiring: { status: 'proposal_only', door: null } });
    if (b.action === 'save_share') return HttpResponse.json({ action: 'save_share', op: 'save', saved: { id: '00000000-0000-4000-8000-000000000901', shared: false } });
    return HttpResponse.json({ action: b.action });
  }),
  http.get(`${B}/ask/shared/:token`, () => {
    const g = guard(); if (g) return g;
    return problem(404, 'not_found', 'This shared Ask chat does not exist, has expired, or is not shared with you.');
  }),
  http.get(`${B}/settings/ask-features`, () => { const g = guard(); if (g) return g; return HttpResponse.json(askView(), tag(settingsState.askState.version)); }),
  http.put(`${B}/settings/ask-features`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, settingsState.askState.version); if (p) return p;
    const b = (await request.json()) as { enabled?: boolean; tier?: string; audit_all?: boolean; confirm_query?: boolean; max_question_chars?: number; daily_questions_per_user?: number; require_citations?: boolean; answer_language?: 'auto' | 'ar' | 'en'; extensions?: typeof settingsState.askState.extensions; experience?: typeof settingsState.askState.experience; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (b.tier !== undefined && b.tier !== 'deterministic' && b.tier !== 'local_model') errs.push({ path: '/tier', code: 'invalid' });
    // 3240: local_model runs through AI only; no Ask-side endpoint is required or stored.
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    setAskState({
      version: settingsState.askState.version + 1,
      enabled: b.enabled ?? settingsState.askState.enabled,
      tier: (b.tier ?? settingsState.askState.tier) as 'deterministic' | 'local_model',
      audit_all: b.audit_all ?? settingsState.askState.audit_all,
      confirm_query: b.confirm_query ?? settingsState.askState.confirm_query,
      extensions: b.extensions ?? settingsState.askState.extensions,
      experience: b.experience ?? settingsState.askState.experience,
      max_question_chars: b.max_question_chars ?? settingsState.askState.max_question_chars,
      daily_questions_per_user: b.daily_questions_per_user ?? settingsState.askState.daily_questions_per_user,
      require_citations: b.require_citations ?? settingsState.askState.require_citations,
      answer_language: b.answer_language ?? settingsState.askState.answer_language,
      updated_at: new Date().toISOString(),
    });
    return HttpResponse.json(askView(), tag(settingsState.askState.version));
  }),
  // ------------------------------------------------------------------ sales readiness (PMO bundle J-5, contracts 0.15.9960-0.15.9965)
  http.get(`${B}/sales-readiness/status`, () => { const g = guard(); if (g) return g; return HttpResponse.json(srStatus()); }),
  http.get(`${B}/sales-readiness/installation/runs`, () => { const g = guard(); if (g) return g; return HttpResponse.json([...SR().runs].reverse()); }),
  http.post(`${B}/sales-readiness/installation/runs`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ kind?: string; from_version?: string; to_version?: string; status?: string; backup_ref?: string | null; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const run: SalesReadinessRun = { id: crypto.randomUUID(), kind: (b.kind ?? 'upgrade') as 'upgrade' | 'rollback', from_version: b.from_version ?? s.installed_version, to_version: b.to_version ?? s.installed_version, status: (b.status ?? 'ok') as SalesReadinessRun['status'], backup_ref: b.backup_ref ?? null, reason: b.reason ?? '', recorded_at: new Date().toISOString(), recorded_by: null };
    s.runs.push(run);
    if (run.status === 'ok') s.installed_version = run.to_version;
    return HttpResponse.json(run);
  }),
  http.get(`${B}/sales-readiness/license`, () => { const g = guard(); if (g) return g; return HttpResponse.json(SR().license); }),
  http.post(`${B}/sales-readiness/license/activate`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ key?: string; issued_to?: string; expires_at?: string | null; reason?: string }>(request);
    if (!/^SHAM-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(b.key ?? '')) return problem(422, 'validation_failed', 'The license key must look like SHAM-XXXX-XXXX-XXXX-XXXX');
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    s.license = { activated: true, status: 'active', issued_to: b.issued_to ?? '', expires_at: b.expires_at ?? null, activated_at: new Date().toISOString(), fingerprint_prefix: '00000000', expiry_reminder_days: 30 };
    return HttpResponse.json(s.license);
  }),
  http.post(`${B}/sales-readiness/license/revoke`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    s.license = { ...s.license, status: 'revoked' };
    return HttpResponse.json(s.license);
  }),
  http.get(`${B}/sales-readiness/setup`, () => { const g = guard(); if (g) return g; const st = srStatus().setup; return HttpResponse.json(st); }),
  http.post(`${B}/sales-readiness/setup/step`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ step?: string; status?: string; choice?: string | null; detail?: string | null; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const row = s.steps.find((x) => x.step === b.step);
    if (!row) return problem(422, 'validation_failed', 'Unknown setup step');
    row.status = (b.status ?? 'done') as SalesReadinessStep['status']; row.choice = b.choice ?? null; row.detail = b.detail ?? null; row.updated_at = new Date().toISOString();
    return HttpResponse.json(row);
  }),
  http.post(`${B}/sales-readiness/setup/complete`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const missing = (['domain', 'branding', 'identity', 'mfa'] as const).filter((st) => s.steps.find((x) => x.step === st)?.status !== 'done');
    if (missing.length) return problem(422, 'validation_failed', `Required steps are still missing: ${missing.join(', ')}`);
    s.completed_at = new Date().toISOString();
    return HttpResponse.json(srStatus().setup);
  }),
  http.get(`${B}/sales-readiness/backups`, () => { const g = guard(); if (g) return g; const s = SR(); return HttpResponse.json({ status: srStatus().backups, runs: [...s.backups].reverse(), restores: [...s.restores].reverse() }); }),
  http.post(`${B}/sales-readiness/backups/record`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ kind?: string; location?: string; size_bytes?: number | null; checksum?: string | null; status?: string; started_at?: string | null; finished_at?: string | null; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const row: SalesReadinessBackupRow = { id: crypto.randomUUID(), kind: (b.kind ?? 'full') as 'full' | 'incremental', location: b.location ?? '', size_bytes: b.size_bytes ?? null, checksum: b.checksum ?? null, status: (b.status ?? 'ok') as 'ok' | 'failed' | 'running', started_at: b.started_at ?? new Date().toISOString(), finished_at: b.finished_at ?? null, recorded_at: new Date().toISOString(), recorded_by: null };
    s.backups.push(row);
    return HttpResponse.json(row);
  }),
  http.post(`${B}/sales-readiness/backups/:id/drill`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ result?: string; note?: string | null; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    if (!s.backups.find((x) => x.id === params.id)) return problem(404, 'not_found', 'Backup not found');
    const row: SalesReadinessRestoreRow = { id: crypto.randomUUID(), backup_id: String(params.id), kind: 'drill', status: (b.result ?? 'ok') as 'ok' | 'failed', requested_at: new Date().toISOString(), finished_at: new Date().toISOString(), note: b.note ?? null, requested_by: null };
    s.drills.push(row);
    return HttpResponse.json(row);
  }),
  http.post(`${B}/sales-readiness/backups/:id/restore-request`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    if (!s.backups.find((x) => x.id === params.id)) return problem(404, 'not_found', 'Backup not found');
    const row: SalesReadinessRestoreRow = { id: crypto.randomUUID(), backup_id: String(params.id), kind: 'restore', status: 'requested', requested_at: new Date().toISOString(), finished_at: null, note: null, requested_by: null };
    s.restores.push(row);
    return HttpResponse.json(row);
  }),
  http.get(`${B}/sales-readiness/audit/exports`, () => { const g = guard(); if (g) return g; const s = SR(); return HttpResponse.json({ exports: [...s.exports].reverse(), seals: [...s.seals].reverse() }); }),
  http.post(`${B}/sales-readiness/audit/export`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ since?: string; until?: string; format?: string; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const row = { id: crypto.randomUUID(), since: b.since ?? '2026-12-01T00:00:00.000Z', until: b.until ?? '2026-12-11T00:00:00.000Z', format: (b.format ?? 'json') as 'json' | 'csv', first_id: 1, last_id: 0, row_count: 0, sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', exported_at: new Date().toISOString(), exported_by: null };
    s.exports.push(row);
    return HttpResponse.json({ export_id: row.id, since: row.since, until: row.until, format: row.format, row_count: row.row_count, sha256: row.sha256, rows: [] });
  }),
  http.post(`${B}/sales-readiness/audit/exports/:id/verify`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const row = s.exports.find((x) => x.id === params.id);
    if (!row) return problem(404, 'not_found', 'Export not found');
    return HttpResponse.json({ export_id: row.id, matches: true, stored_sha256: row.sha256, recomputed_sha256: row.sha256, stored_row_count: row.row_count, row_count: row.row_count });
  }),
  http.post(`${B}/sales-readiness/audit/seal`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const row = { id: crypto.randomUUID(), sealed_from: '2026-12-10T00:00:00.000Z', sealed_to: new Date().toISOString(), first_id: 1, last_id: 0, row_count: 0, sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', sealed_at: new Date().toISOString(), sealed_by: null };
    s.seals.push(row);
    return HttpResponse.json(row);
  }),
  http.get(`${B}/sales-readiness/support/sla`, () => { const g = guard(); if (g) return g; const s = SR(); return HttpResponse.json({ default_plan: s.sla_default, policies: s.sla.map((x) => ({ plan: x.plan, response_hours_critical: x.response_hours.critical, response_hours_high: x.response_hours.high, response_hours_medium: x.response_hours.medium, response_hours_low: x.response_hours.low, resolution_hours_critical: x.resolution_hours.critical, resolution_hours_high: x.resolution_hours.high, resolution_hours_medium: x.resolution_hours.medium, resolution_hours_low: x.resolution_hours.low, business_hours: x.business_hours, channels: x.channels, updated_at: '2026-12-11T00:00:00.000Z' })) }); }),
  http.put(`${B}/sales-readiness/support/sla/:plan`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ response_hours?: SalesReadinessSlaHours; resolution_hours?: SalesReadinessSlaHours; business_hours?: string; channels?: string[]; is_default?: boolean; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const row = s.sla.find((x) => x.plan === params.plan);
    if (!row) return problem(404, 'not_found', 'Unknown SLA plan');
    if (b.response_hours) row.response_hours = b.response_hours;
    if (b.resolution_hours) row.resolution_hours = b.resolution_hours;
    if (b.business_hours) row.business_hours = b.business_hours;
    if (b.channels) row.channels = b.channels;
    if (b.is_default) s.sla_default = row.plan;
    return HttpResponse.json(row);
  }),
  http.get(`${B}/sales-readiness/support/cases`, () => { const g = guard(); if (g) return g; return HttpResponse.json([...SR().cases].reverse()); }),
  http.post(`${B}/sales-readiness/support/cases`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ title?: string; severity?: string; description?: string | null; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    if ((b.title ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A title of at least 3 characters is required');
    const s = SR();
    const now = new Date();
    const plan = s.sla.find((x) => x.plan === s.sla_default) ?? s.sla[0];
    const row: SalesReadinessCaseRow = { id: crypto.randomUUID(), title: b.title ?? '', severity: (b.severity ?? 'medium') as SalesReadinessCaseRow['severity'], status: 'open', description: b.description ?? null, response_due_at: new Date(now.getTime() + plan.response_hours[b.severity as keyof SalesReadinessSlaHours ?? 'medium'] * 3600000).toISOString(), resolution_due_at: new Date(now.getTime() + plan.resolution_hours[b.severity as keyof SalesReadinessSlaHours ?? 'medium'] * 3600000).toISOString(), opened_at: now.toISOString(), opened_by: null, resolved_at: null, breached: false };
    s.cases.push(row);
    return HttpResponse.json(row);
  }),
  http.patch(`${B}/sales-readiness/support/cases/:id`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ status?: string; note?: string | null; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR();
    const row = s.cases.find((x) => x.id === params.id);
    if (!row) return problem(404, 'not_found', 'Case not found');
    const next = (b.status ?? row.status) as SalesReadinessCaseRow['status'];
    const allowed: Record<string, string[]> = { open: ['in_progress', 'waiting', 'closed'], in_progress: ['waiting', 'resolved', 'closed'], waiting: ['in_progress', 'resolved', 'closed'], resolved: ['closed', 'in_progress'], closed: [] };
    if (next !== row.status && !allowed[row.status].includes(next)) return problem(422, 'validation_failed', `Cannot move a case from ${row.status} to ${next}`);
    row.status = next;
    if (next === 'resolved' && !row.resolved_at) { row.resolved_at = new Date().toISOString(); row.breached = new Date(row.resolved_at) > new Date(row.resolution_due_at); }
    return HttpResponse.json(row);
  }),

  http.get(`${B}/sales-readiness/entitlements/settings`, () => { const g = guard(); if (g) return g;
    const s = SR() as ReturnType<typeof SR> & { entSettings?: Record<string, unknown>; entVersion?: number };
    s.entSettings ??= { enabled: false, enforce_seats: false, enforce_modules: false, grace_days: 30, offline_activation: true,
      diagnostics_include: ['version', 'license', 'settings_keys', 'open_cases', 'recent_errors'], vendor_name: '',
      vendor_support_email: '', vendor_support_phone: '', support_contract_ref: '', support_contract_expires_at: null,
      package_signing_key_fingerprint: '', notify_license_expiry: false, notify_support_contract_expiry: false, notify_package: false };
    return HttpResponse.json({ settings: s.entSettings, version: s.entVersion ?? 1 }); }),
  http.put(`${B}/sales-readiness/entitlements/settings`, async ({ request }) => { const g = needAdmin(); if (g) return g;
    const b = await body<{ settings?: Record<string, unknown>; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR() as ReturnType<typeof SR> & { entSettings?: Record<string, unknown>; entVersion?: number };
    s.entSettings = b.settings ?? {}; s.entVersion = (s.entVersion ?? 1) + 1;
    return HttpResponse.json({ settings: s.entSettings, version: s.entVersion }); }),
  http.get(`${B}/sales-readiness/entitlements`, () => { const g = guard(); if (g) return g;
    const s = SR() as ReturnType<typeof SR> & { entSettings?: { enabled?: boolean }; entRecords?: Record<string, unknown[]> };
    if (!s.entSettings?.enabled) return problem(404, 'not_found', 'Not found');
    const rec = s.entRecords ?? {};
    return HttpResponse.json({ settings: s.entSettings, edition: null, seat_limit: null, seats_used: 1,
      seats_remaining: null, seat_limit_exceeded: false, modules: [], activation_mode: 'offline',
      expires_at: null, grace_days: 30, in_grace: false, support_contracts: rec.support_contract ?? [],
      diagnostics_packages: rec.diagnostics_package ?? [], offline_packages: rec.offline_package ?? [] }); }),
  http.post(`${B}/sales-readiness/entitlements/:kind`, async ({ request, params }) => { const g = needAdmin(); if (g) return g;
    const b = await body<{ record?: Record<string, unknown>; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR() as ReturnType<typeof SR> & { entRecords?: Record<string, unknown[]> };
    s.entRecords ??= {}; (s.entRecords[String(params.kind)] ??= []).push(b.record ?? {});
    return HttpResponse.json({ id: '00000000-0000-4000-8000-000000000992', version: 1 }); }),
  http.get(`${B}/sales-readiness/entitlements/module/:module`, ({ params }) => { const g = guard(); if (g) return g;
    const s = SR() as ReturnType<typeof SR> & { protLicense?: Record<string, unknown>; protSettings?: Record<string, unknown> };
    const module = String(params.module);
    const modules = Array.isArray(s.protLicense?.modules) ? (s.protLicense.modules as string[]) : [];
    const signed = s.protLicense?.signed === true;
    const licensed = !signed || modules.length === 0 || modules.includes(module);
    const enforce = s.protSettings?.enforce_modules !== false;
    return HttpResponse.json({ module, licensed, enforce_modules: enforce,
      allowed: licensed || !enforce, reason: licensed ? null : 'module_not_licensed',
      license_status: s.protLicense?.status ?? 'not_activated', signed }); }),
  http.get(`${B}/sales-readiness/update-trust/settings`, () => { const g = guard(); if (g) return g;
    const s = SR() as ReturnType<typeof SR> & { trustSettings?: Record<string, unknown>; trustVersion?: number };
    s.trustSettings ??= { require_signed_updates: true, trusted_key_fingerprint: '',
      allow_downgrade: false, notify_on_reject: true, key_rotation_note: '' };
    return HttpResponse.json({ settings: s.trustSettings, version: s.trustVersion ?? 1 }); }),
  http.put(`${B}/sales-readiness/update-trust/settings`, async ({ request }) => { const g = needAdmin(); if (g) return g;
    const b = await body<{ settings?: Record<string, unknown>; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR() as ReturnType<typeof SR> & { trustSettings?: Record<string, unknown>; trustVersion?: number };
    s.trustSettings = b.settings ?? {}; s.trustVersion = (s.trustVersion ?? 1) + 1;
    return HttpResponse.json({ settings: s.trustSettings, version: s.trustVersion }); }),
  // Trust / KMS-HSM (migration 12524): mock doors mirror the controller; secrets are never echoed.
  http.get(`${B}/trust/status`, () => { const g = guard(); if (g) return g;
    return HttpResponse.json({ keys: [], rotation_alerts: [],
      key_rotation: { alert_days: [90, 30, 7], overlap_days: 30, freeze_new_on_expiry: true },
      key_provider: { imposed: false, by_purpose: {} },
      verifiable_credential: { external_consumer_enabled: false, issuer_did: '', status_path: '/trust/vc/verify' },
      oauth_service: { enabled: false, token_ttl_seconds: 3600, default_quota_per_minute: 60 },
      activation_secrets: { key_provider: false, verifiable_credential: false, excel_signing: false, vendor_keys: false, seal_vault: false },
      seal_vault: { configured: false, unlocked: false, fingerprint: null, file_key_source: 'none' } }); }),
  http.post(`${B}/trust/settings`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ok: true }); }),
  http.post(`${B}/trust/key-provider/test`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ok: true, detail: 'mock' }); }),
  http.post(`${B}/trust/keys`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ok: true }); }),
  http.post(`${B}/trust/keys/rotate`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ok: true }); }),
  http.post(`${B}/trust/keys/revoke`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ok: true }); }),
  http.post(`${B}/trust/oauth/clients`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ok: true }); }),
  http.post(`${B}/trust/oauth/clients/revoke`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ok: true }); }),
  http.post(`${B}/trust/oauth/test`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ok: true, detail: 'mock' }); }),
  http.post(`${B}/trust/oauth/token`, () => problem(422, 'oauth_disabled', 'OAuth service is disabled')),
  http.post(`${B}/trust/seal/setup`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ configured: true, unlocked: true, fingerprint: 'mock' }); }),
  http.post(`${B}/trust/seal/unlock`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ configured: true, unlocked: true, fingerprint: 'mock' }); }),
  http.post(`${B}/trust/seal/lock`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ configured: true, unlocked: false }); }),
  http.post(`${B}/trust/secrets/wipe`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ok: true }); }),
  http.post(`${B}/trust/vc/issue`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ok: true }); }),
  http.post(`${B}/trust/vc/verify`, () => HttpResponse.json({ valid: false, reason: 'mock' })),
  http.post(`${B}/trust/vc/test`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ok: true, detail: 'mock' }); }),
  http.post(`${B}/trust/devices/revoke`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ok: true }); }),
  http.post(`${B}/trust/devices/wipe-report`, () => HttpResponse.json({ ok: true })),

  http.get(`${B}/sales-readiness/protection`, () => { const g = guard(); if (g) return g;
    const s = SR() as ReturnType<typeof SR> & { protSettings?: Record<string, unknown>; protEvents?: Record<string, unknown>[]; protLicense?: Record<string, unknown> };
    s.protSettings ??= { enabled: true, require_signed_license: true, enforce_seats: true, enforce_modules: true,
      enforce_expiry: true, warn_days: 30, notify_on_reject: true, notify_on_gate: true, notify_on_import: true,
      notify_license_expiry: true, integrity_status: 'unknown', integrity_detail: '', integrity_checked_at: null };
    return HttpResponse.json({ settings: s.protSettings, installed_version: '0.15.9965', installed_at: '2026-12-11T00:00:00.000Z',
      update_trust: { require_signed_updates: true, trusted_key_fingerprint: '', allow_downgrade: false, notify_on_reject: true, key_rotation_note: '' },
      vendor_key_installed: false, vendor_key_fingerprint: null,
      license: s.protLicense ?? { status: 'not_activated', signed: false, license_id: null, issued_to: null, edition: null,
        seat_limit: null, seats_used: 1, seats_remaining: null, modules: [], expires_at: null, grace_days: 30,
        grace_ends_at: null, verified_at: null, signing_key_fingerprint: null, signature_fingerprint_prefix: null, warnings: [] },
      integrity: { status: String(s.protSettings.integrity_status ?? 'unknown'), detail: String(s.protSettings.integrity_detail ?? ''),
        checked_at: null, source: 'settings' },
      events: s.protEvents ?? [] }); }),
  http.get(`${B}/sales-readiness/protection/settings`, () => { const g = guard(); if (g) return g;
    const s = SR() as ReturnType<typeof SR> & { protSettings?: Record<string, unknown>; protVersion?: number };
    s.protSettings ??= { enabled: true, require_signed_license: true, enforce_seats: true, enforce_modules: true,
      enforce_expiry: true, warn_days: 30, notify_on_reject: true, notify_on_gate: true, notify_on_import: true,
      notify_license_expiry: true, integrity_status: 'unknown', integrity_detail: '', integrity_checked_at: null };
    return HttpResponse.json({ settings: s.protSettings, version: s.protVersion ?? 1 }); }),
  http.put(`${B}/sales-readiness/protection/settings`, async ({ request }) => { const g = needAdmin(); if (g) return g;
    const b = await body<{ settings?: Record<string, unknown>; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR() as ReturnType<typeof SR> & { protSettings?: Record<string, unknown>; protVersion?: number; protEvents?: Record<string, unknown>[] };
    s.protSettings = b.settings ?? {}; s.protVersion = (s.protVersion ?? 1) + 1;
    (s.protEvents ??= []).unshift({ id: `prot-${s.protVersion}`, kind: 'settings_changed', detail: 'Protection settings changed',
      fingerprint_prefix: null, actor_id: null, created_at: new Date().toISOString() });
    return HttpResponse.json({ settings: s.protSettings, version: s.protVersion }); }),
  http.post(`${B}/sales-readiness/license/import-signed`, async ({ request }) => { const g = needAdmin(); if (g) return g;
    const b = await body<{ document?: { payload?: Record<string, unknown>; signature?: string }; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = SR() as ReturnType<typeof SR> & { protEvents?: Record<string, unknown>[]; protLicense?: Record<string, unknown> };
    if (!b.document?.payload || !b.document?.signature) {
      (s.protEvents ??= []).unshift({ id: `prot-rej-${Date.now()}`, kind: 'license_rejected',
        detail: 'Unsigned licenses are refused', fingerprint_prefix: null, actor_id: null, created_at: new Date().toISOString() });
      return problem(422, 'validation_failed', 'Unsigned licenses are refused');
    }
    const pl = b.document.payload;
    s.protLicense = { status: 'active', signed: true, license_id: pl.license_id ?? null, issued_to: pl.issued_to ?? null,
      edition: pl.edition ?? null, seat_limit: pl.seat_limit ?? null, seats_used: 1,
      seats_remaining: typeof pl.seat_limit === 'number' ? Math.max(pl.seat_limit - 1, 0) : null,
      modules: pl.modules ?? [], expires_at: pl.expires_at ?? null, grace_days: pl.grace_days ?? 30,
      grace_ends_at: null, verified_at: new Date().toISOString(), signing_key_fingerprint: null,
      signature_fingerprint_prefix: null, warnings: [] };
    (s.protEvents ??= []).unshift({ id: `prot-imp-${Date.now()}`, kind: 'license_imported',
      detail: `Signed license ${String(pl.license_id ?? '')} imported`, fingerprint_prefix: null, actor_id: null,
      created_at: new Date().toISOString() });
    return HttpResponse.json({ license: s.protLicense, already_imported: false }); }),
  // ------------------------------------------------------------------ PMO bundle J-2 (contracts 0.15.9670-0.15.9677): the path and automation
  http.get(`${B}/settings/pmo-path`, () => { const g = needAdmin(); if (g) return g; const j = PP().settings; return HttpResponse.json(j, tag(j.version)); }),
  http.put(`${B}/settings/pmo-path`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown> & { reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const s = PP().settings; const p = ver(request, s.version); if (p) return p;
    const merge = (base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> => {
      const out = { ...base };
      for (const [k, v] of Object.entries(patch)) {
        if (v !== null && typeof v === 'object' && !Array.isArray(v) && base[k] !== null && typeof base[k] === 'object' && !Array.isArray(base[k])) out[k] = merge(base[k] as Record<string, unknown>, v as Record<string, unknown>);
        else out[k] = v;
      }
      return out;
    };
    const { reason, ...patch } = b;
    void reason;
    const next = merge(s as unknown as Record<string, unknown>, patch) as unknown as typeof s;
    next.version = s.version + 1;
    (PP() as { settings: typeof s }).settings = next;
    return HttpResponse.json({ settings: next, version: next.version }, tag(next.version));
  }),
  http.get(`${B}/pmo/path/metrics`, () => { const g = guard(); if (g) return g; return HttpResponse.json(PP().metrics); }),
  // ISDP-01 rollout plan (9799): off by default in the mock, like the real settings document.
  http.get(`${B}/settings/rollout-plan`, () => { const g = guard(); if (g) return g;
    return HttpResponse.json({ settings: { enabled: false,
      import: { max_lines: 5000, require_source_hash: true, allow_unmatched_sites: false, duplicate_policy: 'reject' },
      generation: { create_task_instances: true, create_wbs_nodes: true, require_wbs_enabled: true,
        update_planned_dates: true, never_touch_done: true, hide_removed_lines: false },
      approval: { require_approval: true, separation_of_duties: true, ai_draft_requires_human: true },
      notifications: { notify_on_preview: true, notify_on_approved: true, notify_on_applied: true,
        notify_project_members: true, notify_system_admins: true },
      ai: { enabled: false, draft_only: true }, dashboard: { show_in_pmo: true },
      retention: { keep_versions: 20 } }, version: 1, updated_at: null }, tag(1)); }),
  http.put(`${B}/settings/rollout-plan`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown> & { reason?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const { reason, ...patch } = b; void reason;
    return HttpResponse.json({ settings: patch, version: 2 }, tag(2));
  }),
  http.get(`${B}/pmo/rollout-plans`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ items: [] }); }),
  http.get(`${B}/pmo/rollout-plans/metrics`, () => { const g = guard(); if (g) return g;
    return HttpResponse.json({ plans_by_status: {}, lines: 0, generated_tasks: 0, generated_wbs_nodes: 0, error_lines: 0 }); }),
  http.get(`${B}/pmo/ticks`, () => { const g = guard(); if (g) return g; return HttpResponse.json(ppTicks()); }),
  http.get(`${B}/pmo/portfolio-reviews`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ reviews: PP().reviews }); }),
  http.post(`${B}/pmo/portfolio-reviews/:id/decide`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const body = await request.json() as { outcome: string; rationale: string; conditions?: string | null };
    const r = PP().reviews.find((x) => x.id === params.id);
    if (!r) return HttpResponse.json({ error: "not_found" }, { status: 404 });
    if (r.status === "decided") return HttpResponse.json({ error: "already_decided" }, { status: 422 });
    r.status = "decided"; r.outcome = body.outcome; r.rationale = body.rationale;
    r.conditions = body.conditions ?? null; r.decided_at = new Date().toISOString();
    return HttpResponse.json(r);
  }),
  http.post(`${B}/pmo/ticks/run-all`, async () => {
    const g = needAdmin(); if (g) return g;
    const ran = PP().ticks.filter((t) => t.enabled);
    for (const t of ran) { t.last_run_at = new Date().toISOString(); t.last_result = { ran: 1 }; }
    return HttpResponse.json({ date: TODAY, ran: ran.length, done: ran.length, skipped: 0, errors: 0, ticks: ran.map((t) => ({ tick: t.code, status: 'done', result: { ran: 1 } })) });
  }),
  http.post(`${B}/pmo/ticks/:code/run`, async ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const t = PP().ticks.find((x) => x.code === params.code);
    if (!t) return problem(422, 'validation_failed', 'Unknown tick');
    if (!t.enabled) return HttpResponse.json({ tick: t.code, status: 'skipped', reason: 'tick_disabled' });
    t.last_run_at = new Date().toISOString(); t.last_result = { ran: 1 };
    return HttpResponse.json({ tick: t.code, status: 'done', result: { ran: 1 } });
  }),
  http.post(`${B}/pmo/ticks/:code/enable`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; enabled?: boolean }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const t = PP().ticks.find((x) => x.code === params.code);
    if (!t) return problem(422, 'validation_failed', 'Unknown tick');
    if (typeof b.enabled !== 'boolean') return fields({ path: '/enabled', code: 'required' });
    t.enabled = b.enabled;
    return HttpResponse.json({ code: t.code, enabled: t.enabled });
  }),
  http.get(`${B}/pmo/automation/kinds`, () => { const g = guard(); if (g) return g; return HttpResponse.json(ppKinds()); }),
  http.get(`${B}/pmo/automation/flows`, () => { const g = guard(); if (g) return g; return HttpResponse.json(ppFlows()); }),
  http.post(`${B}/pmo/automation/flows`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; kind?: string; code?: string; name_en?: string; name_ar?: string; actions?: Record<string, unknown>[] }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    if (b.kind !== 'gate_decided' && b.kind !== 'demand_accepted') return fields({ path: '/kind', code: 'invalid' });
    if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(b.code ?? '')) return fields({ path: '/code', code: 'invalid' });
    if (PP().flows.some((f) => f.code === b.code)) return problem(409, 'duplicate', 'A flow with this code exists.');
    if (!Array.isArray(b.actions) || b.actions.length < 1 || b.actions.length > 10) return fields({ path: '/actions', code: 'invalid' });
    const row: PmoPathFlowRow = { id: crypto.randomUUID(), code: b.code!, name_en: b.name_en ?? '', name_ar: b.name_ar ?? '', kind: b.kind, trigger: { kind: 'pmo_event', event: b.kind }, actions: b.actions, enabled: false, version: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    PP().flows.push(row);
    PP().metrics.automation_flows = PP().flows.length;
    return HttpResponse.json(row, { status: 201 });
  }),
  http.post(`${B}/pmo/automation/flows/:id/enable`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; enabled?: boolean }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const f = PP().flows.find((x) => x.id === params.id);
    if (!f) return problem(404, 'not_found', 'No such flow.');
    if (typeof b.enabled !== 'boolean') return fields({ path: '/enabled', code: 'required' });
    f.enabled = b.enabled; f.version += 1; f.updated_at = new Date().toISOString();
    PP().metrics.automation_flows_enabled = PP().flows.filter((x) => x.enabled).length;
    return HttpResponse.json({ id: f.id, code: f.code, enabled: f.enabled, version: f.version });
  }),
  http.post(`${B}/pmo/automation/emit`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ kind?: string; subject?: Record<string, unknown> }>(request);
    if (b.kind !== 'gate_decided' && b.kind !== 'demand_accepted') return fields({ path: '/kind', code: 'invalid' });
    const enabled = PP().flows.filter((f) => f.enabled && f.kind === b.kind);
    const fired = enabled.length > 0 ? enabled.length : 0;
    PP().metrics.automation_fires += fired;
    return HttpResponse.json({ kind: b.kind, flows: enabled.length, fired, notified: fired, errors: [] });
  }),
  http.get(`${B}/pmo/governance/types`, () => { const g = guard(); if (g) return g; return HttpResponse.json(ppGovernance()); }),
  http.get(`${B}/pmo/approval-areas`, () => { const g = guard(); if (g) return g; return HttpResponse.json(ppAreas()); }),
  http.get(`${B}/pmo/settlements`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settlements: PP().settlements }); }),
  http.post(`${B}/pmo/settlements/:id/settle`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; amount?: number; currency?: string }>(request);
    const r = reasonErr(b.reason); if (r) return r;
    const s = PP().settlements.find((x) => x.id === params.id);
    if (!s) return problem(404, 'not_found', 'No such settlement.');
    if (s.status !== 'pending') return fields({ path: '/status', code: 'invalid' });
    if (typeof b.amount !== 'number' || b.amount <= 0) return fields({ path: '/amount', code: 'invalid' });
    if (!/^[A-Z]{3}$/.test(b.currency ?? '')) return fields({ path: '/currency', code: 'invalid' });
    s.status = 'settled'; s.amount = b.amount; s.currency = b.currency!; s.settled_at = new Date().toISOString(); s.version += 1;
    PP().metrics.settlements_by_status = { ...PP().metrics.settlements_by_status, pending: (PP().metrics.settlements_by_status.pending ?? 1) - 1, settled: (PP().metrics.settlements_by_status.settled ?? 0) + 1 };
    return HttpResponse.json({ id: s.id, allocation_id: s.allocation_id, status: 'settled', amount: s.amount, currency: s.currency });
  }),
  http.get(`${B}/pmo/gate-due`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ dues: PP().dues, late_threshold_days: PP().settings.gates.late_threshold_days }); }),
  http.get(`${B}/pmo/reconciliation-runs`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ runs: PP().recRuns }); }),
  // ------------------------------------------------------------------ PMO features (bundle J-4, contracts 0.15.9690-0.15.9699)
  http.get(`${B}/settings/pmo-features`, () => { const g = guard(); if (g) return g; return HttpResponse.json(PF().settings); }),
  http.put(`${B}/settings/pmo-features`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ reason?: string; version?: number; programmes?: object; dependencies?: object; change_control?: object; monte_carlo?: object; optimization?: object; capacity?: object; ai?: object; stakeholders?: object; audit?: object; roadmap?: object; lessons?: object; benefits?: object; comments?: object; documents?: object; portal?: object }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    const s = PF();
    if (typeof b.version === 'number' && b.version !== s.settings.version) return problem(412, 'precondition_failed', 'The settings changed since you loaded them');
    for (const sec of ['programmes', 'dependencies', 'change_control', 'monte_carlo', 'optimization', 'capacity', 'ai', 'stakeholders', 'audit', 'roadmap', 'lessons', 'benefits', 'comments', 'documents', 'portal'] as const) {
      if (b[sec]) (s.settings as unknown as Record<string, object>)[sec] = { ...(s.settings as unknown as Record<string, object>)[sec], ...(b[sec] as object) };
    }
    s.settings.version += 1;
    s.settings.updated_at = new Date().toISOString();
    return HttpResponse.json(s.settings);
  }),
  http.get(`${B}/pmo-features/governance/settings`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ settings: { enabled: false, currency: 'USD', discount_rate_pct: 8, hurdle_rate_pct: 10, require_red_narrative: true, red_narrative_min_chars: 80, tolerance_defaults: { cost_pct: 10, schedule_days: 10, scope_pct: 5, benefit_pct: 10, risk_exposure_pct: 15 }, escalation_roles: ['sponsor', 'programme_manager', 'pmo_lead'] }, version: 1, updated_at: null }); }),
  http.put(`${B}/pmo-features/governance/settings`, async ({ request }) => { const g = needAdmin(); if (g) return g; const b = await body<{ settings?: object; reason?: string; version?: number }>(request); if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required'); return HttpResponse.json({ settings: b.settings, version: (b.version ?? 1) + 1, updated_at: new Date().toISOString() }); }),
  http.get(`${B}/pmo-features/plc-change/settings`, () => { const g = guard(); if (g) return g; const cc = PF().settings.change_control; return HttpResponse.json({ items: ['PLC-072', 'PLC-073'], settings: { plc_change_enabled: cc.plc_change_enabled, plc_kill_switch: cc.plc_kill_switch, plc_require_all_impacts: true, plc_new_baseline_on_approval: true, plc_retain_previous_baseline: true, plc_requester_cannot_approve: true, plc_mandatory_gate_feasibility: true, plc_feasibility_evidence_required: true, plc_updated_rationale_required: true, plc_stop_blocks_gate: true } }); }),
  http.post(`${B}/pmo-features/plc-change/assess`, async ({ request }) => { const g = guard(); if (g) return g; const cc = PF().settings.change_control; if (!cc.plc_change_enabled || cc.plc_kill_switch) return problem(422, 'validation_failed', 'PLC change/feasibility assessment is disabled in the stored settings (PLC-072/073)'); const b = await body<{ approved?: boolean; current_baseline_version?: number; gate_mandatory?: boolean; review?: { verdict?: string } | null }>(request); if (b.gate_mandatory && !b.review) return problem(422, 'validation_failed', 'feasibility is re-reviewed at every mandatory gate before it proceeds (PLC-073)'); return HttpResponse.json({ items: ['PLC-072', 'PLC-073'], changeAssessed: true, newBaselineVersion: b.approved ? (b.current_baseline_version ?? 1) + 1 : null, previousBaselineVersion: b.current_baseline_version ?? 1, feasibilityVerdict: b.review?.verdict ?? null, gateMayProceed: b.review?.verdict !== 'stop', writes: false }); }),
  http.get(`${B}/pmo-features/refs`, () => { const g = guard(); if (g) return g; return HttpResponse.json({ dependencies: PF().refs }); }),
  http.get(`${B}/pmo-features/programmes`, () => { const g = guard(); if (g) return g; const s = PF(); return HttpResponse.json({ programmes: s.programmes, total: s.programmes.length }); }),
  http.post(`${B}/pmo-features/programmes`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ portfolio_id?: string; code?: string; name_en?: string; name_ar?: string | null; reason?: string }>(request);
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason of at least 3 characters is required');
    if (!b.portfolio_id || !(b.code ?? '').trim() || !(b.name_en ?? '').trim()) return problem(422, 'validation_failed', 'Portfolio, code and name are required');
    const s = PF();
    const row = { id: crypto.randomUUID(), portfolio_id: b.portfolio_id, code: (b.code ?? '').trim(), name_en: (b.name_en ?? '').trim(), name_ar: b.name_ar ?? null, status: 'draft', project_count: 0, created_at: new Date().toISOString() };
    s.programmes.push(row);
    return HttpResponse.json(row, { status: 201 });
  }),

];

import { SEC_LOG } from './settingsData';
const SEC_LOG_LEN = () => SEC_LOG.length;
const LINK_TRIGGERS: { id: string; register_key: string; field_code: string; source_field: string; target_field: string; enabled: boolean; rev: number }[] = [];
const LINK_PROPOSALS: { id: string; status: 'open' | 'applied' | 'dismissed'; target_register: string; target_record: string; target_version: number; target_code: string | null; target_field: string; before: string | null; after: string; created_at: string; closed_at: string | null; new_record: string | null }[] = [
  { id: '00000000-0000-4000-8000-00000000b001', status: 'open', target_register: 'procurement', target_record: '00000000-0000-4000-8000-00000000a001', target_version: 1, target_code: 'PO-001', target_field: 'delivery_date', before: '2031-01-01', after: '2031-02-01', created_at: '2031-01-15T08:00:00Z', closed_at: null, new_record: null },
  { id: '00000000-0000-4000-8000-00000000b002', status: 'open', target_register: 'procurement', target_record: '00000000-0000-4000-8000-00000000a002', target_version: 1, target_code: 'PO-002', target_field: 'delivery_date', before: null, after: '2031-03-01', created_at: '2031-01-15T08:00:00Z', closed_at: null, new_record: null },
];
// Backup and storage-driver handlers, appended to the settings handlers.
settingsHandlers.push(
  // ------------------------------------------------------------------ file storage driver (P15 gap #13, migration 9637)
  http.get(`${B}/settings/storage-driver`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(sdStatus); }),
  http.get(`${B}/settings/storage-driver/requests`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const status = new URL(request.url).searchParams.get('status');
    return HttpResponse.json(sdRequests.filter((r) => !status || r.status === status));
  }),
  http.post(`${B}/settings/storage-driver/requests`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(typeof b.reason === 'string' ? b.reason : undefined); if (r) return r;
    const errs = sdTargetErrs(b); if (errs.length) return fields(...errs);
    if (sdRequests.some((x) => x.status === 'pending')) return fields({ path: '/driver', code: 'invalid' });
    const v = viewer()!;
    const row: SdReq = { id: `sd-req-${++sdSeq}`, requested_driver: b.driver as 'local' | 's3',
      endpoint: typeof b.endpoint === 'string' && b.endpoint.trim() !== '' ? b.endpoint.trim() : null,
      bucket: typeof b.bucket === 'string' && b.bucket.trim() !== '' ? b.bucket.trim() : null,
      region: typeof b.region === 'string' && b.region.trim() !== '' ? b.region.trim() : null,
      local_dir: typeof b.local_dir === 'string' && b.local_dir.trim() !== '' ? b.local_dir.trim() : null,
      reason: (b.reason as string).trim(), status: 'pending', created_at: new Date().toISOString(),
      requested_by: uid(v.employee_id ?? '9999'), requester_name: v.name,
      decided_by: null, decider_name: null, decided_at: null, decision_reason: null,
      applied_by: null, applier_name: null, applied_at: null, row_version: 1 };
    sdRequests.unshift(row);
    return HttpResponse.json({ id: row.id }, { status: 201 });
  }),
  http.post(`${B}/settings/storage-driver/requests/:id/withdraw`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const row = sdRequests.find((x) => x.id === String(params.id));
    if (!row) return problem(404, 'not_found', 'The request does not exist.');
    if (row.status !== 'pending') return problem(409, 'invalid_transition', 'Only a pending request can be withdrawn.');
    const b = await body<{ reason?: string }>(request);
    if (typeof b.reason === 'string' && b.reason.trim() !== '') { const r = reasonErr(b.reason); if (r) return r; row.decision_reason = b.reason.trim(); }
    const v = viewer()!;
    row.status = 'withdrawn'; row.decided_by = uid(v.employee_id ?? '9999'); row.decider_name = v.name; row.decided_at = new Date().toISOString(); row.row_version += 1;
    return HttpResponse.json({ ok: true });
  }),
  http.post(`${B}/settings/storage-driver/requests/:id/mark-applied`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const row = sdRequests.find((x) => x.id === String(params.id));
    if (!row) return problem(404, 'not_found', 'The request does not exist.');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const p = ver(request, row.row_version); if (p) return p;
    const v = viewer()!;
    if (row.requested_by === uid(v.employee_id ?? '9999')) return problem(409, 'invalid_transition', 'The requester may not mark an own request applied.');
    if (row.status !== 'pending') return problem(409, 'invalid_transition', 'Only a pending request can be marked applied.');
    const b = await body<{ reason?: string }>(request);
    const r = reasonErr(typeof b.reason === 'string' ? b.reason : undefined); if (r) return r;
    row.status = 'applied'; row.applied_by = uid(v.employee_id ?? '9999'); row.applier_name = v.name; row.applied_at = new Date().toISOString(); row.decision_reason = (b.reason as string).trim(); row.row_version += 1;
    return HttpResponse.json({ id: row.id, status: 'applied', row_version: row.row_version }, tag(row.row_version));
  }),
  http.get(`${B}/settings/storage-protection`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(spState, tag(spState.version)); }),
  http.put(`${B}/settings/storage-protection`, async ({ request }) => { const g = needAdmin(); if (g) return g;
    const b = await body<Record<string, unknown>>(request);
    const r = reasonErr(b.reason as string | undefined); if (r) return r;
    const p = ver(request, spState.version); if (p) return p;
    const num = (k: string, lo: number, hi: number) => typeof b[k] === 'number' && Number.isInteger(b[k]) && (b[k] as number) >= lo && (b[k] as number) <= hi;
    if (!num('download_link_ttl_minutes', 1, 1440) || !num('retention_days', 0, 3650) || !num('purge_batch', 1, 1000)
      || typeof b.download_link_one_time !== 'boolean' || typeof b.auto_delete_enabled !== 'boolean') return fields({ path: '/', code: 'invalid' });
    spState = { ...spState, download_link_ttl_minutes: b.download_link_ttl_minutes as number, download_link_one_time: b.download_link_one_time,
      auto_delete_enabled: b.auto_delete_enabled, retention_days: b.retention_days as number, purge_batch: b.purge_batch as number,
      version: spState.version + 1, updated_at: new Date().toISOString() };
    return HttpResponse.json(spState, tag(spState.version)); }),
  http.get(`${B}/settings/backup`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(backupView(), tag(0)); }),
  http.get(`${B}/settings/storage`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(storageState, tag(storageState.version)); }),
  http.put(`${B}/settings/storage`, async ({ request }) => { const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    storageState = { ...storageState, enabled: b.enabled === true, endpoint: String(b.endpoint ?? ''), bucket: String(b.bucket ?? ''),
      region: String(b.region ?? 'us-east-1'), access_key: String(b.access_key ?? ''),
      has_secret: b.clear_secret === true ? false : Boolean(b.secret_key) || storageState.has_secret,
      version: storageState.version + 1, updated_at: new Date().toISOString(),
      effective: b.enabled === true ? { driver: 's3', source: 'settings', bucket: String(b.bucket ?? ''), endpoint: String(b.endpoint ?? '') }
        : { driver: 'local', source: 'local', bucket: null, endpoint: null } };
    return HttpResponse.json(storageState, tag(storageState.version)); }),
  http.post(`${B}/settings/storage/test`, () => { const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ ok: true, detail: 'Connected: the bucket answered a write, read and delete round trip.' }); }),
  http.get(`${B}/settings/backup/activation`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(backupActState, tag(backupActState.version)); }),
  http.put(`${B}/settings/backup/activation`, async ({ request }) => { const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    const pitrPresent = b.pitr_clear_s3_secret === true ? false : Boolean(b.pitr_s3_secret_key) || backupActState.pitr_has_s3_secret;
    backupActState = { ...backupActState, enabled: b.enabled === true, destination: b.destination === 's3' || b.destination === 'drive' ? String(b.destination) : 'local',
      schedule_hour: Number(b.schedule_hour ?? 2), retention_copies: Number(b.retention_copies ?? 14),
      endpoint: String(b.endpoint ?? ''), bucket: String(b.bucket ?? ''), region: String(b.region ?? 'us-east-1'),
      access_key: String(b.access_key ?? ''),
      has_secret: b.clear_secret === true ? false : Boolean(b.secret_key) || backupActState.has_secret,
      pitr_enabled: b.pitr_enabled === true, pitr_repo1: String(b.pitr_repo1 ?? ''),
      pitr_repo2: String(b.pitr_repo2 ?? ''), pitr_weekly_repo: String(b.pitr_weekly_repo ?? ''),
      pitr_monthly_repo: String(b.pitr_monthly_repo ?? ''),
      pitr_s3_access_key: String(b.pitr_s3_access_key ?? ''),
      pitr_has_s3_secret: pitrPresent,
      pitr_sftp_host_fingerprints: (b.pitr_sftp_host_fingerprints ?? {}) as Record<string, string>,
      pitr_provisioned: b.pitr_enabled === true ? { ok: true, provisioned: true } : backupActState.pitr_provisioned,
      files_enabled: b.files_enabled === true, files_repository: String(b.files_repository ?? ''),
      files_s3_access_key: String(b.files_s3_access_key ?? ''),
      files_sftp_host_fingerprint: String(b.files_sftp_host_fingerprint ?? ''),
      files_provisioned: b.files_enabled === true ? { ok: true, provisioned: true } : backupActState.files_provisioned,
      files_has_password: b.files_clear_password === true ? false : Boolean(b.files_password) || backupActState.files_has_password,
      files_has_s3_secret: b.files_clear_s3_secret === true ? false : Boolean(b.files_s3_secret_key) || backupActState.files_has_s3_secret,
      version: backupActState.version + 1, updated_at: new Date().toISOString() };
    return HttpResponse.json(backupActState, tag(backupActState.version)); }),
  http.post(`${B}/settings/backup/activation/test`, () => { const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ ok: true, detail: 'Connected: destination round trip passed and pg_dump is available.', scratch_database: { can_create: true, detail: 'The application database role may create the isolated scratch database the restore drill needs.' } }); }),
  http.post(`${B}/settings/backup/activation/run`, () => { const g = needAdmin(); if (g) return g;
    backupActState = { ...backupActState, last_run: { ok: true, at: new Date().toISOString(), destination: backupActState.destination, location: 'backups/backup-mock.dump', size_bytes: 1024, checksum: 'a'.repeat(64), reason: 'mock run' }, last_pitr_run: backupActState.pitr_enabled ? { ok: true, at: new Date().toISOString(), modes: ['full'] } : backupActState.last_pitr_run, last_files_run: backupActState.files_enabled ? { ok: true, at: new Date().toISOString(), files: 3 } : backupActState.last_files_run };
    return HttpResponse.json(backupActState.last_run); }),
  http.post(`${B}/settings/backup/restore/test`, () => { const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ ok: true, detail: 'Readable pg_dump archive with 10 entries.', entries: 10, scratch_database: { can_create: true, detail: 'The application database role may create the isolated scratch database the restore drill needs.' } }); }),
  http.post(`${B}/settings/backup/restore/run`, () => { const g = needAdmin(); if (g) return g;
    backupActState = { ...backupActState, last_restore: { ok: true, at: new Date().toISOString(), tables: 42, reason: 'mock drill', detail: 'Restored into a scratch database, counted 42 public tables, then dropped it. The live database was not touched.' } };
    return HttpResponse.json(backupActState.last_restore); }),
  http.post(`${B}/settings/backup/restore/live`, () => { const g = needAdmin(); if (g) return g;
    backupActState = { ...backupActState, last_restore: { ok: true, live: true, at: new Date().toISOString(), safety_dump: 'backups/pre-live-restore-mock.dump', reason: 'mock live restore', detail: 'Live database restored from the uploaded archive; the pre-restore safety dump is kept at backups/pre-live-restore-mock.dump.' } };
    return HttpResponse.json(backupActState.last_restore); }),
  http.get(`${B}/settings/backup/archiving`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: archiveState }); }),
  http.put(`${B}/settings/backup/archiving/:domain`, async ({ request, params }) => { const g = needAdmin(); if (g) return g;
    const row = archiveState.find((r) => r.domain === String(params.domain)); if (!row) return problem(404, 'not_found', 'Unknown domain');
    const p = ver(request, row.version); if (p) return p;
    const b = (await request.json()) as Record<string, unknown>;
    Object.assign(row, { enabled: b.enabled === true, retention_days: Number(b.retention_days ?? row.retention_days),
      archive_before_delete: b.archive_before_delete !== false, legal_hold: b.legal_hold === true,
      schedule_enabled: b.schedule_enabled === true, schedule_hour: Number(b.schedule_hour ?? row.schedule_hour),
      version: row.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(row, tag(row.version)); }),
  http.post(`${B}/settings/backup/archiving/:domain/test`, ({ params }) => { const g = needAdmin(); if (g) return g;
    const row = archiveState.find((r) => r.domain === String(params.domain)); if (!row) return problem(404, 'not_found', 'Unknown domain');
    return HttpResponse.json({ domain: row.domain, enabled: row.enabled, legal_hold: row.legal_hold, retention_days: row.retention_days, due: 0, dry_run: true }); }),
  http.post(`${B}/settings/backup/archiving/:domain/run`, ({ params }) => { const g = needAdmin(); if (g) return g;
    const row = archiveState.find((r) => r.domain === String(params.domain)); if (!row) return problem(404, 'not_found', 'Unknown domain');
    if (row.legal_hold) return problem(409, 'legal_hold', 'A legal hold stops archiving for this domain.');
    if (!row.enabled) return problem(409, 'invalid_transition', 'Enable the archiving policy before running it.');
    row.last_run = { domain: row.domain, archived: 0, deleted: 0, retention_days: row.retention_days, trigger: 'manual', ok: true, at: new Date().toISOString() };
    return HttpResponse.json(row.last_run); }),
  http.post(`${B}/settings/backup/archiving/:domain/reset`, ({ request, params }) => { const g = needAdmin(); if (g) return g;
    const row = archiveState.find((r) => r.domain === String(params.domain)); if (!row) return problem(404, 'not_found', 'Unknown domain');
    const p = ver(request, row.version); if (p) return p;
    Object.assign(row, { enabled: false, retention_days: row.domain === 'mail' ? 90 : 365, archive_before_delete: true,
      schedule_enabled: false, schedule_hour: 3,
      legal_hold: false, version: row.version + 1, updated_at: new Date().toISOString() });
    return HttpResponse.json(row, tag(row.version)); }),
);
const byIdSafe = (e: string) => { try { return byId(e); } catch { return null; } };
function SEC_FILTER({ ev, q, from, to, out }: { ev: string[]; q: string; from: string | null; to: string | null; out: string | null }): SecurityLogEntry[] {
  return SEC_LOG.filter((e) => (!ev.length || ev.includes(e.event)) && (!out || e.outcome === out) && (!from || e.at >= from) && (!to || e.at <= to)
    && (!q || `${e.user?.display_name ?? ''} ${e.user?.employee_id ?? ''} ${e.identifier_masked ?? ''} ${e.request_id ?? ''}`.toLowerCase().includes(q)));
}

// Client Setup migration/import + commercial checklist handlers (contract 0.15.10870), folded into the
// settings handlers file: the mocks file count only shrinks (C4-20261215-13). State is in memory.
export const clientSetupHandlers = (() => {
// MSW handlers for Client Setup (contract 0.15.10870, migration 10870): migration / import and the commercial
// checklist. Synthetic data only; both features start off, as on the server. State is kept in memory, so a test
// that enables a feature sees it enabled until the page is reloaded.

const B = `${API_BASE}/settings/client-setup`;
const isAdmin = () => viewer()?.key === 'pm';
const needAdmin = () => guard() ?? (isAdmin() ? null : problem(403, 'action_forbidden', 'Administrators only'));
const tag = (n: number) => ({ headers: { ETag: `"${n}"` } });
const now = () => new Date().toISOString();
const bad = (path: string, code: string, title = 'Validation failed') => problem(422, 'validation_failed', title, { errors: [{ path, code }] });
const noReason = (b: { reason?: string }) => ((b.reason ?? '').trim().length < 3 ? bad('/reason', 'required', 'A reason is required') : null);
const body = async <T,>(request: Request): Promise<T> => (await request.json().catch(() => ({}))) as T;
const stale = (request: Request, version: number) => {
  const h = request.headers.get('If-Match');
  if (!h) return problem(428, 'precondition_required', 'If-Match is required');
  return Number(h.replace(/"/g, '')) === version ? null : problem(412, 'precondition_failed', 'The setting changed; reload and retry');
};

// ---------------------------------------------------------------- migration / import
const importSettings = {
  enabled: false, allowed_entities: ['sites', 'users', 'companies', 'document_types'], max_rows: 5000, max_file_mb: 10,
  duplicate_policy: 'skip', allow_update_existing: false, require_reason: true, allow_undo: true,
  default_region_code: null as string | null, notify_on_complete: false, version: 1,
  updated_at: null as string | null, updated_by: null as { id: string; display_name: string } | null,
};
const importView = () => ({ ...importSettings, can_edit: isAdmin() });
const FIELDS: Record<string, { natural_key: string; fields: { code: string; required: boolean; type: string }[] }> = {
  sites: { natural_key: 'site_code', fields: [['site_code', 1, 'text'], ['name', 1, 'text'], ['name_ar', 0, 'text'], ['region_code', 0, 'text'], ['address', 0, 'text'], ['latitude', 0, 'number'], ['longitude', 0, 'number'], ['site_type', 0, 'text'], ['project_phase', 0, 'text'], ['is_active', 0, 'boolean']].map(([code, required, type]) => ({ code: code as string, required: !!required, type: type as string })) },
  users: { natural_key: 'email', fields: [['email', 1, 'text'], ['display_name', 1, 'text'], ['phone', 0, 'text'], ['locale', 0, 'text'], ['employee_id', 0, 'text']].map(([code, required, type]) => ({ code: code as string, required: !!required, type: type as string })) },
  companies: { natural_key: 'name', fields: [['name', 1, 'text'], ['type', 0, 'text'], ['company_type', 0, 'text'], ['contract_ref', 0, 'text'], ['contract_start', 0, 'date'], ['contract_end', 0, 'date'], ['is_active', 0, 'boolean']].map(([code, required, type]) => ({ code: code as string, required: !!required, type: type as string })) },
  document_types: { natural_key: 'code', fields: [['code', 1, 'text'], ['name_en', 1, 'text'], ['name_ar', 0, 'text'], ['kind', 0, 'text'], ['is_mandatory', 0, 'boolean'], ['has_expiry', 0, 'boolean'], ['is_active', 0, 'boolean']].map(([code, required, type]) => ({ code: code as string, required: !!required, type: type as string })) },
};
interface MockRow { row_no: number; source_key: string | null; action: string; status: string; errors: string[]; mapped: Record<string, unknown>; target_id: string | null }
interface MockRun {
  id: string; entity: string; source_name: string; file_name: string; format: string; status: string;
  mapping: Record<string, string>; counts: { total: number; create: number; update: number; skip: number; error: number };
  rows: MockRow[]; row_total: number; version: number; created_at: string; created_by: null;
}
const runs: MockRun[] = [];
let runSeq = 0;
const runSummary = (r: MockRun) => ({ ...r, rows: undefined });

function parseRows(format: string, text: string): Record<string, string>[] {
  if (format === 'json') {
    const parsed: unknown = JSON.parse(text || '[]');
    const list = Array.isArray(parsed) ? parsed : ((parsed as { rows?: unknown[] }).rows ?? []);
    return list.map((x) => Object.fromEntries(Object.entries(x as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')])));
  }
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const split = (l: string) => l.split(format === 'tsv' ? '\t' : ',').map((c) => c.trim().replace(/^"|"$/g, ''));
  const head = split(lines[0]);
  return lines.slice(1).map((l) => Object.fromEntries(split(l).map((v, i) => [head[i] ?? `col_${i}`, v])));
}

// ---------------------------------------------------------------- commercial checklist
const checklistSettings = {
  enabled: false, require_owner: false, require_evidence: false, notify_overdue: false, overdue_grace_days: 0,
  allow_custom_steps: true, version: 1, updated_at: null as string | null,
  updated_by: null as { id: string; display_name: string } | null,
};
const checklistView = () => ({ ...checklistSettings, can_edit: isAdmin() });
const DEFAULT_STEPS: [string, string, string][] = [
  ['installation', 'Installation', 'التركيب'], ['branding', 'Branding', 'الهوية البصرية'], ['trial', 'Trial', 'الفترة التجريبية'],
  ['users', 'Users', 'المستخدمون'], ['permissions', 'Permissions', 'الصلاحيات'], ['data_import', 'Data import', 'استيراد البيانات'],
  ['documents', 'Documents', 'المستندات'], ['training', 'Training', 'التدريب'], ['go_live', 'Go-live', 'بدء التشغيل'],
];
interface MockItem {
  id: string; step_key: string; title_en: string; title_ar: string; description_en: string | null; description_ar: string | null;
  sort_order: number; status: string; owner_id: string | null; owner_name: string | null; due_date: string | null;
  completed_at: string | null; completed_by: null; evidence_link: string | null; notes: string | null;
  verify: { state: string; detail: string | null }; version: number; updated_at: string;
}
let itemSeq = 0;
const seedItem = ([step_key, title_en, title_ar]: [string, string, string], sort_order: number): MockItem => ({
  id: `00000000-0000-4000-8000-${String(++itemSeq).padStart(12, '0')}`, step_key, title_en, title_ar,
  description_en: null, description_ar: null, sort_order, status: 'pending', owner_id: null, owner_name: null,
  due_date: null, completed_at: null, completed_by: null, evidence_link: null, notes: null,
  verify: { state: step_key === 'training' || step_key === 'go_live' ? 'manual' : 'not_verified', detail: null },
  version: 1, updated_at: now(),
});
const items: MockItem[] = DEFAULT_STEPS.map((s, i) => seedItem(s, (i + 1) * 10));
const checklistBody = () => {
  const total = items.length;
  const done = items.filter((i) => i.status === 'done' || i.status === 'not_applicable').length;
  return {
    items: [...items].sort((a, b) => a.sort_order - b.sort_order),
    summary: {
      total, done, blocked: items.filter((i) => i.status === 'blocked').length,
      overdue: items.filter((i) => i.due_date && i.due_date < now().slice(0, 10) && i.status !== 'done' && i.status !== 'not_applicable').length,
      percent: total ? Math.round((done / total) * 100) : 0,
    },
  };
};

const handlers = [
  // ---- migration / import settings and catalogue
  http.get(`${B}/migration-import`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(importView(), tag(importSettings.version)); }),
  http.put(`${B}/migration-import`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = stale(request, importSettings.version); if (p) return p;
    const b = await body<Record<string, unknown> & { reason?: string }>(request);
    const r = noReason(b); if (r) return r;
    Object.assign(importSettings, {
      enabled: !!b.enabled, allowed_entities: b.allowed_entities ?? importSettings.allowed_entities,
      max_rows: Number(b.max_rows ?? importSettings.max_rows), max_file_mb: Number(b.max_file_mb ?? importSettings.max_file_mb),
      duplicate_policy: b.duplicate_policy ?? importSettings.duplicate_policy,
      allow_update_existing: !!b.allow_update_existing, require_reason: !!b.require_reason, allow_undo: !!b.allow_undo,
      default_region_code: (b.default_region_code as string | null) ?? null, notify_on_complete: !!b.notify_on_complete,
      version: importSettings.version + 1, updated_at: now(),
    });
    return HttpResponse.json(importView(), tag(importSettings.version));
  }),
  http.get(`${B}/migration-import/entities`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json({ items: Object.entries(FIELDS).map(([entity, d]) => ({ entity, ...d })) });
  }),
  // ---- import runs: preview, list, read, apply, undo, report
  http.post(`${B}/migration-import/runs`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ entity: string; source_name: string; file_name: string; format: string; content_text?: string; mapping: Record<string, string>; reason?: string }>(request);
    const r = noReason(b); if (r) return r;
    if (!importSettings.enabled) return problem(422, 'feature_disabled', 'Migration / import is off');
    if (!importSettings.allowed_entities.includes(b.entity)) return problem(403, 'action_forbidden', 'This data type is not allowed');
    const def = FIELDS[b.entity];
    if (!def) return bad('/entity', 'invalid');
    const source = b.format === 'xlsx' ? [] : parseRows(b.format, b.content_text ?? '');
    const rows: MockRow[] = source.map((src, i) => {
      const mapped = Object.fromEntries(Object.entries(b.mapping ?? {}).map(([target, col]) => [target, src[col] ?? '']));
      const errors = def.fields.filter((f) => f.required && !String(mapped[f.code] ?? '').trim()).map((f) => `${f.code} is required`);
      return {
        row_no: i + 1, source_key: String(mapped[def.natural_key] ?? '') || null,
        action: errors.length ? 'error' : 'create', status: errors.length ? 'error' : 'pending',
        errors, mapped, target_id: null,
      };
    });
    const counts = { total: rows.length, create: rows.filter((x) => x.action === 'create').length, update: 0, skip: 0, error: rows.filter((x) => x.action === 'error').length };
    const run: MockRun = {
      id: `00000000-0000-4000-8000-${String(++runSeq).padStart(12, '0')}`, entity: b.entity, source_name: b.source_name,
      file_name: b.file_name, format: b.format, status: 'previewed', mapping: b.mapping ?? {}, counts, rows,
      row_total: rows.length, version: 1, created_at: now(), created_by: null,
    };
    runs.unshift(run);
    return HttpResponse.json(run, { status: 201, ...tag(run.version) });
  }),
  http.get(`${B}/migration-import/runs`, ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const q = new URL(request.url).searchParams;
    const limit = Number(q.get('limit') ?? 20), offset = Number(q.get('offset') ?? 0);
    return HttpResponse.json({ items: runs.slice(offset, offset + limit).map(runSummary), total: runs.length });
  }),
  http.get(`${B}/migration-import/runs/:id/report.csv`, ({ params }) => {
    const g = needAdmin(); if (g) return g;
    const run = runs.find((x) => x.id === params.id);
    if (!run) return problem(404, 'not_found', 'Run not found');
    const csv = ['row_no,source_key,action,status,errors,target_id',
      ...run.rows.map((r) => [r.row_no, r.source_key ?? '', r.action, r.status, r.errors.join('; '), r.target_id ?? ''].join(','))].join('\n');
    return new HttpResponse(csv, { headers: { 'Content-Type': 'text/csv', 'Content-Disposition': `attachment; filename="import-report-${run.id}.csv"` } });
  }),
  http.get(`${B}/migration-import/runs/:id`, ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const run = runs.find((x) => x.id === params.id);
    if (!run) return problem(404, 'not_found', 'Run not found');
    const q = new URL(request.url).searchParams;
    const status = q.get('row_status');
    const rows = run.rows.filter((r) => !status || r.status === status)
      .slice(Number(q.get('rows_offset') ?? 0), Number(q.get('rows_offset') ?? 0) + Number(q.get('rows_limit') ?? 200));
    return HttpResponse.json({ ...run, rows }, tag(run.version));
  }),
  http.post(`${B}/migration-import/runs/:id/apply`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const run = runs.find((x) => x.id === params.id);
    if (!run) return problem(404, 'not_found', 'Run not found');
    const p = stale(request, run.version); if (p) return p;
    const r = noReason(await body<{ reason?: string }>(request)); if (r) return r;
    if (run.status !== 'previewed') return problem(409, 'invalid_transition', 'Only a previewed run can be applied');
    run.rows.forEach((row) => { if (row.status === 'pending') { row.status = 'applied'; row.target_id = `mock-${run.id.slice(-4)}-${row.row_no}`; } });
    run.status = 'applied'; run.version += 1;
    return HttpResponse.json(run, tag(run.version));
  }),
  http.post(`${B}/migration-import/runs/:id/undo`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const run = runs.find((x) => x.id === params.id);
    if (!run) return problem(404, 'not_found', 'Run not found');
    const r = noReason(await body<{ reason?: string }>(request)); if (r) return r;
    if (!importSettings.allow_undo) return problem(422, 'feature_disabled', 'Undo is off');
    if (run.status !== 'applied') return problem(409, 'invalid_transition', 'Only an applied run can be undone');
    run.rows.forEach((row) => { if (row.status === 'applied') row.status = 'undone'; });
    run.status = 'undone'; run.version += 1;
    return HttpResponse.json(run, tag(run.version));
  }),
  // ---- commercial checklist settings and steps
  http.get(`${B}/commercial-checklist`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(checklistView(), tag(checklistSettings.version)); }),
  http.put(`${B}/commercial-checklist`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const p = stale(request, checklistSettings.version); if (p) return p;
    const b = await body<Record<string, unknown> & { reason?: string }>(request);
    const r = noReason(b); if (r) return r;
    Object.assign(checklistSettings, {
      enabled: !!b.enabled, require_owner: !!b.require_owner, require_evidence: !!b.require_evidence,
      notify_overdue: !!b.notify_overdue, overdue_grace_days: Number(b.overdue_grace_days ?? 0),
      allow_custom_steps: !!b.allow_custom_steps, version: checklistSettings.version + 1, updated_at: now(),
    });
    return HttpResponse.json(checklistView(), tag(checklistSettings.version));
  }),
  http.get(`${B}/commercial-checklist/items`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json(checklistBody()); }),
  http.post(`${B}/commercial-checklist/items`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = await body<{ step_key: string; title_en: string; title_ar: string; description_en?: string | null; description_ar?: string | null; sort_order?: number; reason?: string }>(request);
    const r = noReason(b); if (r) return r;
    if (!checklistSettings.allow_custom_steps) return problem(422, 'feature_disabled', 'Custom steps are off');
    if (items.some((i) => i.step_key === b.step_key)) return bad('/step_key', 'duplicate', 'A step with this code already exists');
    const item = seedItem([b.step_key, b.title_en, b.title_ar], b.sort_order ?? (items.length + 1) * 10);
    item.description_en = b.description_en ?? null; item.description_ar = b.description_ar ?? null;
    item.verify = { state: 'manual', detail: null };
    items.push(item);
    return HttpResponse.json(item, { status: 201 });
  }),
  http.patch(`${B}/commercial-checklist/items/:id`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const item = items.find((i) => i.id === params.id);
    if (!item) return problem(404, 'not_found', 'Step not found');
    const b = await body<{ status?: string; owner_id?: string | null; due_date?: string | null; evidence_link?: string | null; notes?: string | null; reason?: string; version?: number }>(request);
    const r = noReason(b); if (r) return r;
    if (b.version !== undefined && b.version !== item.version) return problem(412, 'precondition_failed', 'The step changed; reload and retry');
    if (b.status === 'done' && checklistSettings.require_evidence && !(b.evidence_link ?? item.evidence_link)) return bad('/evidence_link', 'required', 'Evidence is required');
    if (checklistSettings.require_owner && !(b.owner_id ?? item.owner_id)) return bad('/owner_id', 'required', 'An owner is required');
    Object.assign(item, {
      status: b.status ?? item.status, owner_id: b.owner_id === undefined ? item.owner_id : b.owner_id,
      due_date: b.due_date === undefined ? item.due_date : b.due_date,
      evidence_link: b.evidence_link === undefined ? item.evidence_link : b.evidence_link,
      notes: b.notes === undefined ? item.notes : b.notes, version: item.version + 1, updated_at: now(),
      completed_at: b.status === 'done' ? now() : b.status ? null : item.completed_at,
    });
    return HttpResponse.json(item);
  }),
  http.post(`${B}/commercial-checklist/reset`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const r = noReason(await body<{ reason?: string }>(request)); if (r) return r;
    DEFAULT_STEPS.forEach((s, i) => { if (!items.some((x) => x.step_key === s[0])) items.push(seedItem(s, (i + 1) * 10)); });
    return HttpResponse.json(checklistBody());
  }),
];
  return handlers;
})();

// ISDP-08 GIS mocks (consolidated here: mocks file-count ratchet).


/** ISDP-08 (migration 12308): GIS network layer mocks — one project, one network, no sites yet. */
const overview = {
  settings: { gis_enabled: true, gis_provider: 'osm', gis_geofence_radius_m: 500 },
  projects: [{ id: null, code: 'program', name_en: 'Program', name_ar: null, status: 'active' }],
  layers: [
    { code: 'networks', name_en: 'Networks', name_ar: 'الشبكات', kind: 'networks', visible_default: true, min_zoom: 0, max_zoom: 19, opacity: 1, color: '#0f766e', sort_order: 10, is_active: true },
    { code: 'sites', name_en: 'Sites', name_ar: 'المواقع', kind: 'sites', visible_default: true, min_zoom: 0, max_zoom: 19, opacity: 1, color: '#1d4ed8', sort_order: 20, is_active: true },
    { code: 'geofence', name_en: 'Geofence', name_ar: 'السياج الجغرافي', kind: 'geofence', visible_default: true, min_zoom: 0, max_zoom: 19, opacity: 1, color: '#9333ea', sort_order: 40, is_active: true },
  ],
  networks: [],
  summary: {
    networks: 0, assigned_sites: 0, unassigned_sites: 0, sites_without_coordinates: 0,
    open_tasks: 0, late_tasks: 0, field_pending: 0, field_outside_geofence: 0,
  },
  as_of: '2026-12-15T00:00:00.000Z',
};

export const gisHandlers = [
  http.get(`${B}/gis/overview`, () => guard() ?? HttpResponse.json(overview)),
  http.post(`${B}/gis/networks`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({ id: crypto.randomUUID(), project_code: b.project_code ?? 'program', code: b.code, name_en: b.name_en, sites: [], site_count: 0 }, { status: 201 });
  }),
  http.put(`${B}/gis/networks/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({ id: params.id, ...b, sites: [], site_count: 0 });
  }),
  http.post(`${B}/gis/networks/:id/sites`, ({ params }) => guard() ?? HttpResponse.json({ id: params.id, sites: [], site_count: 0 })),
  http.delete(`${B}/gis/networks/:id/sites/:siteId`, ({ params }) => guard() ?? HttpResponse.json({ id: params.id, sites: [], site_count: 0 })),
  http.put(`${B}/gis/layers`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { layers: unknown[] };
    return HttpResponse.json(b.layers);
  }),
  http.get(`${B}/gis/route`, () => guard() ?? HttpResponse.json({
    network_id: '', provider: 'osm', start: { lat: 32.9, lon: 13.2 }, stops: [], total_m: 0,
    navigation_link: '', sites_without_coordinates: 0,
  })),
  http.post(`${B}/gis/field-collections`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({
      id: crypto.randomUUID(), client_id: b.client_id, site_id: b.site_id,
      geofence_status: 'unknown', distance_m: null, state: 'pending', replayed: false,
      created_at: new Date().toISOString(),
    }, { status: 201 });
  }),
  http.get(`${B}/gis/field-collections`, () => guard() ?? HttpResponse.json([])),
  http.post(`${B}/gis/field-collections/:id/review`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({ id: params.id, state: b.state });
  }),
  http.get(`${B}/gis/report`, ({ request }) => {
    const g = guard(); if (g) return g;
    if (new URL(request.url).searchParams.get('format') === 'csv') {
      return new HttpResponse('project_code,network_code,site_code\n', { headers: { 'Content-Type': 'text/csv' } });
    }
    return HttpResponse.json({ rows: [] });
  }),
  http.post(`${B}/gis/ai-drafts`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({
      id: crypto.randomUUID(), state: 'draft', prompt: b.prompt,
      draft: { findings: [], applied: false }, created_at: new Date().toISOString(),
    }, { status: 201 });
  }),
  http.post(`${B}/gis/ai-drafts/:id/decide`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({ id: params.id, state: b.state, draft: { applied: false } });
  }),
];
