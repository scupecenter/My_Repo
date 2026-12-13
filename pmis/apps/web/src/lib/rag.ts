/**
 * ENG-19 (contract 0.15.4918): the one red/amber/green vocabulary of the app. `rag` colours a value with a context of the
 * shared thresholds store (Settings > RAG thresholds); the same computation runs in SQL as rag_colour(value, green, amber,
 * direction) — keep both equal. A context colours only when an admin turned it on (`enabled`); otherwise "none", which keeps
 * the figure exactly as it was before the context existed.
 */
export type RagTone = "green" | "amber" | "red" | "none";
/** Higher is better (green at or above the green edge) or lower is better (green at or below it) — the SQL engine's vocabulary. */
export type RagDirection = "higher" | "lower";

export interface RagThreshold {
  enabled: boolean;
  /** The green edge: at or above (higher) / at or below (lower) the value is green. */
  green: number;
  /** The amber edge: past it (towards red) the value is amber, then red. */
  amber: number;
  direction: RagDirection;
}

/** One catalogue context with its resolved thresholds (stored, else the catalogue default), as GET /settings/rag-thresholds returns it. */
export interface RagContext extends RagThreshold {
  code: string;
  grp: string;
  label_en: string;
  label_ar: string;
  unit: string;
  min: number;
  max: number;
  default_green: number;
  default_amber: number;
}

/** The colour of a value under a context: "none" when the context is off or the value is missing, else green / amber / red. */
export function rag(value: number | null | undefined, t: RagThreshold | null | undefined): RagTone {
  if (!t || !t.enabled || value === null || value === undefined || Number.isNaN(value)) return "none";
  if (t.direction === "lower") {
    if (value <= t.green) return "green";
    if (value <= t.amber) return "amber";
    return "red";
  }
  if (value >= t.green) return "green";
  if (value >= t.amber) return "amber";
  return "red";
}

const RANK: Record<RagTone, number> = { none: 0, green: 1, amber: 2, red: 3 };

/** The worst of several tones (a site is as healthy as its worst figure); "none" when every tone is none. */
export function worstOf(tones: readonly RagTone[]): RagTone {
  let worst: RagTone = "none";
  for (const t of tones) if (RANK[t] > RANK[worst]) worst = t;
  return worst;
}

/** Find a context by code in a resolved list (GET /settings/rag-thresholds items). */
export function ragContext(items: readonly RagContext[] | undefined, code: string): RagContext | undefined {
  return items?.find((i) => i.code === code);
}

/** The chip classes of a tone (the same classes as the dashboard counters); an empty string for no colour. */
export const RAG_TONE: Record<RagTone, string> = {
  green: "bg-doneBg text-doneInk",
  amber: "bg-waitBg text-waitInk",
  red: "bg-lateBg text-lateInk",
  none: "",
};
