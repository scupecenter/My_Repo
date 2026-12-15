import type { ReactNode } from 'react';

/** Adapted Primer foundation: a disclosure section on native <details>/<summary>, so keyboard,
 *  find-in-page and no-JS behaviour are the browser's own. Controlled only through `open` +
 *  `onToggle` when the caller needs to know; content and permissions stay with the caller. */
export interface DetailsProps {
  summary: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onToggle?: (open: boolean) => void;
  className?: string;
  children?: ReactNode;
}
export function Details({ summary, open, defaultOpen = false, onToggle, className = '', children }: DetailsProps) {
  return (
    <details open={open ?? defaultOpen} className={['ui-details', className].filter(Boolean).join(' ')}
      onToggle={(e) => onToggle?.((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="ui-details-summary">{summary}</summary>
      <div className="ui-details-body">{children}</div>
    </details>
  );
}
