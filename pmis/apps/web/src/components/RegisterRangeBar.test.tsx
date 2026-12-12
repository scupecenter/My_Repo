import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RegisterRangeBar } from '@/components/RegisterRangeBar';
import { renderApp } from '@/test/utils';

const noop = () => {};

describe('register range bar (G3-3)', () => {
  it('announces the selection and its scope, and offers copy, fill, undo and clear', async () => {
    const u = userEvent.setup();
    const onCopy = vi.fn();
    const onFill = vi.fn();
    const onUndo = vi.fn();
    const onClear = vi.fn();
    renderApp(
      <RegisterRangeBar
        cells={6}
        canFill
        note={null}
        progress={null}
        canUndo
        busy={false}
        onCopy={onCopy}
        onFill={onFill}
        onUndo={onUndo}
        onCancel={noop}
        onClear={onClear}
      />,
      { locale: 'en' },
    );
    expect(screen.getByTestId('register-range-count')).toHaveTextContent('Selected 6 cells');
    expect(screen.getByTestId('register-range-count')).toHaveTextContent('loaded page only');
    await u.click(screen.getByTestId('register-range-copy'));
    expect(onCopy).toHaveBeenCalledTimes(1);
    await u.click(screen.getByTestId('register-range-fill'));
    expect(onFill).toHaveBeenCalledTimes(1);
    await u.click(screen.getByTestId('register-range-undo'));
    expect(onUndo).toHaveBeenCalledTimes(1);
    await u.click(screen.getByTestId('register-range-clear'));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
  it('lists the skipped cells by reason', () => {
    renderApp(
      <RegisterRangeBar
        cells={4}
        canFill={false}
        note={{ done: 2, skipped: 2, groups: [{ reason: 'frozen_baseline', count: 2, samples: [] }] }}
        progress={null}
        canUndo={false}
        busy={false}
        onCopy={noop}
        onFill={noop}
        onUndo={noop}
        onCancel={noop}
        onClear={noop}
      />,
      { locale: 'en' },
    );
    expect(screen.getByTestId('register-range-note')).toHaveTextContent('Saved 2 cells, skipped 2');
    expect(screen.getByTestId('register-range-skipped')).toHaveTextContent('Skipped 2');
    expect(screen.getByTestId('register-range-skip-frozen_baseline')).toHaveTextContent('Frozen baseline');
  });
  it('shows progress with a cancel button while a write runs', async () => {
    const u = userEvent.setup();
    const onCancel = vi.fn();
    renderApp(
      <RegisterRangeBar
        cells={10}
        canFill
        note={null}
        progress={{ done: 3, total: 10 }}
        canUndo={false}
        busy
        onCopy={noop}
        onFill={noop}
        onUndo={noop}
        onCancel={onCancel}
        onClear={noop}
      />,
      { locale: 'en' },
    );
    expect(screen.getByTestId('register-range-progress')).toHaveTextContent('Saving: 3 of 10');
    await u.click(screen.getByTestId('register-range-cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
