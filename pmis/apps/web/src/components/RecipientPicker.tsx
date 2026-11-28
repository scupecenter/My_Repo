import { useState } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePicker } from '@/api/admin';
import type { UserPickerItem } from '@/api/types';

/** Pick 1 to 20 people of the system by name (Report Center send and schedule). There is no free address field: only system users can receive a report. */
export function RecipientPicker({ picked, onChange, testid }: { picked: UserPickerItem[]; onChange: (p: UserPickerItem[]) => void; testid: string }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const found = usePicker(q);
  const add = (u: UserPickerItem) => { if (picked.length < 20 && !picked.some((p) => p.id === u.id)) onChange([...picked, u]); setQ(''); };
  return (
    <div className="space-y-2">
      <label className="block text-sm">{t('reportCenter.recipients')}
        <input className="input block w-full" data-testid={`${testid}-q`} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('reportCenter.recipients_ph')} />
      </label>
      {!!found.data?.length && (
        <ul className="card max-h-40 overflow-y-auto text-sm" data-testid={`${testid}-found`}>
          {found.data.map((u) => <li key={u.id}><button type="button" className="w-full p-2 text-start hover:bg-card2" data-testid={`${testid}-add-${u.id}`} onClick={() => add(u)}>{u.display_name}</button></li>)}
        </ul>
      )}
      <ul className="flex flex-wrap gap-1" data-testid={`${testid}-picked`}>
        {picked.map((u) => (
          <li key={u.id} className="chip border border-line bg-card">{u.display_name}
            <button type="button" className="ms-1" aria-label={t('reportCenter.remove', { name: u.display_name })} onClick={() => onChange(picked.filter((p) => p.id !== u.id))}><X size={12} /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}
