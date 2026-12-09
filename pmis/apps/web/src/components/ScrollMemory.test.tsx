import { useEffect } from 'react';
import { act, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearExtra, setExtra } from '@/lib/uiExtras';
import { ScrollMemory } from './ScrollMemory';

/** N-114: the list comes back where it was after Back; a new page is not touched; the switch turns it off. */
type Go = (to: string | number) => void;
const hold: { go?: Go } = {};
const register = (f: Go) => { hold.go = f; };
function Nav({ reg }: { reg: (f: Go) => void }) { const n = useNavigate() as unknown as Go; useEffect(() => reg(n)); return null; }
const go: Go = (to) => hold.go?.(to);
const mount = () => render(<MemoryRouter initialEntries={['/sites?q=a']}><Nav reg={register} /><ScrollMemory /><Routes><Route path="*" element={<p>x</p>} /></Routes></MemoryRouter>);
const flush = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  sessionStorage.clear();
  Object.defineProperty(document.documentElement, 'scrollHeight', { value: 5000, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});
afterEach(() => { vi.useRealTimers(); act(() => clearExtra('remember_scroll')); });

describe('scroll memory', () => {
  it('stores the position of a page and restores it on Back, not on a new visit', async () => {
    mount();
    act(() => { Object.defineProperty(window, 'scrollY', { value: 1200, configurable: true }); window.dispatchEvent(new Event('scroll')); });
    await flush(200);
    expect(sessionStorage.getItem('sham.scroll.page./sites?q=a')).toBe('1200');
    act(() => go('/site/1'));
    await flush(50);
    expect(window.scrollTo).not.toHaveBeenCalled();
    act(() => go(-1));
    await flush(50);
    expect(window.scrollTo).toHaveBeenCalledWith(0, 1200);
  });

  it('does nothing when the person switched it off', async () => {
    act(() => setExtra('remember_scroll', false));
    sessionStorage.setItem('sham.scroll.page./sites?q=a', '900');
    mount();
    act(() => go('/site/1'));
    act(() => go(-1));
    await flush(100);
    expect(window.scrollTo).not.toHaveBeenCalled();
  });
});
