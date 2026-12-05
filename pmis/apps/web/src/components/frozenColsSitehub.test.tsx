import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { cleanFrozenOrds, FROZEN_EXTRA_MAX } from '@/lib/frozenColsPref';
import { WideTable } from './WideTable';

/** AGR-FROZEN-COLS-SITEHUB: extra frozen columns after # and Site ID, and the clean-up of the stored choice. */
describe('cleanFrozenOrds', () => {
  it('keeps whole, distinct ords that are not frozen already, at most three, in order', () => {
    expect(cleanFrozenOrds([4, 1, 2, 4, 9, 7, 8, 11])).toEqual([4, 9, 7]);
    expect(cleanFrozenOrds(['x', 1.5, -3, 0, 6])).toEqual([6]);
    expect(cleanFrozenOrds(undefined)).toEqual([]);
    expect(FROZEN_EXTRA_MAX).toBe(3);
  });
});

describe('WideTable frozenKeys', () => {
  const draw = (frozenKeys?: string[]) => render(
    <WideTable testid="w" tableTestid="wt" scrollTestid="ws" label="L" idHeader="ID" frozenKeys={frozenKeys}
      columns={[{ key: 'a', header: 'A', minWidth: 200 }, { key: 'b', header: 'B' }, { key: 'c', header: 'C' }]} rows={[{ id: '1', code: 'S1' }]}
      cell={(_r, c) => ({ text: `v${c.key}` })} onSave={async () => undefined} height={300}
      picked={new Set()} onPick={() => undefined} onPickAll={() => undefined} hasMore={false} loadingMore={false} onMore={() => undefined} moreTestid="m"
      loaded filtered={false} onClear={() => undefined} emptyTestid="e" emptyTitle="none" />,
  );
  it('freezes the listed columns after # (80) and Site ID (110), each at the sum of the widths before it', () => {
    const { container } = draw(['a', 'b']);
    const a = container.querySelector('[role="columnheader"][data-testid="wide-col-a"]') as HTMLElement, b = container.querySelector('[role="columnheader"][data-testid="wide-col-b"]') as HTMLElement;
    expect(a.dataset.frozen).toBe('true');
    expect(a.style.insetInlineStart).toBe('190px');
    expect(b.style.insetInlineStart).toBe('390px');
    expect(container.querySelector('[role="columnheader"][data-testid="wide-col-c"]')?.getAttribute('data-frozen')).toBeNull();
    const td = container.querySelector('[role="cell"][data-col="a"]') as HTMLElement;
    expect(td.dataset.frozen).toBe('true');
    expect(td.style.position).toBe('sticky');
    expect(td.className).toContain('bg-card');
    expect((container.querySelector('[role="cell"][data-col="c"]') as HTMLElement).dataset.frozen).toBeUndefined();
  });
  it('freezes nothing extra by default', () => {
    const { container } = draw();
    expect(container.querySelectorAll('[data-frozen="true"]').length).toBe(0);
  });
});
