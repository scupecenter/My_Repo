import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1571 (migration 1571): follow a snag, an issue or a risk, off by default (Settings > Notifications > Follow). */
export interface UiFollowMore { enabled: boolean; snag: boolean; issue: boolean; risk: boolean }
export const FOLLOW_MORE_SEED: UiFollowMore = { enabled: false, snag: true, issue: true, risk: true };
export const FOLLOW_MORE_KINDS = ['snag', 'issue', 'risk'] as const;

/** The setting, complete (the seed fills what the server did not send). */
export function useFollowMore(): UiFollowMore {
  const d = (useUiFeatures() as unknown as { follow_more?: Partial<UiFollowMore> }).follow_more;
  return { ...FOLLOW_MORE_SEED, ...d };
}
