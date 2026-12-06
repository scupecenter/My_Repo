import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1372 (migration 1372): Who is working: the per-surface switch of the co-editing presence (Settings > Screens > Interface; the card lands in b3). */
export interface UiPresence { registers: boolean; record: boolean }

/** The look before anything is saved (the seed of migration 1372; the presence is on everywhere it exists). */
export const UI_PRESENCE_SEED: UiPresence = { registers: true, record: true };

/** The setting, complete (the seed fills what the server did not send). */
export function useUiPresence(): UiPresence {
  const d = (useUiFeatures() as unknown as { presence?: Partial<UiPresence> }).presence;
  return { ...UI_PRESENCE_SEED, ...d };
}
