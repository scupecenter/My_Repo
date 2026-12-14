import type { ReactNode } from 'react';

/** Adapted Primer foundation: a banner (Primer flash). Tones read the existing status and
 *  info tokens only, so status meaning and every brand keep working unchanged. A danger
 *  banner is an alert; the others are a status. Dismissing only reports to the caller. */
export type BannerTone = 'info' | 'success' | 'warning' | 'danger';
export interface BannerProps {
  tone?: BannerTone;
  title?: ReactNode;
  children?: ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
  className?: string;
}

const TONE: Record<BannerTone, string> = {
  info: 'bg-infoBg text-infoInk border-info',
  success: 'bg-doneBg text-doneInk border-done',
  warning: 'bg-waitBg text-waitInk border-wait',
  danger: 'bg-lateBg text-lateInk border-late',
};

export function Banner({ tone = 'info', title, children, onDismiss, dismissLabel, className = '' }: BannerProps) {
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} data-tone={tone}
      className={['ui-banner', TONE[tone], className].filter(Boolean).join(' ')}>
      <div className="min-w-0">
        {title !== undefined && <p className="font-bold">{title}</p>}
        {children !== undefined && <div className="text-sm">{children}</div>}
      </div>
      {onDismiss && (
        <button type="button" aria-label={dismissLabel} className="ui-banner-dismiss" onClick={onDismiss}>×</button>
      )}
    </div>
  );
}

/** Primer calls the same surface a flash; one component, two names, no second behaviour. */
export const Flash = Banner;
