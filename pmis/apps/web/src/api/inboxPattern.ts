import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1048 (migration 1048): the inbox pattern shared by the notification inbox and the approvals (Settings > Screens > Inbox pattern). */
export interface UiInboxPattern { preview: boolean; auto_select: boolean; tasks: boolean; requests: boolean }

/** The look before anything is saved (the seed of migration 1048). */
export const INBOX_PATTERN_SEED: UiInboxPattern = { preview: true, auto_select: false, tasks: false, requests: true };

/** The setting, complete (the seed fills what the server did not send). */
export function useInboxPatternSettings(): UiInboxPattern {
  const d = (useUiFeatures() as unknown as { inbox_pattern?: Partial<UiInboxPattern> }).inbox_pattern;
  return { ...INBOX_PATTERN_SEED, ...d };
}
