import { afterEach, describe, expect, it } from 'vitest';
import { CHART_PALETTES, chartText, readPalette, scaleChartText } from './EChart';

const root = document.documentElement;
afterEach(() => { root.removeAttribute('data-ui-chart-palette'); root.removeAttribute('data-ui-chart-text'); });

describe('chart palette and chart text size (appearance dimensions)', () => {
  it('keeps the theme colours by default and swaps the status colours for the chosen set', () => {
    const base = readPalette();
    root.setAttribute('data-ui-chart-palette', 'colourblind');
    const cb = readPalette();
    expect(cb.done).toBe(CHART_PALETTES.colourblind.done);
    expect(cb.late).toBe(CHART_PALETTES.colourblind.late);
    expect(cb.done).not.toBe(cb.late);
    expect(cb.ink).toBe(base.ink);
    root.setAttribute('data-ui-chart-palette', 'mono');
    expect(readPalette().open).toBe(CHART_PALETTES.mono.open);
    root.removeAttribute('data-ui-chart-palette');
    expect(readPalette()).toEqual(base);
  });
  it('reads the text scale from the attribute', () => {
    expect(chartText()).toBe(1);
    root.setAttribute('data-ui-chart-text', 'large');
    expect(chartText()).toBe(1.25);
    root.setAttribute('data-ui-chart-text', 'small');
    expect(chartText()).toBe(0.85);
  });
  it('scales explicit font sizes and sets the base size; the standard size leaves the option alone', () => {
    const opt = { legend: { textStyle: { fontSize: 10 } }, series: [{ label: { fontSize: 14 } }], title: { text: 'x' } };
    expect(scaleChartText(opt, 1)).toBe(opt);
    const big = scaleChartText(opt, 1.25) as { legend: { textStyle: { fontSize: number } }; series: { label: { fontSize: number } }[]; textStyle: { fontSize: number }; title: { text: string } };
    expect(big.legend.textStyle.fontSize).toBe(12.5);
    expect(big.series[0]!.label.fontSize).toBe(17.5);
    expect(big.textStyle.fontSize).toBe(15);
    expect(big.title.text).toBe('x');
    expect(opt.legend.textStyle.fontSize).toBe(10);
  });
});
