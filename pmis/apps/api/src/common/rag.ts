/**
 * ENG-19 (contract 0.15.2860): the TypeScript twin of the SQL engine rag_colour(value, green, amber, direction) — keep both
 * equal. Consumers that colour server-side take the resolved numbers of their context from rag_contexts_resolved()
 * (stored while the context is enabled, the catalogue defaults otherwise) and call ragColour; the "enabled" question only
 * decides whether a screen shows the colour, never the computation.
 */
export type RagTone = "green" | "amber" | "red" | "none";
export type RagDirection = "higher" | "lower";

export function ragColour(
  value: number | null,
  green: number,
  amber: number,
  direction: RagDirection,
): RagTone {
  if (value === null || !Number.isFinite(value)) return "none";
  if (direction === "higher") {
    if (value >= green) return "green";
    if (value >= amber) return "amber";
    return "red";
  }
  if (value <= green) return "green";
  if (value <= amber) return "amber";
  return "red";
}

export interface RiskThresholds {
  /** The last score of the low band (the green edge of the risk_matrix context). */
  green: number;
  /** The last score of the medium band (its amber edge). */
  amber: number;
}

/** The catalogue default of the risk_matrix context (kept once here and in migration 2860). */
export const RISK_DEFAULT: RiskThresholds = { green: 4, amber: 9 };

/** The risk_matrix context of a rag_contexts_resolved() list (the catalogue default on any deviation). */
export function riskThresholdsOf(contexts: unknown): RiskThresholds {
  const it = Array.isArray(contexts)
    ? contexts.find((c) => c && typeof c === "object" && (c as { code?: unknown }).code === "risk_matrix")
    : undefined;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const green = num((it as { green?: unknown } | undefined)?.green);
  const amber = num((it as { amber?: unknown } | undefined)?.amber);
  if (green === null || amber === null || green < 1 || amber > 16 || green >= amber) return RISK_DEFAULT;
  return { green, amber };
}

/**
 * The bands of the 5x5 risk matrix from the risk_matrix context (score = probability x impact, 1 to 25): low up to the green
 * edge, medium up to the amber edge, high above it to 16 and critical from 20 (17 to 19 are no product of two numbers from 1
 * to 5, so the structural edges stay). The defaults give exactly the historic bands.
 */
export function riskBands(th: RiskThresholds = RISK_DEFAULT) {
  return [
    { band: "low" as const, min: 1, max: th.green },
    { band: "medium" as const, min: th.green + 1, max: th.amber },
    { band: "high" as const, min: th.amber + 1, max: 16 },
    { band: "critical" as const, min: 20, max: 25 },
  ];
}
