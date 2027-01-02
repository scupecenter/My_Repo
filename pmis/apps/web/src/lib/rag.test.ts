import { describe, expect, it } from "vitest";
import { rag, RAG_TONE, ragContext, worstOf, type RagContext } from "./rag";

/** ENG-19 (0.15.4918): the one engine, same answers as the SQL rag_colour. */
describe("rag", () => {
  const hi = { enabled: true, green: 90, amber: 70, direction: "higher" as const };
  const lo = { enabled: true, green: 2, amber: 5, direction: "lower" as const };

  it("colours a higher-is-better value from the green edge down", () => {
    expect(rag(95, hi)).toBe("green");
    expect(rag(90, hi)).toBe("green");
    expect(rag(80, hi)).toBe("amber");
    expect(rag(70, hi)).toBe("amber");
    expect(rag(69.9, hi)).toBe("red");
  });

  it("colours a lower-is-better value from the green edge up", () => {
    expect(rag(1, lo)).toBe("green");
    expect(rag(2, lo)).toBe("green");
    expect(rag(4, lo)).toBe("amber");
    expect(rag(5, lo)).toBe("amber");
    expect(rag(6, lo)).toBe("red");
  });

  it("is none when the context is off, missing or the value is missing", () => {
    expect(rag(95, { ...hi, enabled: false })).toBe("none");
    expect(rag(95, null)).toBe("none");
    expect(rag(95, undefined)).toBe("none");
    expect(rag(null, hi)).toBe("none");
    expect(rag(undefined, hi)).toBe("none");
    expect(rag(NaN, hi)).toBe("none");
  });
});

describe("worstOf", () => {
  it("is the worst tone, none only when every tone is none", () => {
    expect(worstOf(["green", "amber", "green"])).toBe("amber");
    expect(worstOf(["green", "red", "amber"])).toBe("red");
    expect(worstOf(["none", "green"])).toBe("green");
    expect(worstOf(["none", "none"])).toBe("none");
    expect(worstOf([])).toBe("none");
  });
});

describe("ragContext", () => {
  const items = [{ code: "risk_matrix" }, { code: "site_tasks_late_pct" }] as RagContext[];
  it("finds a context by code", () => {
    expect(ragContext(items, "risk_matrix")?.code).toBe("risk_matrix");
    expect(ragContext(items, "missing")).toBeUndefined();
    expect(ragContext(undefined, "risk_matrix")).toBeUndefined();
  });
});

describe("RAG_TONE", () => {
  it("has a class per tone, empty for none", () => {
    expect(RAG_TONE.green).toContain("bg-doneBg");
    expect(RAG_TONE.amber).toContain("bg-waitBg");
    expect(RAG_TONE.red).toContain("bg-lateBg");
    expect(RAG_TONE.none).toBe("");
  });
});
