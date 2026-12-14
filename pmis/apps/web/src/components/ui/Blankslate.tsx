import type { ReactNode } from 'react';

/** Adapted Primer foundation: a blankslate for an empty list or a first-run screen.
 *  Presentation only: the title, text and action are the caller's, and no data,
 *  permission or filter behaviour changes because a screen shows one. */
export interface BlankslateProps {
  title: ReactNode;
  children?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function Blankslate({ title, children, icon, action, className = '' }: BlankslateProps) {
  return (
    <section className={['ui-blankslate', className].filter(Boolean).join(' ')}>
      {icon !== undefined && <div aria-hidden="true" className="ui-blankslate-icon">{icon}</div>}
      <h2 className="text-lg font-bold text-ink">{title}</h2>
      {children !== undefined && <div className="max-w-md text-sm text-mute">{children}</div>}
      {action !== undefined && <div className="flex flex-wrap justify-center gap-2">{action}</div>}
    </section>
  );
}
