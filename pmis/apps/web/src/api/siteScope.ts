import { useMe } from './hooks';
import { useUiFeatures } from './uiFeatures';

/**
 * Site scope per role (VIS-1): for each role, either every site of its regions ('all') or only the sites assigned to the person in the Daily Plan
 * ('assigned'). A role not listed keeps 'all'. The default is 'assigned' for the two Site Engineer roles. Configured at Settings > Screens > Site scope;
 * the rule itself is applied by the server, this setting is also read here to show a hint.
 */
export type SiteScopeMode = 'all' | 'assigned';
export interface UiSiteScope {
  role_modes: Record<string, SiteScopeMode>;
  window_days_back: number;
  window_days_ahead: number;
}
export const SITE_SCOPE_SEED: UiSiteScope = { role_modes: { SITE_ENG_CW: 'assigned', SITE_ENG_TE: 'assigned' }, window_days_back: 1, window_days_ahead: 7 };

export function useSiteScopeSettings(): UiSiteScope {
  const d = (useUiFeatures() as unknown as { site_scope?: Partial<UiSiteScope> }).site_scope;
  return { ...SITE_SCOPE_SEED, ...d };
}

/** True when every role the person holds is set to 'assigned' (the server decides; this only shows the hint). */
export function useSiteScoped(): boolean {
  const s = useSiteScopeSettings();
  const me = useMe(true).data;
  const codes = (me?.assignments ?? []).map((a) => a.role.code);
  return codes.length > 0 && codes.every((c) => s.role_modes[c] === 'assigned');
}
