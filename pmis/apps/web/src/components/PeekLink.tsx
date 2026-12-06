import { createContext, useContext, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

/** R3-25 (LH-10): one record the side panel peeks at, and the label the trail shows for it. */
export interface PeekTarget { key: string; id: string; label: string }
export type PeekFn = (p: PeekTarget) => void;

/** Provided by the register drawer. Outside a drawer it is null and a PeekLink is an ordinary link. */
export const PeekCtx = createContext<PeekFn | null>(null);
export const usePeek = () => useContext(PeekCtx);

/**
 * A link to a record of a register. In the register drawer a plain click opens the record in the same side panel and adds it to the trail (so Back returns);
 * a click with Ctrl, Cmd, Shift or the middle button, or a link outside a drawer, opens the page as before (a new tab keeps working).
 */
export function PeekLink({ registerKey, id, label, className, testid, children }: { registerKey: string; id: string; label: string; className?: string; testid?: string; children: ReactNode }) {
  const peek = usePeek();
  const to = `/registers/${registerKey}?record=${id}`;
  const onClick = (e: MouseEvent) => {
    if (!peek || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    peek({ key: registerKey, id, label });
  };
  return <Link to={to} className={className} data-testid={testid} onClick={onClick}>{children}</Link>;
}
