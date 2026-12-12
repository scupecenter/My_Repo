import { Pin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useIsPinned, useMyDayPinOp, useMyDayPins, type MyDayBoxKey, type MyDayPinKind } from '@/api/myDayPins';

/**
 * C5-12 (0.15.10550): the pin toggle on one item of a My Day box — a task, an approval, a
 * notification, a daily-plan row, a meeting, or a PMO item. One click pins it into the pinned
 * section at the top of the page; one click unpins it. At the declared cap the button says so
 * instead of pinning. Mounted by the My Day page (M5-7) on every pinnable item.
 */
export function MyDayPinToggle({ kind, refId, sourceBox, label }: {
  kind: MyDayPinKind; refId: string; sourceBox: MyDayBoxKey; label: string;
}) {
  const { t } = useTranslation();
  const pinsQ = useMyDayPins();
  const op = useMyDayPinOp();
  const pinned = useIsPinned(kind, refId);
  const limit = pinsQ.data?.pins_limit ?? 20;
  const count = pinsQ.data?.count ?? 0;
  const full = !pinned && count >= limit;
  const toggle = () => {
    if (op.isPending || full) return;
    op.mutate(pinned
      ? { op: 'remove', kind, ref_id: refId }
      : { op: 'add', kind, ref_id: refId, source_box: sourceBox });
  };
  return (
    <button
      type="button"
      onClick={toggle}
      disabled={op.isPending || full}
      aria-pressed={pinned}
      aria-label={`${pinned ? t('myDay.pins_unpin') : t('myDay.pins_pin')}: ${label}`}
      title={full ? t('myDay.pins_full', { limit }) : pinned ? t('myDay.pins_unpin') : t('myDay.pins_pin')}
      data-testid={`my-day-pin-${kind}-${refId}`}
      className="shrink-0 rounded p-1 text-mute hover:bg-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"
    >
      <Pin size={14} aria-hidden fill={pinned ? 'currentColor' : 'none'} className={pinned ? 'text-accent' : undefined} />
    </button>
  );
}
