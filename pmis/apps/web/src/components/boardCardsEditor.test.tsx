import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { BoardCardsEditor } from './BoardCardsEditor';

describe('Settings: default card fields per register board (0993)', () => {
  it('ticks a field of a register into its list, and removes the register entry when none is left', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const onChange = vi.fn();
    renderApp(<BoardCardsEditor value={{}} onChange={onChange} />);
    const box = await waitFor(() => {
      const el = document.querySelector('[data-testid^="ui-board-card-"]') as HTMLInputElement | null;
      expect(el).not.toBeNull();
      return el!;
    }, { timeout: 4000 });
    const [key, ...rest] = box.getAttribute('data-testid')!.replace('ui-board-card-', '').split('-');
    const code = rest.join('-');
    await u.click(box);
    expect(onChange).toHaveBeenCalledWith({ [key!]: [code] });
    expect(screen.getByTestId('ui-board-cards')).toBeInTheDocument();
  });
  it('shows a ticked field as ticked and unticking it removes the entry', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const onChange = vi.fn();
    const first = renderApp(<BoardCardsEditor value={{}} onChange={() => undefined} />);
    const probe = await waitFor(() => {
      const el = document.querySelector('[data-testid^="ui-board-card-"]') as HTMLInputElement | null;
      expect(el).not.toBeNull();
      return el!.getAttribute('data-testid')!;
    }, { timeout: 4000 });
    first.unmount();
    const [key, ...rest] = probe.replace('ui-board-card-', '').split('-');
    const code = rest.join('-');
    renderApp(<BoardCardsEditor value={{ [key!]: [code] }} onChange={onChange} />);
    const box = (await screen.findByTestId(probe)) as HTMLInputElement;
    expect(box.checked).toBe(true);
    await u.click(box);
    expect(onChange).toHaveBeenCalledWith({});
  });
});
