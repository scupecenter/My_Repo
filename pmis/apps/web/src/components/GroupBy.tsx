import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { loadPref, savePref } from '@/lib/localPref';

/**
 * Uniformity (items 3, 7, 8): the same "Group by" the table standard has (TA-2), for the lists that are not a StandardTable: the approvals list,
 * the daily plan, the workload list, the site snags and the task grid. The choice is kept per screen on this device under the same key the
 * table standard uses (`tbl-group:<screen>`), every group folds, and the header shows the name and the count. Presentation only: it
 * groups the rows the screen already loaded and never changes what the list may show.
 */
export type GroupOption<T> = { id: string; label: string; of: (r: T) => string };

export function useGroupBy<T>(screen: string, options: GroupOption<T>[], testid: string) {
  const { t } = useTranslation();
  const key = `tbl-group:${screen}`;
  const [id, setId] = useState<string>(() => loadPref<string>(key, ''));
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const opt = options.find((o) => o.id === id);
  const pick = (v: string) => { setId(v); setFolded(new Set()); savePref(key, v); };
  const toggle = (g: string) => setFolded((f) => { const n = new Set(f); if (n.has(g)) n.delete(g); else n.add(g); return n; });
  const picker: ReactNode = (
    <label className="flex items-center gap-1 text-xs text-mute" title={t('tstd.group_hint')}>
      <span>{t('tstd.group_by')}</span>
      <select className="input w-auto py-1" data-testid={`${testid}-group`} aria-label={t('tstd.group_by')} value={opt ? opt.id : ''} onChange={(e) => pick(e.target.value)}>
        <option value="">{t('tstd.group_none')}</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </label>
  );
  /** The rows in their groups (first appearance order), or null while no grouping is chosen. */
  const group = (rows: T[]): [string, T[]][] | null => {
    if (!opt) return null;
    const m = new Map<string, T[]>();
    for (const r of rows) { const k = opt.of(r).trim(); m.set(k, [...(m.get(k) ?? []), r]); }
    return [...m.entries()];
  };
  return { groupId: opt?.id ?? '', picker, group, folded, toggle };
}

/** The header row of one group: a fold button with the name, and the count. */
export function GroupHead({ testid, name, count, folded, onToggle, as: Tag = 'div' }: { testid: string; name: string; count: number; folded: boolean; onToggle: () => void; as?: 'div' | 'li' }) {
  const { t } = useTranslation();
  return (
    <Tag data-testid={`${testid}-group-${name}`} className="flex items-center gap-2 border-b border-line bg-card2 px-2 py-1 text-sm font-medium">
      <button type="button" className="flex items-center gap-1" aria-expanded={!folded} data-testid={`${testid}-group-toggle-${name}`} onClick={onToggle}>
        <span aria-hidden>{folded ? (document.dir === 'rtl' ? '◂' : '▸') : '▾'}</span>
        <span dir="auto">{name || t('tstd.group_blank')}</span>
      </button>
      <span className="chip" data-testid={`${testid}-group-count-${name}`}>{count}</span>
    </Tag>
  );
}

/** Splits rows into the visible list for a plain loop: with a grouping, header entries and the rows of the groups that are not folded. */
export function useFlat<T>(grouped: [string, T[]][] | null, rows: T[], folded: Set<string>): ({ head: string; count: number } | { row: T })[] {
  return useMemo(() => {
    if (!grouped) return rows.map((row) => ({ row }));
    return grouped.flatMap(([g, list]) => [{ head: g, count: list.length } as const, ...(folded.has(g) ? [] : list.map((row) => ({ row })))]);
  }, [grouped, rows, folded]);
}
