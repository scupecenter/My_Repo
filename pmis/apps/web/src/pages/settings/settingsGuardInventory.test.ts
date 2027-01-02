import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Must-have 6 (guard inventory, taken live 2026-12-12 from the main branch): every Settings page that
// registers the unsaved-changes guard, split by whether it passes onSave. The two dirty-only pages have
// no way to save from the bar, so the Settings save bar (S2-4) shows them as "cannot be saved from here"
// instead of skipping them silently. When a page registers or unregisters, this test fails until the
// lists below and the table in docs/reference/settings-ui-coverage.md are updated with it.
const REGISTERED_WITH_ONSAVE: readonly string[] = [
  'AlertSettings.tsx', 'ApiTokens.tsx', 'ArchiveSettings.tsx', 'BiFeed.tsx', 'Calendar.tsx',
  'CapacitySettings.tsx', 'CommentThreadsSettings.tsx', 'ContractorPerfThresholds.tsx', 'ContractorRules.tsx',
  'DailyPlanSettings.tsx', 'DashboardSettings.tsx', 'DataQuality.tsx',
  'DeriveRules.tsx', 'DisplaySettings.tsx', 'DocumentMarksSettings.tsx', 'EmailIn.tsx',
  'EnginesSettings.tsx', 'FieldFormsSettings.tsx', 'FileLimitsSettings.tsx', 'FlowSettings.tsx', 'GecolOrderWarnings.tsx', 'GoalsSettings.tsx', 'GuestAccess.tsx',
  'HealthBands.tsx', 'Identity.tsx', 'Imports.tsx', 'IntegrationFramework.tsx', 'InterfaceSettings.tsx', 'KanbanWip.tsx', 'KnowledgeBaseSettings.tsx',
  'LinkFills.tsx', 'LoginPage.tsx', 'MailKinds.tsx', 'MailPolicy.tsx', 'MediaGeoSettings.tsx',
  'MediaSettings.tsx', 'MeetingCarrySettings.tsx', 'NewDeviceCode.tsx', 'Notifications.tsx',
  'OpsLimits.tsx', 'PartyTypeMap.tsx', 'Passkeys.tsx', 'PmSchedulesSettings.tsx',
  'ReadyNotifyRules.tsx', 'SchedulesSettings.tsx', 'ScopeFlags.tsx',
  'EmailChannelSettings.tsx', 'SecurityLocks.tsx', 'SecurityPages.tsx', 'SigninBlock.tsx', 'SiteHealthWeights.tsx', 'SlaE2eBounds.tsx', 'SsoSettings.tsx',  'SlaRules.tsx', 'StaffVisibility.tsx', 'SupportAccess.tsx',
  'StateKindColours.tsx', 'SystemValues.tsx', 'TaskSourceRules.tsx', 'TeamScopeMatch.tsx', 'TrainingMode.tsx',
  'SecurityLocks.tsx', 'SecurityPages.tsx', 'SigninBlock.tsx', 'SiteSignSettings.tsx', 'SlaE2eBounds.tsx',
  'SlaRules.tsx', 'StaffVisibility.tsx', 'SupportAccess.tsx',
  'SystemValues.tsx', 'TaskSourceRules.tsx', 'TeamScopeMatch.tsx', 'TrainingMode.tsx',
  'ViewLog.tsx', 'WarrantyDefaultMonths.tsx', 'WeatherSettings.tsx', 'WikiPagesSettings.tsx',
  'AiSettings.tsx',
  'ApprovalLimits.tsx',
  'CompanyScoreSettings.tsx',
  'ConnectMobileSettings.tsx',
  'DataHubSettings.tsx',
  'DuplicateRows.tsx',
  'FieldPwaSettings.tsx',
  'FinanceHubSettings.tsx',
  'MapSettings.tsx',
  'MaskedFields.tsx',
  'MultiProjectSettings.tsx',
  'PmoAdvancedSettings.tsx',
  'PmoAllocationSettings.tsx',
  'PmoBenefitsSettings.tsx',
  'PmoExportSettings.tsx',
  'PmoIntegrationSettings.tsx',
  'PmoMetricsSettings.tsx',
  'PmoReportsSettings.tsx',
  'PmoRiskSettings.tsx',
  'PmoType.tsx',
  'PoReceiptCheckSettings.tsx',
  'PortfolioSettings.tsx',
  'RegistryKeyCards.tsx', 'ReportCatalogueSettings.tsx',
  'Retention.tsx',
  'StructurePolicyCard.tsx',
  'ChannelsSettings.tsx',
  'ConnectAdvancedSettings.tsx',
  'ConnectAskSettings.tsx',
  'ConnectChannelThreadsSettings.tsx',
  'ConnectDraftsSettings.tsx',
  'ConnectExternalSettings.tsx',
  'ConnectLinkPreviewsSettings.tsx',
  'ConnectPinsSettings.tsx',
  'ConnectPresenceSettings.tsx',
  'ConnectSearchSettings.tsx',
  'MeetingsSettings.tsx',
  'MessagingSettings.tsx',
  'ReactionsSettings.tsx',
  'AskSettings.tsx',
  'StageGatesSettings.tsx', 'AutomationCentre.tsx',
  'ReportCalendarPanel.tsx',
  'ClientSetup.tsx',
  'MilestoneWeightSuggestionSettings.tsx',
  // shared shells that register the guard for the pages using them (jscpd wave 3)
  'CompanyCodeList.tsx', 'DashSwitchSettings.tsx', 'RagSettingsShell.tsx', 'VersionedSelectSetting.tsx',
  'GlobalSettings.tsx', 'LinkPolicies.tsx', 'Ownership.tsx',
];
const REGISTERED_WITHOUT_ONSAVE: readonly string[] = [
  'ExternalIntegrations.tsx',
  // dirty-only: each saves through its own dialog or button, never through the guard
  'AiWriteSettings.tsx', 'AttendanceSettings.tsx', 'ExpiryRadar.tsx', 'WarehouseLots.tsx', 'ApiPerfSettings.tsx', 'ClientErrorSettings.tsx',
  'Identities.tsx', 'Templates.tsx', 'Mapping.tsx',
  'SystemHealth.tsx', 'SettingsCoverage.tsx', 'ApprovalEngineSettings.tsx', 'ClientSetupChecklist.tsx', 'ClientSetupMigrationImport.tsx', 'Day0Blueprints.tsx', 'UpdaterRemote.tsx',
];
const EXCLUDED: Record<string, string> = {
  // the edit state only selects the row whose edit dialog is open: the dialog is a FormDialog, which guards its own typed input
  'SiteMasterColumns.tsx': 'row selector for a FormDialog',
  'RecycleBin.tsx': 'row selector for a FormDialog',
  'FinanceReadersPanel.tsx': 'the draft seeds a FormDialog, which guards its own typed input',
  'ScopedSettings.tsx': 'the edit state holds the row typed into a FormDialog, which guards its own typed input; nothing else is drafted on the page',
  'EntityKindsSettings.tsx': 'the edit state holds the row typed into a FormDialog, which guards its own typed input',
  'FileSourcesSettings.tsx': 'the edit state holds the row typed into a FormDialog, which guards its own typed input',
  'LinkTypesSettings.tsx': 'the edit state holds the row typed into a FormDialog, which guards its own typed input',
  'SettingsRegistry.tsx': 'the edit state holds the row typed into a FormDialog, which guards its own typed input',
};
const DRAFT = /const \[(draft|form|dirty|edit|editing)[A-Za-z]*, set/;
const GUARDED = /UnsavedGuard|useUnsavedGuard|useReportDirty/;
function files(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.tsx$/.test(n) && !/\.test\./.test(n)) out.push(p);
  }
  return out;
}

