import { useEffect, useState } from 'react';
import { api } from './client';
import type { FieldRules } from '@/lib/fieldRules';

type Item = { id: string };
/**
 * E8: the live "unique" hint. For each column with the unique rule and a value the person has typed, asks the register list (same visibility as the list)
 * whether another record already has it, after a short pause. The database checks every record on save; this only tells the person early.
 */
export function useUniqueHints(registerKey: string, fields: { code: string; rules?: unknown }[], data: Record<string, unknown>, ownId: string | undefined, enabled: boolean): Record<string, true> {
  const [dup, setDup] = useState<Record<string, true>>({});
  const watch = fields.filter((f) => (f.rules as FieldRules | undefined)?.unique).map((f) => f.code);
  const sig = JSON.stringify(watch.map((c) => [c, data[c] ?? null]));
  useEffect(() => {
    if (!enabled || !watch.length) return;
    let live = true;
    const h = setTimeout(async () => {
      const out: Record<string, true> = {};
      for (const c of watch) {
        const v = data[c];
        if (v === undefined || v === null || v === '' || typeof v === 'object') continue;
        try {
          const r = await api.get<{ items: Item[] }>(`/registers/${registerKey}/records`, { query: { field: c, value: String(v), limit: 2 } });
          if (r.items.some((x) => x.id !== ownId)) out[c] = true;
        } catch { /* the save checks again */ }
      }
      if (live) setDup(out);
    }, 400);
    return () => { live = false; clearTimeout(h); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, registerKey, ownId, enabled]);
  return enabled ? dup : {};
}
