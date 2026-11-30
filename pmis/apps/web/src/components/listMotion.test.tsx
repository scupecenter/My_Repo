import { act, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { renderApp, signIn } from '@/test/utils';
import { AnimatedValue, FlipList } from './ListMotion';

const set = async (v: { rows: boolean; counters: boolean }) => {
  const cur = await api.get<UiFeaturesSetting>('/settings/ui-features');
  await api.post('/__mock/step-up');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { list_motion: v }, reason: 'test' } });
};
let setKeys: (k: string[]) => void = () => undefined;
function Harness({ start }: { start: string[] }) {
  const [k, set] = useState(start);
  useEffect(() => { setKeys = set; }, [set]);
  return list(k);
}
const list = (keys: string[]) => (
  <FlipList data-testid="l">{keys.map((k) => <li key={k} data-flip-key={k} data-testid={`i-${k}`}>{k}</li>)}</FlipList>
);

describe('list motion (MO-5)', () => {
  const anim = vi.fn();
  beforeEach(() => {
    anim.mockReset();
    (HTMLElement.prototype as unknown as { animate: unknown }).animate = anim;
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as never;
    localStorage.removeItem('pmis.motion');
  });
  afterEach(() => { delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate; });

  it('does nothing while the setting is off', async () => {
    await signIn('pm');
    renderApp(<Harness start={['a', 'b']} />);
    act(() => setKeys(['a', 'b', 'c']));
    expect(anim).not.toHaveBeenCalled();
  });

  it('animates a new row when the setting is on, and not when motion is reduced', async () => {
    await signIn('pm');
    await set({ rows: true, counters: false });
    renderApp(<Harness start={['a', 'b']} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    act(() => setKeys(['a', 'b', 'c']));
    await waitFor(() => expect(anim).toHaveBeenCalled());
    anim.mockReset();
    localStorage.setItem('pmis.motion', 'reduced');
    act(() => setKeys(['a', 'b', 'c', 'd']));
    expect(anim).not.toHaveBeenCalled();
  });

  it('never changes the text of a figure', async () => {
    await signIn('pm');
    await set({ rows: false, counters: true });
    const { rerender } = renderApp(<span data-testid="n"><AnimatedValue value="12%" /></span>);
    expect(screen.getByTestId('n')).toHaveTextContent('12%');
    rerender(<span data-testid="n"><AnimatedValue value="1,300" /></span>);
    expect(screen.getByTestId('n')).toHaveTextContent('1,300');
  });
});
