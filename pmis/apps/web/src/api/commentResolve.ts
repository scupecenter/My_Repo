import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1049 (migration 1049): how a resolved comment thread is shown (Settings > Alerts > Comment threads). */
export interface UiCommentResolve { collapse: boolean; open_only: boolean }

/** The look before anything is saved (the seed of migration 1049). */
export const COMMENT_RESOLVE_SEED: UiCommentResolve = { collapse: true, open_only: false };

/** The setting, complete (the seed fills what the server did not send). */
export function useCommentResolveSettings(): UiCommentResolve {
  const d = (useUiFeatures() as unknown as { comment_resolve?: Partial<UiCommentResolve> }).comment_resolve;
  return { ...COMMENT_RESOLVE_SEED, ...d };
}
