import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useGuardApi, type GuardScope } from '@/lib/unsavedGuard';
import { restoreDraft, useFormDraft } from '@/lib/formDraft';

/**
 * E6 (R3-6, server draft of P10/Q115): the draft of FormDialog and InlinePanel, for the places that are not those two shells: the drawers and the Settings pages.
 * What is typed inside is kept under `id` (on the server for this user, text fields only, never password or file fields) and offered back
 * with Restore or Discard after a refresh or when the area is opened again. Pressing a form's Save (a submit inside the region) drops the draft.
 * It follows the area switch of the unsaved guard (Settings > Screens > Interface), so it is off where the guard is off.
 */
export function DraftRegion({ id, scope, className, children }: { id: string; scope: GuardScope; className?: string; children: ReactNode }) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const on = useGuardApi().enabledFor(scope);
  const dr = useFormDraft(id, box, on);
  const draft = dr.offer;
  const testid = `draft-${id}`;
  return (
    <div
      ref={box}
      className={className}
      data-testid={testid}
      onInput={dr.touch}
      onSubmit={dr.clear}
    >
      {draft && (
        <div role="status" className="mb-2 flex flex-wrap items-center gap-2 rounded border border-line bg-card2 p-2 text-sm" data-testid={`${testid}-found`}>
          <span className="me-auto">{t('ui.draft_found')}</span>
          <button type="button" className="btn px-2 py-1 text-xs" data-testid={`${testid}-restore`} onClick={() => { if (box.current) restoreDraft(box.current, draft); dr.dismiss(); }}>{t('ui.draft_restore')}</button>
          <button type="button" className="btn px-2 py-1 text-xs" data-testid={`${testid}-discard`} onClick={dr.clear}>{t('ui.draft_discard')}</button>
        </div>
      )}
      {children}
    </div>
  );
}
