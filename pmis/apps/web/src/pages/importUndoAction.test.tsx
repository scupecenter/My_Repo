import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { useUndoImportBatch } from '../api/registers';
import { signIn } from '@/test/utils';

/** DI-14 step 2: the undo door needs a reason and an existing batch. */
const wrap = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
};

describe('useUndoImportBatch', () => {
  it('fails for an unknown batch', async () => {
    await signIn('pm');
    const h = renderHook(() => useUndoImportBatch('00000000-0000-4000-8000-000000000009'), { wrapper: wrap() });
    h.result.current.mutate('Wrong file');
    await waitFor(() => expect(h.result.current.isError).toBe(true));
  });
});
