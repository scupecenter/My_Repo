import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { resetUserStateMock } from '@/mocks/handlers.userState';
import { signIn } from '@/test/utils';
import { PS_KEY, PS_PREFIX, resetPersonalState, usePersonalState } from './personalState';

const wrap = () => { const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>; };

describe('usePersonalState (U-13)', () => {
  beforeEach(() => { localStorage.clear(); resetUserStateMock(); });

  it('accepts only the key shape the server accepts', () => {
    expect(PS_KEY.test('nav.favs')).toBe(true);
    expect(PS_KEY.test('Nav Favs')).toBe(false);
    expect(PS_KEY.test('../x')).toBe(false);
  });

  it('reads the local value first, saves a change locally and on the server, and adopts the server value on a second device', async () => {
    await signIn('pm');
    const first = renderHook(() => usePersonalState<string[]>('nav.favs', []), { wrapper: wrap() });
    expect(first.result.current[0]).toEqual([]);
    act(() => first.result.current[1](['a', 'b']));
    expect(first.result.current[0]).toEqual(['a', 'b']);
    expect(JSON.parse(localStorage.getItem(PS_PREFIX + 'nav.favs')!)).toEqual(['a', 'b']);
    await waitFor(async () => expect((await api.get<{ value: string[]; version: number }>('/me/state/nav.favs')).value).toEqual(['a', 'b']), { timeout: 3000 });
    // a second device: nothing local, the server value arrives
    localStorage.clear();
    const second = renderHook(() => usePersonalState<string[]>('nav.favs', []), { wrapper: wrap() });
    await waitFor(() => expect(second.result.current[0]).toEqual(['a', 'b']));
  });

  it('reset my view removes the values here and on the server', async () => {
    await signIn('pm');
    await api.put('/me/state/nav.favs', { body: { value: ['x'], version: 0 } });
    await api.put('/me/state/theme', { body: { value: 'dark', version: 0 } });
    localStorage.setItem(PS_PREFIX + 'nav.favs', '["x"]');
    await resetPersonalState('nav.');
    expect(localStorage.getItem(PS_PREFIX + 'nav.favs')).toBeNull();
    expect(Object.keys((await api.get<{ items: Record<string, unknown> }>('/me/state')).items)).toEqual(['theme']);
  });
});
