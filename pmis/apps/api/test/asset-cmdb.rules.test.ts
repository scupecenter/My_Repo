import { describe, expect, it } from "vitest";
import {
  ASSET_CLASSES, assetIdentityShapeError, cmdbBlastRadius, cmdbTree, type CmdbAsset,
} from "../src/om/asset-cmdb.rules";
const a = (id: string, parentAssetId: string | null): CmdbAsset => ({
  id, parentAssetId, siteId: "s1", warehouseSerialId: null, assetClass: null, criticality: null,
});
describe("CMDB asset tree (999721)", () => {
  it("orders parents before children and names roots", () => {
    const t = cmdbTree([a("card", "equip"), a("site", null), a("equip", "site")]);
    expect(t.roots).toEqual(["site"]);
    expect(t.order.indexOf("site")).toBeLessThan(t.order.indexOf("equip"));
    expect(t.order.indexOf("equip")).toBeLessThan(t.order.indexOf("card"));
    expect(t.cyclic).toEqual([]);
  });
  it("reports a parent cycle instead of looping", () => {
    expect(cmdbTree([a("x", "y"), a("y", "x")]).cyclic.sort()).toEqual(["x", "y"]);
  });
  it("blast radius is exactly the descendants", () => {
    const assets = [a("site", null), a("equip", "site"), a("card", "equip"), a("other", "site")];
    expect(cmdbBlastRadius(assets, "equip").sort()).toEqual(["card"]);
    expect(cmdbBlastRadius(assets, "missing")).toEqual([]);
  });
});

describe("asset identity assignment (999721)", () => {
  it("asset_class is a closed vocabulary, never free text", () => {
    expect(ASSET_CLASSES).toContain("tower");
    expect(assetIdentityShapeError({ asset_id: "a1", site_id: "s1", asset_class: "tower" })).toBeNull();
    expect(assetIdentityShapeError({ asset_id: "a1", site_id: "s1", asset_class: "anything" }))
      .toBe("asset_class");
  });
  it("site is required, self-parent and bad criticality are refused", () => {
    expect(assetIdentityShapeError({ asset_id: "a1" })).toBe("site_required");
    expect(assetIdentityShapeError({ asset_id: "a1", site_id: "s1", parent_asset_id: "a1" }))
      .toBe("self_parent");
    expect(assetIdentityShapeError({ asset_id: "a1", site_id: "s1", criticality: "urgent" }))
      .toBe("criticality");
    expect(assetIdentityShapeError({
      asset_id: "a1", site_id: "s1", warehouse_serial_id: "w1",
      parent_asset_id: "a0", asset_class: "radio_unit", criticality: "critical",
    })).toBeNull();
  });
});
