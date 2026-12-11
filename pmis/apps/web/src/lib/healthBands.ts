/**
 * M5-6 (v2): the shared health-band helpers. The site chip, the project chip,
 * the portfolio rollup and the dashboard card all colour the SAME score with
 * the SAME bands (the `dashboard.health_bands` setting, migration 0574,
 * served inside the rollup payload as `bands`): green from `green`, amber
 * from `amber`, red below. No colour is ever hardcoded in a chip.
 */
export type HealthBand = 'green' | 'amber' | 'red';

export function bandForScore(score: number, green: number, amber: number): HealthBand {
  if (score >= green) return 'green';
  if (score >= amber) return 'amber';
  return 'red';
}

/** The chip tones of the dashboard health card (Dashboard.tsx BAND_TONE), reused here so the chip and the card never drift apart. */
export const HEALTH_BAND_TONE: Record<HealthBand, string> = {
  green: 'bg-doneBg text-doneInk',
  amber: 'bg-waitBg text-waitInk',
  red: 'bg-lateBg text-lateInk',
};