describe('Settings guard inventory (must-have 6)', () => {
  const root = join(__dirname);
  const all = files(root).map((p) => p.slice(root.length + 1).replace(/\\/g, '/'));
  const text = (f: string) => readFileSync(join(root, f), 'utf8');
  const base = (f: string) => f.split('/').pop()!;

  it('every settings page with a local edit draft uses the guard or is listed with a reason', () => {
    const missing = all.filter((f) => DRAFT.test(text(f)) && !GUARDED.test(text(f)) && !(base(f) in EXCLUDED));
    expect(missing).toEqual([]);
  });
  it('the exclusion list has no stale entries', () => {
    const stale = Object.keys(EXCLUDED).filter((b) => {
      const f = all.find((x) => base(x) === b);
      if (!f) return true;
      const s = text(f);
      return !DRAFT.test(s) || GUARDED.test(s);
    });
    expect(stale).toEqual([]);
  });
  it('the registered set is exactly the inventoried set, split by onSave', () => {
    const guarded = all.filter((f) => GUARDED.test(text(f))).map(base).sort();
    const expected = [...REGISTERED_WITH_ONSAVE, ...REGISTERED_WITHOUT_ONSAVE].sort();
    expect(guarded).toEqual(expected);
    const without = all.filter((f) => GUARDED.test(text(f)) && !/onSave/.test(text(f))).map(base).sort();
    expect(without).toEqual([...REGISTERED_WITHOUT_ONSAVE].sort());
  });
  it('the coverage doc lists every registered page', () => {
    const doc = readFileSync(join(__dirname, '..', '..', '..', '..', '..', 'docs', 'reference', 'settings-ui-coverage.md'), 'utf8');
    const missing = [...REGISTERED_WITH_ONSAVE, ...REGISTERED_WITHOUT_ONSAVE].filter((b) => !doc.includes(b));
    expect(missing).toEqual([]);
  });
});
