import { X } from 'lucide-react';
import type { ReactNode } from 'react';

/** Adapted Primer foundation: a removable token chip (Primer Token) for chosen values such as
 *  filter selections. Removing only calls the caller; the value set and the collective filter
 *  itself are unchanged. `removeLabel` names the remove button for screen readers. */
export interface TokenProps {
  children: ReactNode;
  onRemove?: () => void;
  removeLabel?: string;
  className?: string;
}
export function Token({ children, onRemove, removeLabel, className = '' }: TokenProps) {
  return (
    <span className={['ui-token', className].filter(Boolean).join(' ')}>
      <span className="ui-token-label">{children}</span>
      {onRemove !== undefined && (
        <button type="button" aria-label={removeLabel} className="ui-token-remove" onClick={onRemove}>
          <X aria-hidden="true" size={12} />
        </button>
      )}
    </span>
  );
}
