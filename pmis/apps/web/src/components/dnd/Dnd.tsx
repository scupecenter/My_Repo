import {
  DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor, pointerWithin, rectIntersection, useDraggable, useDroppable, useSensor, useSensors,
  type CollisionDetection, type DragEndEvent, type DragStartEvent, type UniqueIdentifier,
} from '@dnd-kit/core';
import { createContext, useContext, useState, type ElementType, type ReactNode } from 'react';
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
