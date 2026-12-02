import { useRef, type ReactNode } from 'react';
import { useGuardApi, type GuardScope } from '@/lib/unsavedGuard';
import { DraftNote } from '@/components/DraftNote';
import { useFormDraft } from '@/lib/formDraft';

/**
 * E6 (R3-6, server draft of P10/Q115): the draft of FormDialog and InlinePanel, for the places that are not those two shells: the drawers and the Settings pages.
 * What is typed inside is kept under `id` (on the server for this user, text fields only, never password or file fields) and offered back
 * with Restore or Discard after a refresh or when the area is opened again. Pressing a form's Save (a submit inside the region) drops the draft.
 * It follows the area switch of the unsaved guard (Settings > Screens > Interface), so it is off where the guard is off.
 */
export function DraftRegion({ id, scope, className, children }: { id: string; scope: GuardScope; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const on = useGuardApi().enabledFor(scope);
  const dr = useFormDraft(id, box, on);
  const testid = `draft-${id}`;
  return (
    <div
      ref={box}
      className={className}
      data-testid={testid}
      onInput={dr.touch}
      onSubmit={dr.clear}
    >
      <DraftNote dr={dr} root={box} testid={testid} ids={{ offer: `${testid}-found`, restore: `${testid}-restore`, discard: `${testid}-discard` }} />
      {children}
    </div>
  );
}
