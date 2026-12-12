import { describe, expect, it } from "vitest";
import { scoreBand, scoreText } from "./ScoreReading";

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

describe("scoreText (R2-15 Settings override)", () => {
  it("uses the saved wording, and the built-in text when it is empty or missing", () => {
    expect(scoreText("green", "label", { "score.green.label": " On track " }, "Good")).toBe("On track");
    expect(scoreText("green", "label", { "score.green.label": "  " }, "Good")).toBe("Good");
    expect(scoreText("red", "explain", {}, "Built-in")).toBe("Built-in");
    expect(scoreText("amber", "label", undefined, "Watch")).toBe("Watch");
  });
});
