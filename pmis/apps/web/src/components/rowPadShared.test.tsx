import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DocumentsGrid } from './DocumentsGrid';
import { rowPad } from './TableKit';
import { WideTable } from './WideTable';
import type { Density } from '@/lib/tablePrefs';
import { renderApp, signIn } from '@/test/utils';

/** N-121: the wide table and the documents grid take their row padding from the shared rowPad, so density means the same everywhere. */
describe('shared row padding', () => {
  const wide = (density: Density) => render(
    <WideTable testid="w" tableTestid="wt" scrollTestid="ws" label="L" idHeader="ID" columns={[{ key: 'a', header: 'A' }]} rows={[{ id: '1', code: 'S1' }]}
      cell={() => ({ text: 'x' })} onSave={async () => undefined} display={{ density } as never} height={300}
      picked={new Set()} onPick={() => undefined} onPickAll={() => undefined} hasMore={false} loadingMore={false} onMore={() => undefined} moreTestid="m"
      loaded filtered={false} onClear={() => undefined} emptyTestid="e" emptyTitle="none" />,
  );
  it('WideTable cells carry rowPad of the chosen density', () => {
    for (const d of ['compact', 'normal', 'comfortable'] as Density[]) {
      const { container, unmount } = wide(d);
      const td = container.querySelector('[role="cell"][data-col="a"]');
      expect(td?.className).toContain(rowPad(d));
      unmount();
    }
  });
  it('DocumentsGrid row headers carry a rowPad class', async () => {
    await signIn('pm');
    renderApp(<DocumentsGrid />);
    const row = await screen.findByTestId('docs-grid-row-GRD-001');
    const th = row.querySelector('[role="rowheader"]');
    expect(th?.className).toMatch(/\bpy-(1|2|3)\b/);
  });
});
