import { Pin } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * The on-row pin toggle of PIN-7 (an on-screen button next to the right-click "Pin row to top", so the gesture is
 * discoverable without a right click). Display only: the caller's useRowPins store keeps the pin in this browser.
 */
export function PinButton({ pinned, onToggle, testid }: { pinned: boolean; onToggle: () => void; testid: string }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className={`btn px-1 py-0.5 ${pinned ? 'text-accentText' : 'text-mute'}`}
      aria-label={t(pinned ? 'rowActions.unpin' : 'rowActions.pin')}
      aria-pressed={pinned}
      title={t(pinned ? 'rowActions.unpin' : 'rowActions.pin')}
      data-testid={testid}
      onClick={(e) => { e.stopPropagation(); onToggle(); }}
    >
      <Pin size={13} aria-hidden fill={pinned ? 'currentColor' : 'none'} />
    </button>
  );
}
