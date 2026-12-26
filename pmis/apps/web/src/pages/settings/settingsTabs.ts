/** The settings tab catalogue, in its own module: SettingsHome, SettingsGroupPage, SettingsSearch and SettingsSidebar read it, and Settings.tsx renders them, so defining it in Settings.tsx closed four circular chains. Settings.tsx re-exports it for existing importers. */

export interface SettingsSection {
  key: string;
  adminOnly?: boolean;
  /** 999746: visible by permission (module + action), not only to System Admins. */
  permission?: { module: string; action: string };
}

/** The slice of Me the settings visibility rules read. */
export interface SettingsViewer {
  is_system_admin?: boolean;
  effective?: { grants?: { module_key: string; action: string }[] };
}

/**
 * May this person see a settings section? System Admins see all;
 * adminOnly sections stay System-Admin-only; a permission section is
 * visible by its grant (the O&M workspace settings, 999746); sections
 * with neither keep their existing visibility. The API still decides.
 */
export function settingsSectionVisible(section: SettingsSection, me: SettingsViewer | boolean | null | undefined): boolean {
  const viewer: SettingsViewer | null | undefined = typeof me === 'boolean' ? { is_system_admin: me } : me;
  if (viewer?.is_system_admin) return true;
  if (section.adminOnly) return false;
  if (section.permission) {
    const want = section.permission;
    return (viewer?.effective?.grants ?? []).some(
      (g) => g.module_key === want.module && (g.action === want.action || g.action === '*'),
    );
  }
  return true;
}
/** `advanced`: a rarely used tab; Basic mode (the personal settings_mode) hides it behind "Show advanced". The URL and the rights are unchanged, and the search still finds it. */
export interface SettingsTab { key: string; sections: SettingsSection[]; advanced?: boolean }

