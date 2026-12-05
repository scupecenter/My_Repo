import { useTranslation } from 'react-i18next';

export interface FieldChecklistItem { id: string; label: string; done: boolean }

/**
 * Field mode, the checklist of a task (WH-5, contract 0.15.1605). A tick is queued like a snag photo and sent when there is a connection, with the same door and
 * rights as a tick made online. Items show the state they will have once the waiting ticks are sent. Nothing here is a permission. Shown only while the setting
 * "checklist_outbox" is on.
 */
export function FieldChecklist({ items, canEdit, pending, onTick }: { items: FieldChecklistItem[]; canEdit: boolean; pending: Map<string, boolean>; onTick: (item: FieldChecklistItem, done: boolean) => void }) {
  const { t } = useTranslation();
  const shown = items.map((i) => ({ ...i, done: pending.has(i.id) ? pending.get(i.id)! : i.done, waiting: pending.has(i.id) }));
  const done = shown.filter((i) => i.done).length;
  return (
    <div className="w-full space-y-1" data-testid="field-checklist">
      <p className="text-xs text-mute">{t('fieldChecklist.title')}: {t('fieldChecklist.count', { done, total: shown.length })}</p>
      {shown.length === 0 && <p className="text-sm text-mute">{t('fieldChecklist.none')}</p>}
      <ul className="space-y-1">
        {shown.map((i) => (
          <li key={i.id}>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={i.done} disabled={!canEdit} data-testid="field-checklist-item" onChange={(e) => onTick({ id: i.id, label: i.label, done: items.find((x) => x.id === i.id)!.done }, e.target.checked)} />
              <span className={i.done ? 'line-through text-mute' : ''}>{i.label}</span>
              {i.waiting && <span className="chip bg-waitBg text-waitInk">{t('fieldChecklist.pending')}</span>}
            </label>
          </li>
        ))}
      </ul>
      <p className="text-xs text-mute">{canEdit ? t('fieldChecklist.note') : t('fieldChecklist.read_only')}</p>
    </div>
  );
}
