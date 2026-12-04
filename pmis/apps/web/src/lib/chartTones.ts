import { useUiFeatures } from '@/api/uiFeatures';

/** The timeline colour row before the setting loads (the seed of migration 0849). */
export const CHART_TONES_SEED = ['#0f766e', '#b45309', '#1d4ed8', '#9333ea', '#be123c', '#4d7c0f', '#0e7490', '#a16207'];

/**
 * 0.15.849 (B-025): the colour row of the timeline bars, one row in the ui.features setting (charts.tones, Settings > Screens > Interface)
 * instead of a copy per timeline. The row repeats when there are more rows than colours.
 */
export function useChartTones(): string[] {
  const tones = useUiFeatures().charts?.tones;
  return tones && tones.length >= 4 ? tones : CHART_TONES_SEED;
}
