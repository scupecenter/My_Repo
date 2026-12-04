import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useUiFeatures } from '@/api/uiFeatures';
import { useNarrow } from '@/components/StandardTable';

/**
 * DS-3 for the screens that draw their own rows (Sites, My Work, Daily Plan, Register): below 640px the rows become cards (title, status and two key
 * lines), the full table stays one tap away, and an admin can turn the cards off for a screen or choose its two key lines (ui.features section `cards`).
 * Presentation only: the same rows, the same rights, the same cell renderers.
 */
export function useCardMode(screen: string, defaultLines: string[]) {
  const { t } = useTranslation();
  const narrow = useNarrow();
  const [full, setFull] = useState(false);
  const cfg = useUiFeatures().cards;
  const off = !!cfg?.off?.includes(screen);
  const cards = narrow && !full && !off;
  const set = cfg?.lines?.[screen];
  const lines = (set && set.length ? set : defaultLines).slice(0, 2);
  const toggle: ReactNode = narrow && !off
    ? <div className="mb-2 text-end"><button type="button" className="btn" data-testid={`${screen}-view-toggle`} onClick={() => setFull((f) => !f)}>{full ? t('tstd.show_cards') : t('tstd.show_full')}</button></div>
    : null;
  return { cards, toggle, lines };
}

/** One card: the title, an optional status chip, and the key lines (label and value). */
export function PhoneCard({ testid, title, status, lines, onOpen, active, attrs }: {
  testid: string; title: ReactNode; status?: ReactNode; lines: { id: string; label: string; node: ReactNode }[];
  onOpen?: () => void; active?: boolean; attrs?: Record<string, string | undefined>;
}) {
  return (
    <div role="listitem" tabIndex={onOpen ? 0 : undefined} data-testid={testid} data-card="1" aria-current={active ? 'true' : undefined} {...attrs}
      onClick={onOpen ? (e) => { if (!(e.target as HTMLElement).closest('button,a,input,select')) onOpen(); } : undefined}
      onKeyDown={onOpen ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(); } : undefined}
      className={`card p-3 text-sm ${onOpen ? 'cursor-pointer' : ''} ${active ? 'bg-accentSoft' : ''}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 break-words font-medium">{title}</div>
        {status && <div className="shrink-0">{status}</div>}
      </div>
      {lines.map((l) => <div key={l.id} data-col={l.id} className="mt-1 flex gap-2 text-xs text-mute"><span className="shrink-0">{l.label}</span><span className="min-w-0 break-words text-ink">{l.node}</span></div>)}
    </div>
  );
}

export function CardList({ testid, children }: { testid: string; children: ReactNode }) {
  return <div role="list" data-testid={testid} data-view="cards" className="space-y-2">{children}</div>;
}
