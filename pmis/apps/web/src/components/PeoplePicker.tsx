import { X } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useEligible } from '@/api/admin';
import type { UserPickerItem } from '@/api/types';
import { EntitySearch, usePeopleSearch, type EntityHit, type EntitySearchHook } from './EntityPicker';

type EligibleCtx = { from?: string; task?: string; site?: string };
/** With `eligible` the list is the people who may hold the task or hand-over (the server narrows it by the typed text). */
const useEligibleSearch: EntitySearchHook<EligibleCtx> = (q, ctx) => {
  const r = useEligible(ctx?.from, q, true, ctx?.task, ctx?.site);
  const hits = useMemo(() => (r.data ?? []).map((u) => ({ id: u.id, label: u.display_name, hint: u.employee_id ?? null, key: u.employee_id ?? u.id, data: u })), [r.data]);
  return { hits, done: r.isSuccess };
};

const asPerson = (h: EntityHit) => h.data as UserPickerItem;

/**
 * Searchable multi-select of registered people (name or ID, 2+ characters). `single` keeps one; `blockId` greys out a person (for example yourself).
 * FR-12: the search box and its list are the shared EntitySearch; this component only keeps the chips and the rules of who may be picked.
 */
export function PeoplePicker({ value, onChange, single, blockId, blockHint, id = 'picker', eligible }: {
  value: UserPickerItem[]; onChange: (v: UserPickerItem[]) => void; single?: boolean; blockId?: string; blockHint?: string; id?: string; eligible?: { from?: string; task?: string; site?: string };
}) {
  const { t } = useTranslation();
  const hasEligible = !!eligible;
  const picked = value.map((v) => v.id);
  const add = (u: UserPickerItem) => onChange(single ? [u] : [...value, u]);
  return (
    <div data-testid={id}>
      <div className="mb-1 flex flex-wrap gap-1">
        {value.map((u) => (
          <span key={u.id} className="chip gap-1 bg-openBg text-openInk" data-testid={`${id}-chip-${u.employee_id}`}>
            {u.display_name} <span className="mono">{u.employee_id}</span>
            <button type="button" aria-label={t('common.remove')} onClick={() => onChange(value.filter((x) => x.id !== u.id))}><X size={12} /></button>
          </span>
        ))}
      </div>
      <EntitySearch id={id} inputTestId={`${id}-search`} optPrefix={id} ariaLabel={t('picker.search')} useSearch={hasEligible ? useEligibleSearch : usePeopleSearch} searchCtx={eligible} inline alwaysList={hasEligible}
        maxHeight="max-h-40" listLabel={t('picker.results')} markPicked={picked} blocked={(h) => (h.id === blockId ? (blockHint ?? '') : undefined)}
        onPick={(h) => { if (h.id !== blockId) add(asPerson(h)); }}
        addAll={single ? undefined : { label: t('assign.add_all'), testId: `${id}-add-all`, onAll: (hs) => onChange([...value, ...hs.filter((h) => h.id !== blockId).map(asPerson)]) }} />
      {blockHint && value.some((v) => v.id === blockId) && <p role="alert" className="text-sm text-lateInk" data-testid={`${id}-blocked`}>{blockHint}</p>}
    </div>
  );
}
