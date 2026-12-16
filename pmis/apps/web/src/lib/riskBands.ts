/**
 * The bands of the 5x5 risk matrix: score = probability x impact (1 to 25). The same bands the API uses for the derived risk level
 * (apps/api/src/dashboard/dashboard-extras.rules.ts `RISK_BANDS`) and the dashboard risk matrix; keep both lists equal.
 *
 * ENG-19 (contract 0.15.4918): the band edges are the green and amber edges of the risk_matrix context of the shared thresholds
 * store (Settings > RAG thresholds); the defaults below are the catalogue defaults and give exactly the historic bands. High and
 * critical keep their structural edges (17 to 19 are no product of two numbers from 1 to 5).
 */
export type RiskBand = 'low' | 'medium' | 'high' | 'critical';

export interface RiskThresholds {
  /** The last score of the low band (the green edge). */
  green: number;
  /** The last score of the medium band (the amber edge). */
  amber: number;
}

/** The catalogue default of the risk_matrix context (kept once here, in the API common/rag.ts and in migration 4918). */
const RISK_DEFAULT: RiskThresholds = { green: 4, amber: 9 };

/** The bands under a risk_matrix context (the catalogue default when none is given). */
function riskBands(th: RiskThresholds = RISK_DEFAULT): readonly { band: RiskBand; min: number; max: number }[] {
  return [
    { band: 'low', min: 1, max: th.green },
    { band: 'medium', min: th.green + 1, max: th.amber },
    { band: 'high', min: th.amber + 1, max: 16 },
    { band: 'critical', min: 20, max: 25 },
  ];
}

/** The band of a probability and an impact (each a whole number 1 to 5) under the risk_matrix context, or null when either is not. */
export function riskBandOf(probability: unknown, impact: unknown, th: RiskThresholds = RISK_DEFAULT): RiskBand | null {
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 5;
  if (!ok(probability) || !ok(impact)) return null;
  const s = probability * impact;
  return riskBands(th).find((b) => s >= b.min && s <= b.max)?.band ?? null;
}

/** The bands under the catalogue default thresholds, for display helpers that read the API band of a score. */
export const RISK_BANDS = riskBands();

/** The tone classes of a band, the same as the dashboard matrix. */
export const BAND_TONE: Record<RiskBand, string> = {
  low: 'bg-doneBg text-doneInk',
  medium: 'bg-waitBg text-waitInk',
  high: 'bg-lateBg text-lateInk',
  critical: 'bg-lateBg text-lateInk font-bold',
};
