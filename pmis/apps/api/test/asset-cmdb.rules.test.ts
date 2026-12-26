import { describe, expect, it } from "vitest";
import { cmdbBlastRadius, cmdbTree, type CmdbAsset } from "../src/om/asset-cmdb.rules";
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
