/**
 * The bands of the 5x5 risk matrix: score = probability x impact (1 to 25). The same bands the API uses for the derived risk level
 * (apps/api/src/dashboard/dashboard-extras.rules.ts `RISK_BANDS`) and the dashboard risk matrix; keep both lists equal.
 */
export type RiskBand = 'low' | 'medium' | 'high' | 'critical';
export const RISK_BANDS: readonly { band: RiskBand; min: number; max: number }[] = [
  { band: 'low', min: 1, max: 4 },
  { band: 'medium', min: 5, max: 9 },
  { band: 'high', min: 10, max: 16 },
  { band: 'critical', min: 20, max: 25 },
];

/** The band of a probability and an impact (each a whole number 1 to 5), or null when either is not. */
export function riskBandOf(probability: unknown, impact: unknown): RiskBand | null {
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 5;
  if (!ok(probability) || !ok(impact)) return null;
  const s = probability * impact;
  return RISK_BANDS.find((b) => s >= b.min && s <= b.max)?.band ?? null;
}

/** The tone classes of a band, the same as the dashboard matrix. */
export const BAND_TONE: Record<RiskBand, string> = {
  low: 'bg-doneBg text-doneInk',
  medium: 'bg-waitBg text-waitInk',
  high: 'bg-lateBg text-lateInk',
  critical: 'bg-lateBg text-lateInk font-bold',
};
