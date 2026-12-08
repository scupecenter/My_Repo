import {
  DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor, pointerWithin, rectIntersection, useDraggable, useDroppable, useSensor, useSensors,
  type CollisionDetection, type DragEndEvent, type DragStartEvent, type UniqueIdentifier,
} from '@dnd-kit/core';
import { createContext, useContext, useState, type ElementType, type KeyboardEvent as RKeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { motionReduced } from '@/lib/motion';

/**
 * MO-4: ONE drag and drop for the whole app, on dnd-kit (the native HTML5 drag is being retired file by file). It gives every drag the same
 * look and rules: a ghost that follows the pointer, a dashed placeholder where the item was, the zone under the pointer lit (the screen's own hint
 * says whether the drop is allowed), auto-scroll at the edges, a keyboard drag (M to pick up, arrows to move, Enter to drop, Esc to cancel) and a
 * settle animation (still under reduced motion). The screen decides what a drop means and keeps its own rights checks: this layer only reports
 * "item X was dropped on zone Z" and never decides who may move what.
 */
interface Ctx { overId: string | null; activeId: string | null }
const DndState = createContext<Ctx>({ overId: null, activeId: null });
/** the zone under the dragged item, and the item being dragged (for a screen's drop hint) */
export const useDndState = () => useContext(DndState);

const collide: CollisionDetection = (args) => {
  const p = pointerWithin(args);
  return p.length ? p : rectIntersection(args);
};

export function DndRoot({ onDrop, onActive, children }: {
  onDrop: (itemId: string, zoneId: string) => void;
  /** the id of the item being dragged, or null when the drag ends (a screen shows its hints from it) */
  onActive?: (id: string | null) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [active, setActive] = useState<{ id: string; preview: ReactNode } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
    useSensor(KeyboardSensor, { keyboardCodes: { start: ['KeyM'], cancel: ['Escape'], end: ['Enter', 'NumpadEnter'] } }),
  );
  const done = () => { setActive(null); setOver(null); onActive?.(null); };
  const start = (e: DragStartEvent) => {
    const id = String(e.active.id);
    setActive({ id, preview: (e.active.data.current as { preview?: ReactNode } | undefined)?.preview ?? null });
    onActive?.(id);
  };
  const end = (e: DragEndEvent) => { const z = e.over ? String(e.over.id) : null; done(); if (z) onDrop(String(e.active.id), z); };
  const name = (o: { id: UniqueIdentifier; data: { current?: unknown } }) => (o.data.current as { label?: string } | undefined)?.label ?? String(o.id);
  return (
    <DndState.Provider value={{ overId: over, activeId: active?.id ?? null }}>
      <DndContext sensors={sensors} collisionDetection={collide} onDragStart={start} onDragOver={(e) => setOver(e.over ? String(e.over.id) : null)} onDragEnd={end} onDragCancel={done}
        accessibility={{
          screenReaderInstructions: { draggable: t('dnd.instructions') },
          announcements: {
            onDragStart: ({ active: a }) => t('dnd.picked', { item: name(a) }),
            onDragOver: ({ over: o }) => (o ? t('dnd.over', { zone: name(o) }) : t('dnd.over_none')),
            onDragEnd: ({ over: o }) => (o ? t('dnd.dropped', { zone: name(o) }) : t('dnd.cancelled')),
            onDragCancel: () => t('dnd.cancelled'),
          },
        }}>
        {children}
        <DragOverlay dropAnimation={motionReduced() ? null : { duration: 200, easing: 'cubic-bezier(0.2, 0, 0, 1)' }}>
          {active ? <div className="rounded-md shadow-lg ring-2 ring-accent" data-testid="dnd-ghost" style={{ cursor: 'grabbing' }}>{active.preview}</div> : null}
        </DragOverlay>
      </DndContext>
    </DndState.Provider>
  );
}

/** An item that can be picked up. `preview` is what the ghost shows. `disabled` leaves it a plain element (a read-only board). */
export function DragItem({ id, label, preview, disabled, as, children, className = '', ...rest }: {
  id: string; label?: string; preview?: ReactNode; disabled?: boolean; as?: ElementType; children: ReactNode; className?: string;
} & Record<string, unknown>) {
  const Tag = (as ?? 'div') as ElementType;
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({ id, disabled, data: { preview: preview ?? children, label } });
  return (
    <Tag ref={setNodeRef} {...(disabled ? {} : { ...attributes, ...listeners })} data-dragging={isDragging || undefined}
      className={`${className} ${isDragging ? 'opacity-40 outline-dashed outline-2 outline-line' : ''}`} {...rest}>
      {children}
    </Tag>
  );
}

/** A place an item can be dropped. The screen's own rules say whether the drop is taken; `over` is true while an item is above it. */
export function DropZone({ id, label, as, children, className = '', ...rest }: { id: string; label?: string; as?: ElementType; children: ReactNode; className?: string } & Record<string, unknown>) {
  const Tag = (as ?? 'div') as ElementType;
  const { setNodeRef, isOver } = useDroppable({ id, data: { label } });
  return <Tag ref={setNodeRef} data-over={isOver || undefined} className={className} {...rest}>{children}</Tag>;
}

// ---------------------------------------------------------------------------------------------------------------- sortable (R3-13)
interface SortCtx { ids: string[]; move: (from: string, to: string) => void; horizontal: boolean }
const SortState = createContext<SortCtx>({ ids: [], move: () => {}, horizontal: false });

/**
 * Reorder inside one list (table header columns, settings rows) on the same drag layer: an item is dropped ON another item and takes its place
 * (`onMove(from, to)`: the dragged one goes after `to` when it came from before it, else before it), the insertion line shows which. The keyboard
 * path is the layer's own (M, arrows, Enter, Esc) and, on the item or its handle, Alt + arrow moves it one place at once. The screen keeps its
 * own rules (a pinned or mirrored item is `disabled`) and its own save.
 */
export function SortRoot({ ids, onMove, horizontal = false, children }: { ids: string[]; onMove: (from: string, to: string) => void; horizontal?: boolean; children: ReactNode }) {
  return (
    <SortState.Provider value={{ ids, move: onMove, horizontal }}>
      <DndRoot onDrop={(from, to) => { if (from !== to && ids.includes(from) && ids.includes(to)) onMove(from, to); }}>{children}</DndRoot>
    </SortState.Provider>
  );
}

export type SortHandleProps = Record<string, unknown>;

/**
 * One place of a sortable list. With a function as children the item itself stays a plain element and the function gets the props for the grip
 * (`handle`); with plain children the whole item is the grip. `disabled` makes the item neither draggable nor a place to drop.
 */
export function SortItem({ id, label, disabled, as, children, className = '', ...rest }: {
  id: string; label?: string; disabled?: boolean; as?: ElementType; children: ReactNode | ((handle: SortHandleProps) => ReactNode); className?: string;
} & Record<string, unknown>) {
  const Tag = (as ?? 'div') as ElementType;
  const { ids, move, horizontal } = useContext(SortState);
  const { overId, activeId } = useDndState();
  const drag = useDraggable({ id, disabled, data: { preview: label ?? id, label } });
  const drop = useDroppable({ id, disabled, data: { label } });
  const setRef = (n: HTMLElement | null) => { drag.setNodeRef(n); drop.setNodeRef(n); };
  const insert = !disabled && overId === id && activeId && activeId !== id ? (ids.indexOf(activeId) < ids.indexOf(id) ? 'after' : 'before') : undefined;
  const onKeyDown = (e: RKeyboardEvent) => {
    if (!e.altKey || disabled) return;
    const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
    const k = e.key;
    const step = horizontal
      ? (k === 'ArrowRight' ? (rtl ? -1 : 1) : k === 'ArrowLeft' ? (rtl ? 1 : -1) : 0)
      : (k === 'ArrowDown' ? 1 : k === 'ArrowUp' ? -1 : 0);
    if (!step) return;
    const target = ids[ids.indexOf(id) + step];
    if (!target) return;
    e.preventDefault(); e.stopPropagation();
    move(id, target);
  };
  const grip: SortHandleProps = disabled ? {} : { ref: drag.setActivatorNodeRef, ...drag.attributes, ...drag.listeners, onKeyDown };
  const whole = typeof children !== 'function';
  return (
    <Tag ref={setRef} {...(whole && !disabled ? { ...drag.attributes, ...drag.listeners, onKeyDown } : {})} data-dragging={drag.isDragging || undefined} data-insert={insert}
      className={`${className} ${drag.isDragging ? 'opacity-40' : ''} ${insert ? (horizontal ? (insert === 'after' ? 'border-e-2 border-e-accent' : 'border-s-2 border-s-accent') : (insert === 'after' ? 'border-b-2 border-b-accent' : 'border-t-2 border-t-accent')) : ''}`} {...rest}>
      {typeof children === 'function' ? children(grip) : children}
    </Tag>
  );
}
