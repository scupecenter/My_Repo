import { ArrowDown, ArrowUp, GripVertical, Pin, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useMyDay } from '@/api/myDay';
import { useMyDayPinOp, useMyDayPins, type MyDayBoxKey, type MyDayPin } from '@/api/myDayPins';
import { moveItem, usePointerReorder } from '@/lib/usePointerReorder';

/** The i18n key of each box label (the badge on a pin, the rows of the order panel). */
export const MY_DAY_BOX_LABEL_KEY: Record<MyDayBoxKey, string> = {
  late: 'myDay.box_late', due_today: 'myDay.box_due_today', awaiting: 'myDay.box_awaiting',
  followed: 'myDay.box_followed', daily_plan: 'myDay.box_daily_plan', inbox: 'myDay.box_inbox',
  meetings: 'myDay.box_meetings', gate_decisions: 'myDay.box_gate_decisions',
  pmo_approvals: 'myDay.box_pmo_approvals', benefit_reviews: 'myDay.box_benefit_reviews',
  risk_escalations: 'myDay.box_risk_escalations',
};

/**
 * C5-12 (0.15.10550): the pinned section at the top of the My Day page (M5-7, /my-work/my-day).
 * Tasks and PMO items share one order (drag it, or move a pin with the arrow keys — the up/down
 * buttons are the keyboard alternative and work on touch too). Every pin carries its source badge
 * (the box it came from). A pin whose item is gone, hidden by a lost right, or sourceless still
 * shows — greyed, with its reason — so it can be unpinned instead of vanishing silently. Hidden
 * when the My Day strip is off; renders nothing on its own.
 */
export function MyDayPinsSection() {
  const { t } = useTranslation();
  const dayQ = useMyDay();
  const pinsQ = useMyDayPins(dayQ.data?.enabled !== false);
  const op = useMyDayPinOp();
  const pins = pinsQ.data?.pins ?? [];
  const reorder = usePointerReorder(pins, (next) =>
    op.mutate({ op: 'reorder', pins: next.map((p) => ({ kind: p.kind, ref_id: p.ref_id })) }));
  if (dayQ.data?.enabled === false) return null;
  const boxLabel = (k: MyDayBoxKey) => t(MY_DAY_BOX_LABEL_KEY[k]);
  const move = (i: number, dir: -1 | 1) => {
    const to = i + dir;
    if (to < 0 || to >= pins.length || op.isPending) return;
    const next = moveItem(pins, i, to);
    op.mutate({ op: 'reorder', pins: next.map((p) => ({ kind: p.kind, ref_id: p.ref_id })) });
  };
  const unpin = (p: MyDayPin) => op.mutate({ op: 'remove', kind: p.kind, ref_id: p.ref_id });
  return (
    <section className="card space-y-2 p-4" aria-label={t('myDay.pins_title')} data-testid="my-day-pins-section">
      <div className="flex items-center gap-2">
        <Pin size={18} aria-hidden />
        <h2 className="font-bold">{t('myDay.pins_title')}</h2>
        <span className="ms-auto text-sm text-mute" data-testid="my-day-pins-count">
          {pinsQ.isLoading ? '…' : t('myDay.pins_count', { count: pins.length, limit: pinsQ.data?.pins_limit ?? 20 })}
        </span>
      </div>
      {pinsQ.isLoading && <p className="text-sm text-mute">{t('myDay.pins_loading')}</p>}
      {pinsQ.isError && (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-lateInk">
          {t('myDay.pins_failed')}
          <button type="button" className="btn" data-testid="my-day-pins-retry" onClick={() => void pinsQ.refetch()}>{t('myDay.pins_retry')}</button>
        </p>
      )}
      {!pinsQ.isLoading && !pinsQ.isError && pins.length === 0 && (
        <p className="text-sm text-mute" data-testid="my-day-pins-empty">{t('myDay.pins_empty')}</p>
      )}
      {!pinsQ.isLoading && !pinsQ.isError && pins.length > 0 && (
        <ul className="space-y-1" data-testid="my-day-pins-list">
          {reorder.shown.map((p, i) => (
            <li
              key={`${p.kind}:${p.ref_id}`}
              data-reorder-row
              data-testid={`my-day-pin-row-${p.kind}-${p.ref_id}`}
              className={`flex items-center gap-1 rounded px-1 py-1 text-sm ${reorder.dragIndex === i ? 'bg-hover' : ''} ${p.resolved ? '' : 'opacity-60'}`}
            >
              <span
                {...reorder.handleProps(i)}
                aria-hidden
                data-testid={`my-day-pin-drag-${p.kind}-${p.ref_id}`}
                className="shrink-0 cursor-grab touch-none rounded p-1 text-mute hover:bg-hover active:cursor-grabbing"
              >
                <GripVertical size={14} aria-hidden />
              </span>
              <span className="chip shrink-0" data-testid={`my-day-pin-source-${p.kind}-${p.ref_id}`}>{boxLabel(p.source_box)}</span>
              {p.resolved && p.link ? (
                <Link to={p.link} className="min-w-0 flex-1 truncate hover:underline" data-testid={`my-day-pin-link-${p.kind}-${p.ref_id}`}>{p.label}</Link>
              ) : (
                <span className="min-w-0 flex-1 truncate" data-testid={`my-day-pin-unresolved-${p.kind}-${p.ref_id}`}>
                  {p.reason === 'no_source' ? t('myDay.pins_no_source') : t('myDay.pins_gone')}
                </span>
              )}
              {p.resolved && p.kind === 'approval' && p.level_kind === 'approve' && (
                <span className="chip shrink-0" data-testid={`my-day-pin-level-${p.kind}-${p.ref_id}`}>{t('myDay.pins_approve')}</span>
              )}
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0 || op.isPending} aria-label={t('nav.move_up')} data-testid={`my-day-pin-up-${p.kind}-${p.ref_id}`} className="rounded p-1 text-mute hover:bg-hover disabled:opacity-40">
                <ArrowUp size={12} aria-hidden />
              </button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === pins.length - 1 || op.isPending} aria-label={t('nav.move_down')} data-testid={`my-day-pin-down-${p.kind}-${p.ref_id}`} className="rounded p-1 text-mute hover:bg-hover disabled:opacity-40">
                <ArrowDown size={12} aria-hidden />
              </button>
              <button type="button" onClick={() => unpin(p)} disabled={op.isPending} aria-label={`${t('myDay.pins_unpin')}: ${p.label ?? ''}`} data-testid={`my-day-pin-unpin-${p.kind}-${p.ref_id}`} className="rounded p-1 text-mute hover:bg-hover">
                <X size={12} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {pins.length > 0 && <p className="text-xs text-mute">{t('myDay.pins_hint')}</p>}
    </section>
  );
}
