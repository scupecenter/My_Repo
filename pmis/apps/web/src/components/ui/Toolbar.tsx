import type { ReactNode } from 'react';

/** S2-1 — toolbar row: title on the inline-start, actions on the inline-end (flips in RTL). No new button system: actions use Button. */
export function Toolbar({ title, actions, children, testid }: { title?: ReactNode; actions?: ReactNode; children?: ReactNode; testid?: string }) {
  return (
    <div data-testid={testid ?? 'toolbar'} className="flex flex-wrap items-center gap-2">
      {title ? <span className="text-sm font-semibold">{title}</span> : null}
      {children}
      {actions ? <span className="ms-auto inline-flex items-center gap-2">{actions}</span> : null}
    </div>
  );
}
