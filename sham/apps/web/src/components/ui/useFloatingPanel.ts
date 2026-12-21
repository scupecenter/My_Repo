import { useEffect, useId, useRef, useState } from 'react';

/**
 * The one floating-panel state (jscpd wave 3): Menu and Popover open
 * from their trigger, an outside press closes them, and the panel id
 * wires aria-controls. Escape handling stays with each panel.
 */
export function useFloatingPanel() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const uid = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  return { open, setOpen, root, trigger, uid };
}
