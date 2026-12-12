import { useTranslation } from 'react-i18next';
import type { PresenceRef } from '@/api/types';

/**
 * 8072 (design docs/spec/connect-presence.md): the 8px presence dot. Colour AND shape carry the state (accessibility):
 * Available a filled green circle, Away a hollow grey circle, Busy a filled orange square, DND a red circle with a bar.
 * The hover text (native tooltip) carries the held note and, when the organization shows it, the last-active time.
 */
const SHAPES: Record<string, (k: string) => JSX.Element> = {
  available: (k) => <circle key={k} cx="4" cy="4" r="3.4" fill="#16a34a" />,
  away: (k) => <circle key={k} cx="4" cy="4" r="3" fill="none" stroke="#6b7280" strokeWidth="1.6" />,
  busy: (k) => <rect key={k} x="0.9" y="0.9" width="6.2" height="6.2" rx="1.2" fill="#ea580c" />,
  dnd: (k) => (<g key={k}><circle cx="4" cy="4" r="3.4" fill="#dc2626" /><rect x="1.8" y="3.3" width="4.4" height="1.4" rx="0.7" fill="#fff" /></g>),
};

export function presenceTitle(p: PresenceRef | undefined, t: (k: string, o?: Record<string, unknown>) => string, fmt: (iso: string) => string): string {
  if (!p) return '';
  const parts = [t(`pres.status_${p.status}`)];
  if (p.message) parts.push(p.message);
  if (p.last_active_at) parts.push(t('pres.last_active', { when: fmt(p.last_active_at) }));
  return parts.join(' - ');
}

export function PresenceDot({ presence, show, className = '' }: { presence: PresenceRef | null | undefined; show: boolean; className?: string }) {
  const { t, i18n } = useTranslation();
  if (!show || !presence) return null;
  const draw = SHAPES[presence.status] ?? SHAPES.away!;
  const title = presenceTitle(presence, t, (iso) => new Date(iso).toLocaleString(i18n.language === 'ar' ? 'ar' : 'en'));
  return (
    <span role="img" aria-label={t(`pres.status_${presence.status}`)} title={title} data-testid="presence-dot" data-status={presence.status}
      className={`inline-block h-2 w-2 shrink-0 ${className}`}>
      <svg viewBox="0 0 8 8" aria-hidden className="block h-2 w-2">{draw('s')}</svg>
    </span>
  );
}

export const PRESENCE_DOT: Record<string, string> = { available: 'bg-ok', busy: 'bg-warn', away: 'bg-mute', dnd: 'bg-late' };

