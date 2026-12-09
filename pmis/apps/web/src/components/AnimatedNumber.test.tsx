import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AnimatedMsg, AnimatedNumber, AnimatedText } from './AnimatedNumber';
import { markUserAction, resetCounted, setCountUp } from '@/lib/countUp';
import '@/i18n';

/** Count-up and count-down (Ahmed 2026-12-01 17:45): from zero on open once, steps on a user change, jumps on a background change, off with the switch. */
beforeEach(() => { resetCounted(); setCountUp(true); });
afterEach(() => { localStorage.clear(); });

const text = (id: string) => screen.getByTestId(id).textContent;

describe('AnimatedNumber', () => {
  it('starts at zero, ends on the real value, and says the final value to screen readers while moving', async () => {
    render(<AnimatedNumber value={120} testid="n" k="a" />);
    expect(text('n')).toMatch(/^0/);
    expect(screen.getByTestId('n').querySelector('.sr-only')?.textContent).toBe('120');
    await waitFor(() => expect(text('n')).toBe('120'), { timeout: 3000 });
    expect(screen.getByTestId('n').querySelector('.sr-only')).toBeNull();
  });

  it('shows the value at once when the switch is off, for a missing value, and for a figure already counted on this load', async () => {
    setCountUp(false);
    const r = render(<AnimatedNumber value={55} testid="n" k="b" />);
    expect(text('n')).toBe('55');
    r.unmount();
    setCountUp(true);
    render(<AnimatedNumber value={null} testid="m" />);
    expect(text('m')).toBe('–');
    render(<AnimatedNumber value={7} testid="c1" k="once" />);
    await waitFor(() => expect(text('c1')).toBe('7'), { timeout: 3000 });
    const r2 = render(<AnimatedNumber value={9} testid="c2" k="once" />);
    expect(r2.getByTestId('c2').textContent).toBe('9');
  });

  it('counts down on a user change and jumps on a background change; money counts up on open only', async () => {
    const { rerender } = render(<AnimatedNumber value={12} testid="n" k="d" />);
    await waitFor(() => expect(text('n')).toBe('12'), { timeout: 3000 });
    rerender(<AnimatedNumber value={20} testid="n" k="d" />);       // no user action: jumps
    await waitFor(() => expect(text('n')).toBe('20'));
    act(() => markUserAction());
    rerender(<AnimatedNumber value={9} testid="n" k="d" />);        // user action: steps down to 9
    await waitFor(() => expect(text('n')).toBe('9'), { timeout: 3000 });
    const m = render(<AnimatedNumber value={100} money testid="mon" k="money" />);
    await waitFor(() => expect(m.getByTestId('mon').textContent).toBe('100'), { timeout: 3000 });
    act(() => markUserAction());
    m.rerender(<AnimatedNumber value={40} money testid="mon" k="money" />);
    expect(m.getByTestId('mon').textContent).toBe('40');
  });
});

describe('AnimatedText and AnimatedMsg', () => {
  it('keeps the words, the percent sign, the decimals, the grouping and the Arabic-Indic digits of a formatted figure', async () => {
    render(<><AnimatedText text="45.5%" testid="p" k="p" /><AnimatedText text="٣٬٢١٠" testid="a" k="ar" /><AnimatedText text="1,234 LYD" testid="g" k="g" /><AnimatedText text="–" testid="d" /></>);
    await waitFor(() => { expect(text('p')).toBe('45.5%'); expect(text('a')).toBe('٣٬٢١٠'); expect(text('g')).toBe('1,234 LYD'); }, { timeout: 3000 });
    expect(text('d')).toBe('–');
  });

  it('counts the numbers inside a translated sentence', async () => {
    render(<span data-testid="msg"><AnimatedMsg i18nKey="siteSummary.progress" k="msg" values={{ done: 3, total: 8 }} /></span>);
    await waitFor(() => expect(text('msg')).toBe('3 of 8 stages done'), { timeout: 3000 });
  });
});
