import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.9885 (migration 9885): the due date reminders of the interface features, off by default (Settings > Notifications > Due dates). */
export interface UiDueDates { enabled: boolean; lead_days: number[]; snag: boolean; issue: boolean; risk: boolean; meeting_action: boolean; document: boolean }

/** The look before anything is saved (the seed of migration 9885). */
export const DUE_DATES_SEED: UiDueDates = { enabled: false, lead_days: [7, 3, 1, 0], snag: true, issue: true, risk: true, meeting_action: true, document: true };

export const DUE_SOURCES = ['snag', 'issue', 'risk', 'meeting_action', 'document'] as const;

/** The setting, complete (the seed fills what the server did not send). */
export function useDueDates(): UiDueDates {
  const d = (useUiFeatures() as unknown as { due_dates?: Partial<UiDueDates> }).due_dates;
  return { ...DUE_DATES_SEED, ...d };
}
