import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1571 (migration 1571) and 0.15.3953 (migration 3953): follow a snag, an issue, a risk, a task or a document, off by default (Settings > Notifications > Follow). */
export interface UiFollowMore { enabled: boolean; snag: boolean; issue: boolean; risk: boolean; task: boolean; document: boolean }
export const FOLLOW_MORE_SEED: UiFollowMore = { enabled: false, snag: true, issue: true, risk: true, task: true, document: true };
export const FOLLOW_MORE_KINDS = ['snag', 'issue', 'risk', 'task', 'document'] as const;

/** The setting, complete (the seed fills what the server did not send). */
export function useFollowMore(): UiFollowMore {
  const d = (useUiFeatures() as unknown as { follow_more?: Partial<UiFollowMore> }).follow_more;
  return { ...FOLLOW_MORE_SEED, ...d };
}
