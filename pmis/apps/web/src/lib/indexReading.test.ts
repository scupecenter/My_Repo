import { describe, expect, it } from "vitest";
import { indexBand, indexExplain, indexLabel } from "./indexReading";

const t = (k: string) => `T:${k}`;
describe("index reading", () => {
  it("bands the value", () => {
    expect(indexBand(1.2)).toBe("ahead");
    expect(indexBand(1)).toBe("on");
    expect(indexBand(0.95)).toBe("on");
    expect(indexBand(0.9)).toBe("behind");
    expect(indexBand(null)).toBeNull();
  });
  it("uses the typed wording first, then the translation", () => {
    expect(indexLabel("spi", "behind", t)).toBe("T:dash.index.spi.behind");
    expect(indexLabel("cpi", "behind", t, { "cpi.behind": " Over " })).toBe("Over");
    expect(indexExplain("spi", t, { "spi.explain": "x" })).toBe("x");
    expect(indexExplain("spi", t, { "spi.explain": "  " })).toBe("T:dash.index.spi.explain");
  });
});
