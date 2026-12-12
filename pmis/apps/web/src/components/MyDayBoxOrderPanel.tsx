import { ArrowDown, ArrowUp, GripVertical, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useMyDayPrefs, useSaveMyDayPrefs, type MyDayBoxKey } from '@/api/myDayPins';
import { DEFAULT_BOX_ORDER, applyBoxOrder } from '@/lib/myDayBoxes';
import { moveItem, usePointerReorder } from '@/lib/usePointerReorder';
import { MY_DAY_BOX_LABEL_KEY } from './MyDayPinsSection';

/**
 * C5-12 (0.15.10551): the box-order panel of the My Day page (M5-7, /my-work/my-day). The page
 * passes its visible boxes; the panel lists them in the saved order and lets the user reorder
 * them — pointer drag (mouse, touch, pen) or the up/down buttons, the keyboard alternative — and
 * restore the default order. Boxes hidden now keep their saved places (they come back where they
 * were). The page itself renders its boxes through applyBoxOrder, so the order applies on every
 * load. Renders nothing on its own.
 */
export function MyDayBoxOrderPanel({ boxes }: { boxes: MyDayBoxKey[] }) {
  const { t } = useTranslation();
  const prefsQ = useMyDayPrefs();
  const save = useSaveMyDayPrefs();
  const saved = prefsQ.data?.box_order ?? [];
  const shown = applyBoxOrder(saved, boxes);
  const commit = (nextShown: MyDayBoxKey[]) => {
    const hidden = DEFAULT_BOX_ORDER.filter((k) => !boxes.includes(k));
    const hiddenOrdered = [...saved.filter((k) => hidden.includes(k)), ...hidden.filter((k) => !saved.includes(k))];
    save.mutate({ box_order: [...nextShown, ...hiddenOrdered] });
  };
  const reorder = usePointerReorder(shown, commit);
  const move = (i: number, dir: -1 | 1) => {
    const to = i + dir;
    if (to < 0 || to >= shown.length || save.isPending) return;
    commit(moveItem(shown, i, to));
  };
  const isDefault = saved.length === 0;
  return (
    <section className="card space-y-2 p-4" aria-label={t('myDay.order_title')} data-testid="my-day-order-panel">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-bold">{t('myDay.order_title')}</h2>
        <button
          type="button"
          onClick={() => save.mutate({ box_order: [] })}
          disabled={isDefault || save.isPending}
          data-testid="my-day-order-reset"
          className="btn ms-auto flex items-center gap-1 disabled:opacity-40"
        >
          <RotateCcw size={14} aria-hidden />
          {t('myDay.order_reset')}
        </button>
      </div>
      <p className="text-sm text-mute">{t('myDay.order_hint')}</p>
      {prefsQ.isLoading && <p className="text-sm text-mute">{t('myDay.pins_loading')}</p>}
      {!prefsQ.isLoading && shown.length === 0 && (
        <p className="text-sm text-mute" data-testid="my-day-order-empty">{t('myDay.order_empty')}</p>
      )}
      {!prefsQ.isLoading && shown.length > 0 && (
        <ul className="space-y-1" data-testid="my-day-order-list">
          {reorder.shown.map((k, i) => (
            <li
              key={k}
              data-reorder-row
              data-testid={`my-day-order-row-${k}`}
              className={`flex items-center gap-1 rounded px-1 py-1 text-sm ${reorder.dragIndex === i ? 'bg-hover' : ''}`}
            >
              <span
                {...reorder.handleProps(i)}
                aria-hidden
                data-testid={`my-day-order-drag-${k}`}
                className="shrink-0 cursor-grab touch-none rounded p-1 text-mute hover:bg-hover active:cursor-grabbing"
              >
                <GripVertical size={14} aria-hidden />
              </span>
              <span className="min-w-0 flex-1 truncate">{t(MY_DAY_BOX_LABEL_KEY[k])}</span>
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0 || save.isPending} aria-label={t('nav.move_up')} data-testid={`my-day-order-up-${k}`} className="rounded p-1 text-mute hover:bg-hover disabled:opacity-40">
                <ArrowUp size={12} aria-hidden />
              </button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === shown.length - 1 || save.isPending} aria-label={t('nav.move_down')} data-testid={`my-day-order-down-${k}`} className="rounded p-1 text-mute hover:bg-hover disabled:opacity-40">
                <ArrowDown size={12} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
