import { act, fireEvent } from '@testing-library/react';

/** jsdom has no layout and no PointerEvent: a pointer drag for dnd-kit needs both, so tests give the two elements a box and a pointer. */
class PointerEventShim extends MouseEvent {
  pointerId: number; isPrimary: boolean; pointerType: string;
  constructor(type: string, init: MouseEventInit & { pointerId?: number; isPrimary?: boolean; pointerType?: string } = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1; this.isPrimary = init.isPrimary ?? true; this.pointerType = init.pointerType ?? 'mouse';
  }
}
const box = (x: number, y: number, w: number, h: number) => ({ x, y, left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, toJSON: () => ({}) }) as DOMRect;
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

/**
 * Drags `from` (a card, or any element inside the draggable) over `to` (a drop zone) with the pointer. With `drop: false` it stops over the
 * zone (to read the drop hint) and returns a function that lets go.
 */
export async function dragTo(from: HTMLElement, to: HTMLElement, opts: { drop?: boolean } = {}): Promise<() => Promise<void>> {
  if (!('PointerEvent' in window)) (window as unknown as { PointerEvent: unknown }).PointerEvent = PointerEventShim;
  const handle = from.closest('li, [data-dragging]') ?? from;
  const real = Element.prototype.getBoundingClientRect;
  const boxes = new Map<Element, DOMRect>([[from, box(0, 0, 100, 40)], [handle, box(0, 0, 100, 40)], [to, box(300, 300, 200, 200)]]);
  Element.prototype.getBoundingClientRect = function (this: Element) { return boxes.get(this) ?? box(0, 0, 0, 0); };
  const ev = (x: number, y: number) => ({ clientX: x, clientY: y, button: 0, pointerId: 1, isPrimary: true, pointerType: 'mouse', bubbles: true });
  fireEvent.pointerDown(from, ev(10, 10));
  fireEvent.pointerMove(document, ev(40, 40));
  await tick();
  fireEvent.pointerMove(document, ev(350, 350));
  await tick();
  const release = async () => { fireEvent.pointerUp(document, ev(350, 350)); await tick(); Element.prototype.getBoundingClientRect = real; };
  if (opts.drop !== false) await release();
  return release;
}
