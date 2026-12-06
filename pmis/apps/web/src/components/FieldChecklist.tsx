import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import type { components } from '@/api/schema';
import { useKept } from '@/lib/useKept';
import type { FieldStore } from '@/lib/fieldOutbox';

type TaskChecklist = components['schemas']['TaskChecklist'];

/**
 * Field mode, Tasks tab: the checklist of one task (a copy is kept on this device), each item ticked or unticked offline; the tick waits in the
 * queue like the snag actions and is sent when the connection returns (see lib/fieldSync.ts).
 */
export function FieldChecklist({ store, cacheHours, taskId, pending, onTick }: {
  store: FieldStore | null;
  cacheHours: number;
  taskId: string;
  /** Number of queued ticks of an item still waiting or needing attention. */
  pending: (itemId: string) => number;
  onTick: (item: { id: string; label: string }, done: boolean) => void;
}) {
  const { t } = useTranslation();
  const cl = useKept<TaskChecklist>(store, `checklist:${taskId}`, cacheHours, true, async () => api.get<TaskChecklist>(`/tasks/${taskId}/checklist`));
  if (cl.isError) return <p role="alert" className="text-sm text-lateInk" data-testid="field-cl-err">{t('field.no_data')}</p>;
  if (!cl.data) return <p className="text-sm text-mute">{t('field.cl_loading')}</p>;
  const d = cl.data.data;
  if (d.items.length === 0) return <p className="text-sm text-mute" data-testid="field-cl-empty">{t('field.cl_empty')}</p>;
  return (
    <ul className="w-full space-y-1" data-testid="field-cl">
      {d.items.map((it) => {
        const n = pending(it.id);
        return (
          <li key={it.id} className="flex items-center gap-2 text-sm" data-testid="field-cl-item">
            <input type="checkbox" data-testid={`field-cl-tick-${it.id}`} checked={it.done} disabled={!d.can_edit} aria-label={it.label}
              onChange={(e) => onTick({ id: it.id, label: it.label }, e.target.checked)} />
            <span className={it.done ? 'text-mute line-through' : ''}>{it.label}</span>
            {n > 0 && <span className="chip bg-waitBg text-waitInk">{t('field.pending', { count: n })}</span>}
          </li>
        );
      })}
    </ul>
  );
}
