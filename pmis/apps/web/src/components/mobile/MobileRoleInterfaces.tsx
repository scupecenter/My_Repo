import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { MOBILE_TAB_ROUTES, type MobileRoleKey, type MobileTabKey } from '@/api/connectMobile';
import type { Concept } from '@/lib/icons';
import { useMobileRole } from '@/lib/useMobileRole';
import { mobileRoleCandidates, type MobileRolePerson } from '@/lib/mobileRole';
import type { BottomTab } from '@/components/BottomTabBar';
import { ActivationMobilePanel } from '@/components/ActivationMobilePanel';
import { UpdaterMobilePanel } from '@/components/UpdaterSurfacesPanel';

/**
 * The four role-aware companion interfaces (Master decision 557, items
 * 104-117). Each is a thin companion chrome over the existing page - Field,
 * Portal, Approvals, Dashboard - never a parallel screen and never a second
 * copy of the page's logic. The chrome only appears on a mobile surface
 * while that role's interface is enabled and resolved for this person; on
 * the desktop, and for everyone else, the page renders exactly as before.
 * Styling is the proprietary design system (tokens via the existing utility
 * classes); no Carbon, Material or generated theme.
 */

const TAB_ICONS: Record<MobileTabKey, Concept> = {
  field: 'camera',
  my_work: 'home',
  sites: 'site',
  inbox: 'inbox',
  approvals: 'approval',
  dashboard: 'dashboard',
  steering_committee: 'approval',
  portal: 'contractor',
  connect: 'message',
  attendance: 'dailyPlan',
};

const TAB_LABELS: Record<MobileTabKey, string> = {
  field: 'nav.field',
  my_work: 'nav.my_work',
  sites: 'nav.sites',
  inbox: 'nav.inbox',
  approvals: 'nav.approvals',
  dashboard: 'nav.dashboard',
  steering_committee: 'nav.steering_committee',
  portal: 'mobileRole.tab.portal',
  connect: 'nav.messages',
  attendance: 'mobileRole.tab.attendance',
};

/** Bottom-tab descriptors for a resolved interface, in its configured order. */
export const mobileRoleTabs = (tabs: readonly MobileTabKey[]): BottomTab[] =>
  tabs.map((key) => ({ key, to: MOBILE_TAB_ROUTES[key], icon: TAB_ICONS[key], labelKey: TAB_LABELS[key] }));

function Chip({ children, testid }: { children: ReactNode; testid: string }) {
  return (
    <span
      data-testid={testid}
      className="inline-flex items-center gap-1 rounded-full border border-line bg-card px-2 py-0.5 text-xs text-mute"
    >
      {children}
    </span>
  );
}

function CompanionChrome({ role, children }: { role: MobileRoleKey; children: ReactNode }) {
  const { t } = useTranslation();
  const { resolved } = useMobileRole(true);
  if (!resolved || resolved.role !== role) return <>{children}</>;
  const { config } = resolved;
  return (
    <div data-testid={`mobile-interface-${role}`}>
      <div className="mb-3 flex flex-wrap items-center gap-2 md:hidden" data-testid={`mobile-interface-${role}-chrome`}>
        <span className="text-sm font-bold text-accent">{t(`mobileRole.role.${role}`)}</span>
        {role === 'field' && config.offlineEnabled && (
          <Chip testid="mobile-interface-field-offline">{t('mobileRole.chip.offline')}</Chip>
        )}
        {role === 'field' && config.geofenceQcEnabled && (
          <Chip testid="mobile-interface-field-geofence">{t('mobileRole.chip.geofence_qc')}</Chip>
        )}
        {role === 'contractor' && <Chip testid="mobile-interface-contractor-readonly">{t('mobileRole.chip.readonly')}</Chip>}
        {role === 'reviewer' && <Chip testid="mobile-interface-reviewer-online">{t('mobileRole.chip.online_only')}</Chip>}
        {role === 'executive' && config.executivePulse && (
          <Chip testid="mobile-interface-executive-pulse">{t('mobileRole.chip.executive_pulse')}</Chip>
        )}
      </div>
      <ActivationMobilePanel />
      <UpdaterMobilePanel />
      {children}
    </div>
  );
}

/** Field companion over the existing Field page (its own tabs and offline queue stay in charge). */
export const FieldCompanionInterface = ({ children }: { children: ReactNode }) => (
  <CompanionChrome role="field">{children}</CompanionChrome>
);

/**
 * The staff tree's /portal: only a contractor-isolated person (guest, or a
 * contractor/vendor assignment) sees the read-only Portal; other staff keep
 * the pre-companion behaviour (the fallback), exactly as the portal spec
 * requires. Guests never reach here - their own tree owns /portal.
 */
export function ContractorOnly({ me, fallback, children }: { me: MobileRolePerson; fallback: ReactNode; children: ReactNode }) {
  return mobileRoleCandidates(me).includes('contractor') ? <>{children}</> : <>{fallback}</>;
}

/** Contractor companion over the existing read-only Portal page. */
export const ContractorCompanionInterface = ({ children }: { children: ReactNode }) => (
  <CompanionChrome role="contractor">{children}</CompanionChrome>
);

/** Reviewer companion over the existing Approvals page (deciding stays online-only). */
export const ReviewerCompanionInterface = ({ children }: { children: ReactNode }) => (
  <CompanionChrome role="reviewer">{children}</CompanionChrome>
);

/** Executive companion over the existing Dashboard page (live readings only, no offline copy). */
export const ExecutiveCompanionInterface = ({ children }: { children: ReactNode }) => (
  <CompanionChrome role="executive">{children}</CompanionChrome>
);

/**
 * Native start route: on the app's landing path, a resolved interface sends
 * the person straight to their role's start route. The web home is untouched.
 */
export function MobileStartRedirect({ children }: { children: ReactNode }) {
  const { resolved, native } = useMobileRole(false);
  const loc = useLocation();
  if (native && resolved && loc.pathname === '/' && resolved.startRoute !== '/') {
    return <Navigate to={resolved.startRoute} replace />;
  }
  return <>{children}</>;
}

/** Shown inside the native app when a heavy desktop route is opened there. */
export function MobileHeavyRouteBlocked({ startRoute }: { startRoute: string }) {
  const { t } = useTranslation();
  return (
    <section className="card mx-auto max-w-md space-y-3 p-4" data-testid="mobile-heavy-blocked">
      <h2 className="font-bold">{t('mobileRole.heavy.title')}</h2>
      <p className="text-sm text-mute">{t('mobileRole.heavy.body')}</p>
      <Link className="btn btn-accent inline-block" to={startRoute} data-testid="mobile-heavy-back">
        {t('mobileRole.heavy.back')}
      </Link>
    </section>
  );
}

/** Shown inside the native app while the module is off or the kill switch is on. */
export function MobileKilledNotice({ onSignOut }: { onSignOut: () => void }) {
  const { t } = useTranslation();
  return (
    <section className="card mx-auto mt-10 max-w-md space-y-3 p-4" data-testid="mobile-killed">
      <h2 className="font-bold">{t('mobileRole.killed.title')}</h2>
      <p className="text-sm text-mute">{t('mobileRole.killed.body')}</p>
      <button type="button" className="btn" data-testid="mobile-killed-signout" onClick={onSignOut}>
        {t('top.sign_out')}
      </button>
    </section>
  );
}
