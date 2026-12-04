import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1371 (migration 1371): L-Tree batch 1c: the per-screen switch of the Library side tree (Settings > Screens > Interface). */
export interface UiTree { archive: boolean; media: boolean; forms: boolean; site_documents: boolean }

/** The look before anything is saved (the seed of migration 1371; the tree is on everywhere it exists). */
export const UI_TREE_SEED: UiTree = { archive: true, media: true, forms: true, site_documents: true };

/** The setting, complete (the seed fills what the server did not send). */
export function useUiTree(): UiTree {
  const d = (useUiFeatures() as unknown as { tree?: Partial<UiTree> }).tree;
  return { ...UI_TREE_SEED, ...d };
}
