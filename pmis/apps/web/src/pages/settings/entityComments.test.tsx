import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { useEntityComments } from '../../api/entityFeatures';
import { signIn } from '@/test/utils';

/** FR-6: one comment reader for every kind with the comments feature. */
const wrap = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
};

describe('useEntityComments', () => {
  it('reads the thread of a kind that has comments and fails for a kind that has none', async () => {
    await signIn('pm');
    const ok = renderHook(() => useEntityComments('task', '00000000-0000-4000-8000-000000000001'), { wrapper: wrap() });
    await waitFor(() => expect(ok.result.current.isSuccess).toBe(true));
    expect(ok.result.current.data?.items).toEqual([]);
    const bad = renderHook(() => useEntityComments('site', '00000000-0000-4000-8000-000000000001'), { wrapper: wrap() });
    await waitFor(() => expect(bad.result.current.isError).toBe(true));
  });
});
