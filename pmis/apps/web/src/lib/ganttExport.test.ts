import { describe, expect, it } from 'vitest';
import { ganttSvg, zoomWidth } from './ganttExport';
import type { GanttModel } from './gantt';

const m = { rows: [{ code: 'a', node: {} as never, baseline: 10, planned: 12, actual: null, bar: null }], min: 10, max: 40, today: 20, deps: [], critical: {} as never } as GanttModel;

describe('ganttExport', () => {
  it('fits the card at the fit level and widens the ruler at the others', () => {
    expect(zoomWidth(m, 'fit')).toBeNull();
    expect(zoomWidth(m, 'day')).toBe(31 * 48);
    expect(zoomWidth(m, 'quarter')).toBe(320);
  });
  it('draws one picture with the stage name, its dates and the today line', () => {
    const s = ganttSvg(m, () => 'Survey <1>', { baseline: 'B', planned: 'P', actual: 'A', today: 'Today' });
    expect(s.startsWith('<svg')).toBe(true);
    expect(s).toContain('Survey &lt;1&gt;');
    expect(s).toContain('Today');
  });
});
