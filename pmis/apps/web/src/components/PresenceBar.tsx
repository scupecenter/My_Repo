import { Eye, Lock, Pencil } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLockedRecordPresence } from '@/api/presenceLocks';

/**
 * The presence bar of a locked record (contract 0.15.10461): who is viewing or editing it now, which field each one edits,
 * and the early lock warning for an editor whose record is being locked while they edit. Display only — it never blocks
 * anyone, and the draft is kept when the lock lands.
 */
export function PresenceBar({ kind, id, editing, field, testid }: { kind: 'site' | 'company' | 'snag' | 'document'; id: string; editing: boolean; field?: string; testid: string }) {
  const { t } = useTranslation();
  const presence = useLockedRecordPresence(kind, id, editing, field);
  const editors = presence.data?.editors ?? [];
  const lock = presence.data?.lock;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" data-testid={testid}>
      {lock?.locked && (
        <span className="chip bg-lockBg text-lockInk" data-testid={`${testid}-lock-warning`}>
          <Lock size={14} /> {t('record_presence.lock_warning', { by: lock.locked_by ?? '', reason: lock.reason ?? '' })}
        </span>
      )}
      {editors.map((e) => (
        <span key={e.id} className="chip" data-testid={`${testid}-editor-${e.id}`} title={e.editing_field ? t('record_presence.editing_field', { field: e.editing_field }) : undefined}>
          {e.editing_field ? <Pencil size={14} /> : <Eye size={14} />} {e.display_name}{e.editing_field ? ` — ${e.editing_field}` : ''}
        </span>
      ))}
      {!editors.length && !lock?.locked && <span className="text-mute">{t('record_presence.nobody')}</span>}
    </div>
  );
}
