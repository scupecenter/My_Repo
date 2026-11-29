import { useEffect, type ReactNode } from 'react';
import { useInboxPatternSettings } from '@/api/inboxPattern';

/**
 * The one inbox pattern (decision U5): a list on one side, the preview of the selected item on the other (below the list on a phone), and quick actions on
 * the rows and in the preview. Used by the notification inbox and the approvals; the screen gives the list, the preview and the actions. Display only:
 * what an action does, and who may do it, stays with the screen's own endpoints.
 */
export function InboxShell({ testid, list, preview }: { testid: string; list: ReactNode; preview: ReactNode | null }) {
  return (
    <div className={`grid gap-4 ${preview ? 'lg:grid-cols-[minmax(320px,5fr)_7fr]' : ''}`} data-testid={testid}>
      {list}
      {preview}
    </div>
  );
}

/** With "auto select" on in Settings, the first item is selected when a list opens and nothing is selected (or the selected item left the list). */
export function useAutoSelect(ids: string[], selected: string | null, select: (id: string | null) => void): void {
  const { auto_select } = useInboxPatternSettings();
  const first = ids[0] ?? null;
  const has = selected !== null && ids.includes(selected);
  useEffect(() => { if (auto_select && first !== null && !has) select(first); }, [auto_select, first, has, select]);
}
