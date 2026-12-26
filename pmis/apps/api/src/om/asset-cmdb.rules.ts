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
