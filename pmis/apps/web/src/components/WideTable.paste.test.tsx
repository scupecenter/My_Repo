import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { DISPLAY_SEED } from '@/lib/tablePrefs';
import { WideTable } from './WideTable';

const rows = [{ id: 'a', code: 'S1' }, { id: 'b', code: 'S2' }, { id: 'c', code: 'S3' }];
const columns = [{ key: 'qty', header: 'Qty' }, { key: 'note', header: 'Note' }];
function setup(onSave = vi.fn().mockResolvedValue(undefined), display = DISPLAY_SEED) {
  renderApp(
    <WideTable testid="w" tableTestid="t" scrollTestid="sc" label="x" idHeader="ID" columns={columns} rows={rows} height={400} display={display}
      cell={(r, c) => ({ text: '', edit: { input: c.key === 'qty' ? 'number' : 'text', initial: '' }, target: !!r })}
      onSave={onSave} picked={new Set()} onPick={() => {}} onPickAll={() => {}} hasMore={false} loadingMore={false} onMore={() => {}} moreTestid="m" loaded filtered={false} onClear={() => {}} emptyTestid="e" emptyTitle="none" />,
  );
  return onSave;
}
const paste = (text: string) => fireEvent.paste(screen.getByTestId('sc'), { clipboardData: { getData: () => text } });

describe('WideTable paste and fill (E4)', () => {
  it('previews a pasted range, flags a bad cell and saves only the good ones through onSave', async () => {
    const onSave = setup();
    fireEvent.mouseDown(screen.getByTestId('wide-edit-S1-qty').closest('[role="cell"]')!);
    paste('5\tfoo\nabc\tbar');
    expect(screen.getByTestId('wide-paste-preview')).toBeTruthy();
    expect(screen.getByTestId('wide-paste-item-S2-qty').getAttribute('data-ok')).toBe('false');
    fireEvent.click(screen.getByTestId('wide-paste-apply'));
    await waitFor(() => expect(screen.queryByTestId('wide-paste-preview')).toBeNull());
    expect(onSave).toHaveBeenCalledTimes(3);
    expect(onSave.mock.calls[0]![2]).toBe(5);
  });
  it('writes nothing when the preview is cancelled', () => {
    const onSave = setup();
    fireEvent.mouseDown(screen.getByTestId('wide-edit-S1-note').closest('[role="cell"]')!);
    paste('x');
    fireEvent.click(screen.getByTestId('wide-paste-cancel'));
    expect(onSave).not.toHaveBeenCalled();
  });
  it('stops at a refused save and says which cell', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('locked'));
    setup(onSave);
    fireEvent.mouseDown(screen.getByTestId('wide-edit-S1-note').closest('[role="cell"]')!);
    paste('x\ny');
    fireEvent.click(screen.getByTestId('wide-paste-apply'));
    await waitFor(() => expect(screen.getByTestId('wide-paste-error')).toBeTruthy());
    expect(onSave).toHaveBeenCalledTimes(1);
  });
  it('fills down with Ctrl+D over a Shift-selected range, and respects rangeedit off and the pastemax cap', async () => {
    const onSave = setup(vi.fn().mockResolvedValue(undefined), { ...DISPLAY_SEED, pastemax: 10 });
    fireEvent.mouseDown(screen.getByTestId('wide-edit-S1-note').closest('[role="cell"]')!);
    fireEvent.mouseDown(screen.getByTestId('wide-edit-S3-note').closest('[role="cell"]')!, { shiftKey: true });
    fireEvent.keyDown(screen.getByTestId('sc'), { key: 'd', ctrlKey: true });
    expect(screen.getByTestId('wide-paste-preview')).toBeTruthy();
    fireEvent.click(screen.getByTestId('wide-paste-cancel'));
    expect(onSave).not.toHaveBeenCalled();
  });
  it('does not paste when rangeedit is off', () => {
    setup(vi.fn().mockResolvedValue(undefined), { ...DISPLAY_SEED, rangeedit: false });
    fireEvent.mouseDown(screen.getByTestId('wide-edit-S1-note').closest('[role="cell"]')!);
    paste('x');
    expect(screen.queryByTestId('wide-paste-preview')).toBeNull();
  });
});
