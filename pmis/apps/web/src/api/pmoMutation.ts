import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ApiError } from "./client";

/**
 * The one PMO mutation hook: run the mutation and invalidate the
 * surface key (plus any extra keys) when it settles, exactly as each
 * PMO api module did inline.
 */
export function useKeyedMutation<T, V>(key: string, fn: (v: V) => Promise<T>, keys: string[][] = []) {
  const qc = useQueryClient();
  return useMutation<T, ApiError, V>({
    mutationFn: fn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: [key] });
      for (const k of keys) void qc.invalidateQueries({ queryKey: k });
    },
  });
}
