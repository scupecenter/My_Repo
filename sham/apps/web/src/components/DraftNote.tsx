import { History, X } from 'lucide-react';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { time } from '@/components/DraftBar';
import { restoreDraft, type useFormDraft } from '@/lib/formDraft';

/**
 * E6 (R3-6): the draft line of a form, the same texts as the drawers' DraftBar (P10, owner answer Q115): the offer with the time it was saved (Restore or Discard),
 * then "last saved HH:MM" while typing, and a quiet error line when the server could not keep the draft. `hideOffer` hides the offer once the person has typed.
 */
export function DraftNote({ dr, root, testid, ids, hideOffer, tone = 'bg-card2' }: {
  dr: ReturnType<typeof useFormDraft>; root: RefObject<HTMLElement | null>; testid: string; hideOffer?: boolean; tone?: string;
  ids?: { offer: string; restore: string; discard: string };
}) {
  const { t, i18n } = useTranslation();
  const id = ids ?? { offer: `${testid}-draft`, restore: `${testid}-draft-restore`, discard: `${testid}-draft-discard` };
  const offer = dr.offer;
  if (offer && !hideOffer) {
    return (
      <div role="status" className={`flex flex-wrap items-center gap-2 rounded border border-line ${tone} p-2 text-sm`} data-testid={id.offer}>
        <History size={14} aria-hidden />
        <span className="me-auto">{dr.offerAt ? t('draft.found', { at: time(dr.offerAt, i18n.language) }) : t('ui.draft_found')}</span>
        <button type="button" className="btn px-2 py-1 text-xs" data-testid={id.restore} onClick={() => { if (root.current) restoreDraft(root.current, offer); dr.dismiss(); }}>{t('ui.draft_restore')}</button>
        <button type="button" className="btn px-2 py-1 text-xs" data-testid={id.discard} onClick={dr.clear}><X size={12} aria-hidden />{t('ui.draft_discard')}</button>
      </div>
    );
  }
  if (dr.error) return <p className="text-xs text-lateInk" role="status" data-testid={`${testid}-draft-error`}>{t('draft.error')}</p>;
  if (dr.savedAt) return <p className="text-xs text-mute" role="status" data-testid={`${testid}-draft-saved`}>{t('draft.saved_at', { at: time(dr.savedAt, i18n.language) })}</p>;
  return null;
}
