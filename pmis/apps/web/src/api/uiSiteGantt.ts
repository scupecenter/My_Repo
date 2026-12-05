import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1458 (migration 1458): the task Gantt of the site page (Settings > Screens > Tables). Display only, both off by default. */
export interface UiSiteGantt { tasks: boolean; critical_path: boolean; record_lines: boolean }

export const SITE_GANTT_SEED: UiSiteGantt = { tasks: false, critical_path: false, record_lines: false };

/** The setting, complete (the seed fills what the server did not send). */
export function useSiteGantt(): UiSiteGantt {
  const d = (useUiFeatures() as unknown as { site_gantt?: Partial<UiSiteGantt> }).site_gantt;
  return { ...SITE_GANTT_SEED, ...d };
}
