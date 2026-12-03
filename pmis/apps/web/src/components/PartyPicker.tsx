import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePartyPicker, type PartyPickerItem } from '@/api/parties';

/**
 * U-21: one searchable control for "a person or a company" (GET /parties/picker, 2+ characters). Single pick: onPick gets the
 * chosen party and the text clears. Companies are listed only for a caller with the contractors view right (the API leaves them out).
 */
export function PartyPicker({ onPick, kinds, id = 'party-picker' }: { onPick: (p: PartyPickerItem) => void; kinds?: 'person' | 'company'; id?: string }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const found = usePartyPicker(q, kinds).data ?? [];
  return (
    <div data-testid={id}>
      <input className="input" data-testid={`${id}-search`} aria-label={t('picker.search')} placeholder={t('picker.search')} value={q} onChange={(e) => setQ(e.target.value)} />
      {q.trim().length >= 2 && (
        <ul className="card mt-1 max-h-40 overflow-y-auto" role="listbox" aria-label={t('picker.results')}>
          {found.length === 0 && <li className="p-2 text-sm text-mute" data-testid={`${id}-none`}>{t('picker.none')}</li>}
          {found.map((p) => (
            <li key={`${p.party_kind}-${p.id}`}>
              <button type="button" role="option" aria-selected={false} data-testid={`${id}-opt-${p.party_kind}-${p.code ?? p.id}`}
                className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-start text-sm hover:bg-hover" onClick={() => { onPick(p); setQ(''); }}>
                <span>{p.display_name}</span>
                <span className="flex items-center gap-2"><span className="chip bg-card2 text-mute">{t(`picker.kind_${p.party_kind}`)}</span>{p.code && <span className="mono text-xs text-mute">{p.code}</span>}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
