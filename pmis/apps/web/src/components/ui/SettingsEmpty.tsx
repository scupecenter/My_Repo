import type { ReactNode } from 'react';
import { EmptyState } from '@/components/States';

/** DS-12: the empty state of a Settings list. One rule: say what the list is for in the title line, say what to do in the hint, and put the one action
 *  (add the first item) in `action`. No illustration, no second button. It is the shared EmptyState with a compact box, so a list that has data is not
 *  changed. Filters that match nothing use `NoResults` (States), not this. */
export function SettingsEmpty({ title, hint, action, testid = 'settings-empty' }: { title: string; hint?: string; action?: ReactNode; testid?: string }) {
  return <EmptyState testid={testid} title={title} hint={hint} action={action} />;
}
