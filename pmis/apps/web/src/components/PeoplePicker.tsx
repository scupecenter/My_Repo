import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEligible, usePicker } from '@/api/admin';
import type { UserPickerItem } from '@/api/types';
import { Chooser, type ChooserOption } from '@/components/ui/Chooser';
import { PlainInput } from '@/components/fieldTypeLibrary';

/**
 * Searchable multi-select of registered people (name or ID, 2+ characters). `single` keeps one; `blockId` greys out a person (for example yourself).
 * It is a caller of the one Chooser (chips with "+N", keyboard, recents); the people lookup and the eligibility rules are unchanged.
 */
export function PeoplePicker({ value, onChange, single, blockId, blockHint, id = 'picker', eligible }: {
  value: UserPickerItem[]; onChange: (v: UserPickerItem[]) => void; single?: boolean; blockId?: string; blockHint?: string; id?: string; eligible?: { from?: string; task?: string; site?: string };
}) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const own = usePicker(eligible ? '' : q);
  const el = useEligible(eligible?.from, q, !!eligible, eligible?.task, eligible?.site);
  const found = (eligible ? el.data : own.data) ?? [];
  const picked = new Set(value.map((v) => v.id));
  const byId = new Map<string, UserPickerItem>([...value, ...found].map((u) => [u.id, u]));
  const toOption = (u: UserPickerItem): ChooserOption => ({
    id: u.id, label: u.display_name, hint: u.employee_id ?? undefined, search: u.employee_id ?? undefined,
    disabled: picked.has(u.id) || u.id === blockId, badge: u.id === blockId && blockHint ? <span className="text-xs text-lateInk">{blockHint}</span> : undefined,
  });
  const addable = found.filter((u) => !picked.has(u.id) && u.id !== blockId);
  const add = (u: UserPickerItem) => onChange(single ? [u] : [...value, u]);
  return (
    <div data-testid={id}>
      <Chooser
        testid={`${id}-search`} label={t('picker.search')} placeholder={t('picker.search')} emptyText={t('picker.none')}
        multiple inline remote minQuery={eligible ? 0 : 2} onQuery={setQ}
        options={found.map(toOption)} selected={value.map((u) => ({ id: u.id, label: u.display_name }))}
        onPick={(o) => { const u = byId.get(o.id); if (u) add(u); }}
        onRemove={(o) => onChange(value.filter((x) => x.id !== o.id))}
        optionTestId={(o) => `${id}-opt-${byId.get(o.id)?.employee_id ?? o.id}`}
        chipTestId={(o) => `${id}-chip-${byId.get(o.id)?.employee_id ?? o.id}`}
        chipLabel={(o) => <>{o.label} <span className="mono">{byId.get(o.id)?.employee_id}</span></>}
        footer={!single && addable.length > 1 ? <button type="button" className="btn mt-1" data-testid={`${id}-add-all`} onClick={() => { onChange([...value, ...addable]); setQ(''); }}>{t('assign.add_all')}</button> : undefined}
      />
      <div className="mb-1 flex flex-wrap gap-1">
        {value.map((u) => (
          <span key={u.id} className="chip gap-1 bg-openBg text-openInk" data-testid={`${id}-chip-${u.employee_id}`}>
            {u.display_name} <span className="mono">{u.employee_id}</span>
            <button type="button" aria-label={t('common.remove')} onClick={() => onChange(value.filter((x) => x.id !== u.id))}><X size={12} /></button>
          </span>
        ))}
      </div>
      <PlainInput type="text" code="field" value={q} onChange={(nv) => setQ(nv)} extra={{ className: "input", testid: `${id}-search`, 'aria-label': t('picker.search'), placeholder: t('picker.search') }} />
      {(eligible || q.trim().length >= 2) && (
        <>
        {!single && found.filter((u) => !picked.has(u.id) && u.id !== blockId).length > 1 && (
          <button type="button" className="btn mt-1" data-testid={`${id}-add-all`} onClick={() => { onChange([...value, ...found.filter((u) => !picked.has(u.id) && u.id !== blockId)]); setQ(''); }}>{t('assign.add_all')}</button>
        )}
        <ul className="card mt-1 max-h-40 overflow-y-auto" role="listbox" aria-label={t('picker.results')}>
          {found.length === 0 && <li className="p-2 text-sm text-mute">{t('picker.none')}</li>}
          {found.map((u) => {
            const blocked = u.id === blockId;
            return (
              <li key={u.id}>
                <button type="button" role="option" aria-selected={picked.has(u.id)} disabled={picked.has(u.id) || blocked} title={blocked ? blockHint : undefined} data-testid={`${id}-opt-${u.employee_id}`}
                  className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-start text-sm hover:bg-hover disabled:opacity-50" onClick={() => { add(u); setQ(''); }}>
                  <span>{u.display_name}{blocked && blockHint ? <span className="ms-2 text-xs text-lateInk">{blockHint}</span> : null}</span><span className="mono text-xs text-mute">{u.employee_id}</span>
                </button>
              </li>
            );
          })}
        </ul>
        </>
      )}
      {blockHint && value.some((v) => v.id === blockId) && <p role="alert" className="text-sm text-lateInk" data-testid={`${id}-blocked`}>{blockHint}</p>}
    </div>
  );
}
