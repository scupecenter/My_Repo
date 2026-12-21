import { AlertTriangle, CheckCircle2, Info, OctagonAlert, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export type BannerTone = 'notice' | 'info' | 'error' | 'success';
const TONES: Record<BannerTone, { cls: string; Icon: typeof Info }> = {
  notice: { cls: 'border-wait bg-waitBg text-waitInk', Icon: AlertTriangle },
  info: { cls: 'border-open bg-openBg text-openInk', Icon: Info },
  error: { cls: 'border-late bg-lateBg text-lateInk', Icon: OctagonAlert },
  success: { cls: 'border-done bg-doneBg text-doneInk', Icon: CheckCircle2 },
};
const CLOSED = 'pmis.banner.closed.';
const wasClosed = (id?: string) => { try { return !!id && localStorage.getItem(CLOSED + id) === '1'; } catch { return false; } };

/**
 * The one banner and inline note (Settings redesign). Tones: notice (yellow), info (blue), error (red), success (green), each with an icon so colour
 * is not the only signal. `inline` is the small form under one row. `closeId` adds a close button whose choice is remembered in this browser.
 * An error banner keeps role="alert"; the others are a polite status. Nothing is rendered when there is no content.
 */
export function InfoBanner({ tone = 'info', title, children, inline, closeId, testid = 'info-banner', action }: {
  tone?: BannerTone; title?: string; children?: ReactNode; inline?: boolean; closeId?: string; testid?: string; action?: ReactNode;
}) {
  const { t } = useTranslation();
  const [closed, setClosed] = useState(() => wasClosed(closeId));
  if (closed || (!title && !children)) return null;
  const { cls, Icon } = TONES[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} data-testid={testid} data-tone={tone} className={`flex items-start gap-2 rounded-md border ${inline ? 'px-2 py-1 text-xs' : 'px-3 py-2 text-sm'} ${cls}`}>
      <Icon size={inline ? 14 : 16} aria-hidden className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">{title && <p className="font-bold">{title}</p>}{children && <div>{children}</div>}</div>
      {action}
      {closeId && (
        <button type="button" data-testid={`${testid}-close`} className="rounded p-0.5 hover:bg-hover" aria-label={t('toast.close')} title={t('toast.close')}
          onClick={() => { try { localStorage.setItem(CLOSED + closeId, '1'); } catch { /* storage blocked */ } setClosed(true); }}><X size={14} aria-hidden /></button>
      )}
    </div>
  );
}