/** The tabs of Administration > Settings (F19, and the dashboard tab of F20). Tabs with sections show a sub-navigation inside the tab. */
export const SETTINGS_TABS: readonly SettingsTab[] = [
  // Client Setup (migrations 10860/10870): everything client-related at installation in one place, first and never advanced-hidden.
  // Branding and trial live here; migration/import and the commercial checklist join this same tab as their own sections.
  { key: 'client-setup', sections: [{ key: 'branding', adminOnly: true }, { key: 'trial', adminOnly: true }, { key: 'import', adminOnly: true }, { key: 'checklist', adminOnly: true }, { key: 'day0', adminOnly: true }, { key: 'footer', adminOnly: true }] },
  // Settings merge (owner approved 2026-11-25): Calendar + SLA rules + Weights all feed the SLA clock
  { key: 'sla', sections: [{ key: 'rules' }, { key: 'calendar' }, { key: 'weights' }, { key: 'scope-flags' }] },
  // Site Hub slice 1: no Workflow > Columns section — the register columns editor in Registers is the one editor (the old route redirects there)
  { key: 'workflow', sections: [{ key: 'editor' }, { key: 'sequence' }, { key: 'freeze' }, { key: 'idle' }, { key: 'board' }, { key: 'coverage', adminOnly: true }, { key: 'simulate', adminOnly: true }, { key: 'levels', adminOnly: true }, { key: 'advanced-ops', adminOnly: true }, { key: 'approval-limits', adminOnly: true }] },
  // Lists (the dropdown catalogues, old ddl tab) now sit next to the register columns that use them
  { key: 'registers', sections: [{ key: 'columns' }, { key: 'site-hub' }, { key: 'custom' }, { key: 'intake' }, { key: 'lists' }, { key: 'state-colours' }, { key: 'warehouse-lots' }, { key: 'qr-labels', adminOnly: true }, { key: 'contractors' }, { key: 'gecol' }, { key: 'derive' }, { key: 'ready' }, { key: 'team-scope' }, { key: 'issue-map' }, { key: 'link-health', adminOnly: true }, { key: 'final-check', adminOnly: true }, { key: 'acceptance' }, { key: 'entity-kinds', adminOnly: true }, { key: 'link-types', adminOnly: true }, { key: 'file-sources', adminOnly: true }, { key: 'recycle', adminOnly: true }] },
  // W5: the Document Library section is now named Document types (the old documents/library route redirects); Form templates and Archive are new
  { key: 'documents', sections: [{ key: 'types' }, { key: 'forms' }, { key: 'archive' }, { key: 'media' }, { key: 'pages' }, { key: 'numbering' }, { key: 'legal-holds' }, { key: 'search', adminOnly: true }] },
  { key: 'data', advanced: true, sections: [{ key: 'api-perf', adminOnly: true }, { key: 'client-errors', adminOnly: true }, { key: 'coverage', adminOnly: true }, { key: 'pmo-baseline', adminOnly: true }, { key: 'start', adminOnly: true }, { key: 'imports' }, { key: 'mapping' }, { key: 'historical' }, { key: 'counts', adminOnly: true }, { key: 'export' }, { key: 'bundle', adminOnly: true }, { key: 'bi', adminOnly: true }, { key: 'structure', adminOnly: true }, { key: 'masking', adminOnly: true }, { key: 'quality' }, { key: 'reset', adminOnly: true }, { key: 'health', adminOnly: true }, { key: 'pmo-metrics', adminOnly: true }, { key: 'changes', adminOnly: true }, { key: 'training', adminOnly: true }, { key: 'file-limits', adminOnly: true }, { key: 'scoped', adminOnly: true }, { key: 'pmo-type', adminOnly: true }, { key: 'schedules', adminOnly: true }, { key: 'values', adminOnly: true }, { key: 'pmo-path', adminOnly: true }, { key: 'rollout-plan', adminOnly: true }, { key: 'registry', adminOnly: true }, { key: 'external-services', adminOnly: true }, { key: 'settings-health', adminOnly: true }, { key: 'report-library', adminOnly: true }, { key: 'report-catalogue', adminOnly: true }, { key: 'engines', adminOnly: true }, { key: 'engines-hub', adminOnly: true }, { key: 'features', adminOnly: true }, { key: 'pmo-export', adminOnly: true }, { key: 'sales', adminOnly: true }, { key: 'system', adminOnly: true }, { key: 'updater', adminOnly: true }] },
  // M5 (2200): the Mail section: the module switch and the shared inboxes are System Admin; the mailbox is personal
  { key: 'mail', sections: [{ key: 'mailbox' }, { key: 'module', adminOnly: true }, { key: 'shared', adminOnly: true }] },
  // Notification policy + Mail kinds (admin only): both are what is sent to people
  { key: 'alerts', sections: [{ key: 'overview' }, { key: 'policy' }, { key: 'expiry', adminOnly: true }, { key: 'threads' }, { key: 'mail', adminOnly: true }, { key: 'automation', adminOnly: true }, { key: 'automation-flows', adminOnly: true }, { key: 'automation-reliability', adminOnly: true }, { key: 'sector-blueprints', adminOnly: true }, { key: 'orchestration', adminOnly: true }, { key: 'outbound', adminOnly: true }, { key: 'inbound', adminOnly: true }, { key: 'access-requests', adminOnly: true }, { key: 'rules', adminOnly: true }, { key: 'triggers', adminOnly: true }, { key: 'push', adminOnly: true }, { key: 'approval-engine', adminOnly: true }] },
  // DLP months is a data-protection rule, so it moved here from SLA
  // N-050: the whole tab is hidden from view-only roles (useSecurityVisible); 'pages' is where a System Admin allows a role
  { key: 'security', advanced: true, sections: [{ key: 'staff' }, { key: 'retention' }, { key: 'dlp' }, { key: 'locks' }, { key: 'limits' }, { key: 'alerts' }, { key: 'support' }, { key: 'support-centre' }, { key: 'guests' }, { key: 'newdevice' }, { key: 'passkeys' }, { key: 'pages' }, { key: 'tokens' }, { key: 'integrations', adminOnly: true }, { key: 'explain' }, { key: 'project-authority' }, { key: 'review', adminOnly: true }, { key: 'viewlog', adminOnly: true }, { key: 'emailin', adminOnly: true }, { key: 'signinblock', adminOnly: true }, { key: 'sso', adminOnly: true }] },
  // Screens: what users see by default (Dashboard, Display menu of the tables, My Work Daily Plan). Records (V5) is personal: each user sets their own
  // Connect Mobile (9732): the one settings screen of the Connect Mobile module (full contract). The other Connect sections (messaging, channels, meetings, calls) join with their modules.
  { key: 'connect', sections: [{ key: 'messaging' }, { key: 'channels' }, { key: 'reactions' }, { key: 'search' }, { key: 'pins' }, { key: 'channel-threads' }, { key: 'presence' }, { key: 'link-previews' }, { key: 'drafts' }, { key: 'ask' }, { key: 'external' }, { key: 'advanced' }, { key: 'meetings' }, { key: 'mobile' }] },
  { key: 'screens', sections: [{ key: 'dashboard' }, { key: 'tables' }, { key: 'records' }, { key: 'daily-plan' }, { key: 'goals' }, { key: 'pm-schedules' }, { key: 'motion' }, { key: 'perf', adminOnly: true }, { key: 'login' }, { key: 'capacity' }, { key: 'wbs', adminOnly: true }, { key: 'pmo-allocation', adminOnly: true }, { key: 'contract-lifecycle' }, { key: 'pmo-demand', adminOnly: true }, { key: 'interface' }, { key: 'time-tracking' }, { key: 'data-hub' }, { key: 'finance-hub' }, { key: 'pmo-integration' }, { key: 'knowledge-base' }, { key: 'field-mode' }, { key: 'attendance' }, { key: 'field-forms' }, { key: 'map' }, { key: 'weather' }, { key: 'marketplace-approvals', adminOnly: true }, { key: 'rag' }, { key: 'projects' }, { key: 'pmo-benefits', adminOnly: true }, { key: 'voice' }, { key: 'pmo-risk', adminOnly: true }, { key: 'om-workspace', permission: { module: 'admin.settings', action: 'view' } }] },
  // Integration (spec erp-linkage, PR-B): the configuration of every ERP link; all sections System Admin or a delegate of admin.integrations
  { key: 'integration', sections: [{ key: 'global', adminOnly: true }, { key: 'links', adminOnly: true }, { key: 'templates', adminOnly: true }, { key: 'identities', adminOnly: true }, { key: 'ownership', adminOnly: true }, { key: 'mapping', adminOnly: true }] },
  // People and access: Users, Assignments, Roles, Permission profiles, Groups, Delegation and the Responsibility Matrix stay their own screens; Settings lists them so there is one place to start
  { key: 'pmo', sections: [{ key: 'overview' }, { key: 'export' }, { key: 'allocation' }, { key: 'reports' }, { key: 'advanced' }, { key: 'cycle', adminOnly: true }] },
    // AI foundation (1661): one tab, one page; the page itself blocks anyone without the `ai` edit right (aiset.blocked).
  { key: 'ai', advanced: true, sections: [{ key: 'config' }] },
  { key: 'access', sections: [] },
  { key: 'identity', advanced: true, sections: [] },
];
