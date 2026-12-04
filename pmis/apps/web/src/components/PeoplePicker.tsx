import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEligible, usePicker } from '@/api/admin';
import { useMe } from '@/api/hooks';
import type { EligibleUserItem, UserPickerItem } from '@/api/types';
import { Chooser, type ChooserOption } from '@/components/ui/Chooser';

/**
 * Searchable multi-select of registered people (name or ID, 2+ characters). `single` keeps one; `blockId` greys out a person (for example yourself).
 * It is a caller of the one Chooser (chips with "+N", keyboard, recents); the people lookup and the eligibility rules are unchanged.
 */
export function PeoplePicker({ value, onChange, single, blockId, blockHint, id = 'picker', eligible }: {
  value: UserPickerItem[]; onChange: (v: UserPickerItem[]) => void; single?: boolean; blockId?: string; blockHint?: string; id?: string; eligible?: { from?: string; task?: string; site?: string };
}) {
  const { t, i18n } = useTranslation();
  const me = useMe(true).data?.user.id;
  const [q, setQ] = useState('');
  const own = usePicker(eligible ? '' : q);
  const el = useEligible(eligible?.from, q, !!eligible, eligible?.task, eligible?.site);
  const raw: (UserPickerItem & { department?: EligibleUserItem['department'] })[] = (eligible ? el.data : own.data) ?? [];
  // Display order only: the signed-in person first (marked "(me)"); in the assign lists the rest sit under their department, in the server's name order within each.
  const ar = i18n.language.startsWith('ar');
  const team = (u: (typeof raw)[number]) => (u.department ? (ar && u.department.name_ar ? u.department.name_ar : u.department.name_en) : t('picker.no_team'));
  const rest = raw.filter((u) => u.id !== me);
  const found = [...raw.filter((u) => u.id === me), ...(eligible ? [...rest].sort((a, b) => Number(!a.department) - Number(!b.department) || team(a).localeCompare(team(b))) : rest)];
  const picked = new Set(value.map((v) => v.id));
  const byId = new Map<string, UserPickerItem>([...value, ...found].map((u) => [u.id, u]));
  const toOption = (u: UserPickerItem): ChooserOption => ({
    id: u.id, label: u.id === me ? `${u.display_name} ${t('picker.me')}` : u.display_name, group: eligible && u.id !== me ? team(u) : undefined, hint: u.employee_id ?? undefined, search: u.employee_id ?? undefined,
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
      {blockHint && value.some((v) => v.id === blockId) && <p role="alert" className="text-sm text-lateInk" data-testid={`${id}-blocked`}>{blockHint}</p>}
    </div>
  );
}
