import { Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useEditPresence, useRegisterPresence } from '@/api/presence';
import { useUiPresence } from '@/api/presenceUi';

/**
 * The soft "… is editing this …" notice (0.15.246, item 17): shown while another user has the same record or task open for editing.
 * Advisory only; the heartbeat of the caller starts here too, so other viewers of the entity see this caller. Never blocks anything.
 * Shared by the register record editor (kind `record`) and the task drawer (kind `task`).
 * Who is working (0.15.1372): with `presenceKey` (the register key) each editor who is idle gets an Away chip from the register roster;
 * the Settings switch ui.features presence.record turns that off (the notice itself stays).
 */
export function EditingNotice({ kind, id, editing, testid, presenceKey }: { kind: 'record' | 'task'; id: string; editing: boolean; testid: string; presenceKey?: string }) {
  const { t } = useTranslation();
  const editors = useEditPresence(kind, id, editing).data ?? [];
  const awayOn = useUiPresence().record && kind === 'record' && !!presenceKey;
  const roster = useRegisterPresence(presenceKey, awayOn).data ?? [];
  if (!editors.length) return null;
  const awayIds = new Set(roster.filter((r) => r.away).map((r) => r.id));
  return (
    <p className="flex flex-wrap items-center gap-2 rounded-md bg-waitBg p-3 text-sm text-waitInk" data-testid={testid} role="note">
      <Users size={14} aria-hidden />{t(`presence.editing_${kind}`, { names: editors.map((e) => e.display_name).join(t('presence.editing_join')), count: editors.length })}
      {editors.filter((e) => awayIds.has(e.id)).map((e) => (
        <span key={e.id} className="chip bg-card2" data-testid={`${testid}-away-${e.id}`}>{e.display_name}: {t('presence.away')}</span>
      ))}
    </p>
  );
}
