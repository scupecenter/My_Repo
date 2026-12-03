import { useQuery } from '@tanstack/react-query';
import { snapshotFresh, type FieldStore } from './fieldOutbox';

/** Reads online and keeps the answer; when the read fails (no connection) the kept answer is returned if it is still fresh. */
export function useKept<T>(store: FieldStore | null, key: string, cacheHours: number, enabled: boolean, read: () => Promise<T>) {
  return useQuery<{ data: T; at: string | null; offline: boolean } | null>({
    queryKey: ['field', key, !!store], enabled: enabled && !!store, retry: false, staleTime: 15_000,
    queryFn: async () => {
      try {
        const data = await read();
        await store!.putSnapshot(key, data);
        return { data, at: null, offline: false };
      } catch (e) {
        const snap = await store!.getSnapshot(key);
        if (snapshotFresh(snap, cacheHours)) return { data: snap!.data as T, at: snap!.at, offline: true };
        throw e;
      }
    },
  });
}
