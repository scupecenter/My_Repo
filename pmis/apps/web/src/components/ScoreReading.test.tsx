import { describe, expect, it } from "vitest";
import { scoreBand } from "./ScoreReading";

describe("scoreBand", () => {
  const b = { green: 75, amber: 50 };
  it("bands a score from the Settings lines", () => {
    expect(scoreBand(80, b)).toBe("green");
    expect(scoreBand(75, b)).toBe("green");
    expect(scoreBand(60, b)).toBe("amber");
    expect(scoreBand(49, b)).toBe("red");
  });
  it("gives no band without a score or bands", () => {
    expect(scoreBand(null, b)).toBeNull();
    expect(scoreBand(80, null)).toBeNull();
  });
});
