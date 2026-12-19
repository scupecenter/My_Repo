import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from './Button';

/** Adapted Carbon foundation: a simple modal dialog shell (title, body, footer actions).
 *  Presentation only: it does not replace FormDialog or any existing dialog, and saving,
 *  permissions and validation stay with the caller. Escape and the close button ask the
 *  caller to close through onClose; focus starts on the panel, Tab is trapped inside it, and closing returns focus to the opener. */
interface DialogProps {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  children?: ReactNode;
  footer?: ReactNode;
  closeLabel?: string;
  testid?: string;
}
export function Dialog({ open, title, onClose, children, footer, closeLabel, testid }: DialogProps) {
  const { t } = useTranslation();
  const uid = useId();
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.focus();
    return () => { opener.current?.focus(); };
  }, [open]);
  if (!open) return null;
  return (
    <div className="ui-dialog-overlay" role="presentation" data-testid={testid} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={uid} tabIndex={-1} className="ui-dialog card pop"
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
          if (e.key !== 'Tab' || !panel.current) return;
          const focusable = [...panel.current.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter((el) => el.tabIndex >= 0);
          if (!focusable.length) { e.preventDefault(); panel.current.focus(); return; }
          const first = focusable[0]!, last = focusable[focusable.length - 1]!;
          if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }}>
        <div className="ui-dialog-head">
          <h2 id={uid} className="ui-dialog-title">{title}</h2>
          <Button priority="ghost" size="sm" aria-label={closeLabel ?? t('common.close', { defaultValue: 'Close' })} onClick={onClose}>
            <X aria-hidden="true" size={16} />
          </Button>
        </div>
        <div className="ui-dialog-body">{children}</div>
        {footer !== undefined && <div className="ui-dialog-foot">{footer}</div>}
      </div>
    </div>
  );
}
