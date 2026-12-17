import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { formKeys, isAdvanceKey, pageSave } from './formKeys';

function Form({ submit }: { submit: () => void }) {
  return (
    <div data-testid="f" onKeyDown={(e) => formKeys(e, submit)}>
      <input data-testid="a" /><input data-testid="b" /><textarea data-testid="t" />
    </div>
  );
}

describe('E10 keyboard flow', () => {
  it('Enter moves to the next one-line field; Ctrl+Enter and Ctrl+S submit; Enter in a textarea is left alone', async () => {
    const u = userEvent.setup(); const submit = vi.fn();
    render(<Form submit={submit} />);
    await u.click(screen.getByTestId('a'));
    await u.keyboard('{Enter}');
    expect(screen.getByTestId('b')).toHaveFocus();
    await u.keyboard('{Control>}{Enter}{/Control}');
    expect(submit).toHaveBeenCalledTimes(1);
    await u.keyboard('{Control>}s{/Control}');
    expect(submit).toHaveBeenCalledTimes(2);
    await u.click(screen.getByTestId('t'));
    await u.keyboard('{Enter}');
    expect(screen.getByTestId('t')).toHaveFocus();
  });
  it('isAdvanceKey ignores pickers and modifiers', () => {
    const k = { key: 'Enter', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false };
    const combo = document.createElement('input'); combo.setAttribute('role', 'combobox');
    expect(isAdvanceKey(k, combo)).toBe(false);
    expect(isAdvanceKey({ ...k, shiftKey: true }, document.createElement('input'))).toBe(false);
    expect(isAdvanceKey(k, document.createElement('input'))).toBe(true);
  });
  it('Ctrl+S on a page presses the enabled accent -save button, not a disabled one', () => {
    document.body.innerHTML = '<button class="btn btn-accent" data-testid="x-save" disabled></button><button class="btn btn-accent" data-testid="y-save"></button>';
    const hit = vi.fn(); document.querySelector('[data-testid=y-save]')!.addEventListener('click', hit);
    expect(pageSave()).toBe(true); expect(hit).toHaveBeenCalledTimes(1);
    document.body.innerHTML = '';
  });
});
