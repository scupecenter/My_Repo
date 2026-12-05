import { useQuery } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

/** B2: the number fields that are warned about (the same list as the server, `duplicate-numbers.ts`). */
export const DUPLICATE_WARNED_FIELDS: Record<string, string[]> = { procurement: ['pr_no', 'po_wo_no'], grid_power: ['pr_no'] };

/**
 * B2: while a PR No. or PO / WO No. is typed, a soft note when another record of the register already holds it. It never blocks the save (warn only);
 * the same warning also shows on the record after it is saved.
 */
export function DuplicateNumberNote({ registerKey, field, value, entityId }: { registerKey: string; field: string; value: unknown; entityId?: string | null }) {
  const { t } = useTranslation();
  const typed = typeof value === 'string' ? value.trim() : '';
  const [settled, setSettled] = useState(typed);
  useEffect(() => { const h = setTimeout(() => setSettled(typed), 400); return () => clearTimeout(h); }, [typed]);
  const q = useQuery({
    queryKey: ['duplicate-number', registerKey, field, settled, entityId ?? null],
    enabled: settled.length > 0,
    queryFn: () => api.get<{ field: string; count: number; sites: string[] }>(`/registers/${registerKey}/duplicate-check`, { query: { field, value: settled, ...(entityId ? { entity_id: entityId } : {}) } }),
  });
  if (!settled || !q.data || q.data.count < 1 || settled !== typed) return null;
  return (
    <p className="mt-1 flex items-center gap-1 text-xs text-waitInk" data-testid={`reg-duplicate-${field}`}>
      <AlertTriangle size={12} aria-hidden />{t('registers.duplicate_number', { count: q.data.count })}{q.data.sites.length ? ` (${q.data.sites.join(', ')})` : ''}
    </p>
  );
}
