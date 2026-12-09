import { ChevronDown, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useRelatedRecords } from '@/api/p4c';

/** R3-36: the "N linked" toggle of a register row. The count comes from the related-records reader the record drawer uses (one reader on the server). */
export function LinkedToggle({ registerKey, entityId, open, onToggle }: { registerKey: string; entityId: string; open: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  const q = useRelatedRecords(registerKey, entityId);
  const n = (q.data ?? []).reduce((a, g) => a + g.items.length, 0);
  if (!n) return null;
  return (
    <button type="button" className="chip shrink-0" aria-expanded={open} aria-label={t('related.sub_toggle', { count: n })} data-testid={`reg-linked-${entityId}`}
      onClick={(e) => { e.stopPropagation(); onToggle(); }} onKeyDown={(e) => e.stopPropagation()}>
      {open ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden className="rtl:rotate-180" />}{n}
    </button>
  );
}

/** The linked records as sub-rows under their row: same links and states as the drawer's Related section, each one opens its record. */
export function LinkedSubRows({ registerKey, entityId }: { registerKey: string; entityId: string }) {
  const { t } = useTranslation();
  const q = useRelatedRecords(registerKey, entityId);
  return (
    <div role="group" className="border-b border-line bg-card2 px-10 py-1 text-sm" data-testid={`reg-subrows-${entityId}`}>
      {(q.data ?? []).flatMap((g) => g.items.map((i) => (
        <div key={`${g.direction}-${g.register_key}-${i.record_id}`} className="flex flex-wrap items-center gap-x-3 py-0.5">
          <span className="text-mute">{t(`related.${g.direction}`)} {t(`related.register.${g.register_key}`, { defaultValue: g.register_key })}</span>
          <Link className="mono underline" to={`/registers/${g.register_key}?record=${i.record_id}`}>{i.title}</Link>
          <span className="text-mute">{t(`regState.${i.state}`, { defaultValue: i.state })}</span>
        </div>
      )))}
    </div>
  );
}
