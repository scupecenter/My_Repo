import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { API_BASE } from './client';
import { useGlobalSearch } from './search';

describe('stale search cancellation', () => {
  it('changing the term aborts the previous search; only the last term answers', async () => {
    const seen: string[] = [];
    const aborted: string[] = [];
    server.use(http.get(`${API_BASE}/search`, async ({ request }) => {
      const q = new URL(request.url).searchParams.get('q') ?? '';
      seen.push(q);
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, q === 'old' ? 80 : 5);
        request.signal.addEventListener('abort', () => { aborted.push(q); clearTimeout(timer); resolve(undefined); }, { once: true });
      });
      return HttpResponse.json({ q, groups: [] });
    }));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    const { result, rerender } = renderHook(({ q }) => useGlobalSearch(q), { wrapper, initialProps: { q: 'old' } });
    await waitFor(() => expect(seen).toContain('old'));
    rerender({ q: 'new' });
    await waitFor(() => expect(result.current.data?.q).toBe('new'));
    expect(seen).toEqual(['old', 'new']);
    expect(aborted).toContain('old');
  });
});
