import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import type { RegisterRecord } from '@/api/types';
import { RegisterGrid, type GridRangeTools } from './RegisterGrid';
import { PASTE_SETTINGS_SEED } from '@/lib/pasteHeaders';

const rec = (id: string, data: Record<string, unknown>, locked = false) =>
  ({ id, state: 'draft', data, locked, allowed_actions: ['edit'] }) as unknown as RegisterRecord;

function setup() {
  const writeText = vi.fn(async () => undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  const onWriteCells = vi.fn(async (cells: unknown[]) => ({ done: cells.length, skipped: 0 }));
  const tools: GridRangeTools = {
    fields: [
      { code: 'title', label_en: 'Risk', label_ar: 'الخطر', type: 'text' },
      { code: 'probability', label_en: 'Probability', label_ar: 'الاحتمال', type: 'number' },
    ],
    fieldLabel: (code) => code,
    cellText: (col, r) => String((r.data as Record<string, unknown>)[col.slice(2)] ?? ''),
    canEditRecord: () => true,
    onWriteCells: onWriteCells as GridRangeTools['onWriteCells'],
    settings: PASTE_SETTINGS_SEED,
  };
  render(
    <RegisterGrid
      columns={[{ id: 'f:title', label: 'Risk' }, { id: 'f:probability', label: 'Probability' }]}
      rows={[rec('r1', { title: 'Late', probability: 2 }), rec('r2', { title: 'Cost', probability: 3 }, true)]}
      cell={(col, r) => String((r.data as Record<string, unknown>)[col.slice(2)] ?? '')}
      onOpen={() => {}}
      rangeTools={tools}
    />,
  );
  return { writeText, onWriteCells };
}

describe('RegisterGrid range tools (C3-3)', () => {
  it('selects multiple ranges with Ctrl+click, counts the cells and copies with visible headers', async () => {
    const { writeText } = setup();
    const cells = document.querySelectorAll('[data-cell]');
    fireEvent.click(cells[0]!);
    fireEvent.click(cells[3]!, { ctrlKey: true });
    expect(screen.getByTestId('grid-selection-count')).toHaveTextContent('2');
    fireEvent.click(screen.getByTestId('grid-copy-headers'));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0]![0]).toContain('Risk');
    expect(writeText.mock.calls[0]![0]).not.toContain('title');
  });

  it('opens the context menu without a paste item, and previews a header paste before writing', async () => {
    const { onWriteCells } = setup();
    const grid = screen.getByTestId('register-grid');
    const cells = document.querySelectorAll('[data-cell]');
    fireEvent.click(cells[0]!);
    fireEvent.contextMenu(cells[0]!, { clientX: 10, clientY: 10 });
    expect(screen.getByTestId('grid-menu-copy-headers')).toBeTruthy();
    expect(screen.queryByTestId('grid-menu-paste')).toBeNull();
    fireEvent.keyDown(screen.getByTestId('grid-context-menu'), { key: 'Escape' });

    fireEvent.paste(grid, { clipboardData: { getData: () => 'Probability\tRisk\tNope\nhigh\tNew risk\tx\nlow\tFrozen\ty' } });
    // An unmatched column forces the preview; nothing is written before the confirm.
    expect(await screen.findByTestId('paste-preview')).toBeTruthy();
    expect(onWriteCells).not.toHaveBeenCalled();
    expect(screen.getByTestId('paste-skip-frozen_record')).toBeTruthy();
    fireEvent.click(screen.getByTestId('paste-preview-confirm'));
    await waitFor(() => expect(onWriteCells).toHaveBeenCalled());
    const cellsWritten = (onWriteCells.mock.calls[0]![0] as { code: string; value: unknown }[]);
    expect(cellsWritten).toContainEqual(expect.objectContaining({ code: 'probability', value: 4 }));
    expect(cellsWritten).toContainEqual(expect.objectContaining({ code: 'title', value: 'New risk' }));
  });
});
