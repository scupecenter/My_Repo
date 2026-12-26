/** CMDB asset tree + Blast Radius (items 16+34) over the one graph engine.
 * Identity lives on asset_lifecycle (site/serial/parent FKs, migration
 * 999721); this module only reads that tree, never a parallel register. */
import { graphImpact, topologicalOrder } from "../engines/graph";

export interface CmdbAsset {
  id: string; parentAssetId: string | null; siteId: string | null;
  warehouseSerialId: string | null; assetClass: string | null;
  criticality: "critical" | "high" | "medium" | "low" | null;
}
export interface CmdbTreeResult { order: string[]; cyclic: string[]; roots: string[] }

/** Closed asset_class vocabulary; free text is refused in API and DB alike. */
export const ASSET_CLASSES = [
  'tower', 'antenna', 'radio_unit', 'baseband', 'transmission', 'fiber',
  'power', 'battery', 'generator', 'rectifier', 'cooling', 'shelter',
  'cabinet', 'other',
] as const;
export type AssetClass = (typeof ASSET_CLASSES)[number];
export const ASSET_CRITICALITIES = ['critical', 'high', 'medium', 'low'] as const;

export interface AssetIdentityInput {
  asset_id: string; site_id?: string | null;
  warehouse_serial_id?: string | null; parent_asset_id?: string | null;
  asset_class?: string | null; criticality?: string | null;
}

/** Identity shape; the asset_cmdb_assign door re-checks every FK and right. */
export function assetIdentityShapeError(input: AssetIdentityInput): string | null {
  if (!input.site_id) return 'site_required';
  if (input.parent_asset_id && input.parent_asset_id === input.asset_id) return 'self_parent';
  if (input.asset_class != null
      && !(ASSET_CLASSES as readonly string[]).includes(input.asset_class)) return 'asset_class';
  if (input.criticality != null
      && !(ASSET_CRITICALITIES as readonly string[]).includes(input.criticality)) {
    return 'criticality';
  }
  return null;
}

/** Parents before children; a parent cycle is reported, never looped on. */
export function cmdbTree(assets: CmdbAsset[]): CmdbTreeResult {
  const ids = new Set(assets.map((a) => a.id));
  const edges = assets
    .filter((a) => a.parentAssetId !== null && ids.has(a.parentAssetId))
    .map((a) => ({ from: a.parentAssetId as string, to: a.id }));
  const { order, unordered } = topologicalOrder(assets.map((a) => ({ id: a.id })), edges);
  const roots = assets.filter((a) => a.parentAssetId === null || !ids.has(a.parentAssetId)).map((a) => a.id);
  return { order, cyclic: unordered, roots };
}

/** Every descendant affected when an asset fails, via the one graph engine. */
export function cmdbBlastRadius(assets: CmdbAsset[], failedAssetId: string): string[] {
  const ids = new Set(assets.map((a) => a.id));
  if (!ids.has(failedAssetId)) return [];
  const edges = assets
    .filter((a) => a.parentAssetId !== null && ids.has(a.parentAssetId))
    .map((a) => ({ from: a.parentAssetId as string, to: a.id }));
  return graphImpact(assets.map((a) => ({ id: a.id })), edges, failedAssetId).map((x) => x.id);
}
