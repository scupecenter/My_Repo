import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { useEntityActivity, useEntityFollow, useEntityLabels } from '../../api/entityFeatures';
import { signIn } from '@/test/utils';

/** FR-6b..d: follow, labels and activity by kind and id. */
const wrap = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
};
const U = '00000000-0000-4000-8000-000000000001';

describe('entity follow, labels and activity', () => {
  it('reads labels and activity of a kind that has them and fails for a kind that has none', async () => {
    await signIn('pm');
    const l = renderHook(() => useEntityLabels('site', U), { wrapper: wrap() });
    await waitFor(() => expect(l.result.current.isSuccess).toBe(true));
    const a = renderHook(() => useEntityActivity('task', U), { wrapper: wrap() });
    await waitFor(() => expect(a.result.current.isSuccess).toBe(true));
    const bad = renderHook(() => useEntityLabels('task', U), { wrapper: wrap() });
    await waitFor(() => expect(bad.result.current.isError).toBe(true));
  });

  it('follows and stops following', async () => {
    await signIn('pm');
    const h = renderHook(() => useEntityFollow('site', U), { wrapper: wrap() });
    await h.result.current.follow.mutateAsync();
    await h.result.current.unfollow.mutateAsync();
    const bad = renderHook(() => useEntityFollow('task', U), { wrapper: wrap() });
    await expect(bad.result.current.follow.mutateAsync()).rejects.toBeTruthy();
  });
});
