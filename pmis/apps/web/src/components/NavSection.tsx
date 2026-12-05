import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { loadPref, savePref } from '@/lib/localPref';
import { TreeCount, TreeToggle } from './Tree';

const KEY = 'pmis.nav.sections_closed';
const load = (): string[] => { const v = loadPref<unknown>(KEY, []); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; };

/**
 * DS-5: a collapsible block of the sidebar (Favourites, Pinned records, Recent). The open or closed state is kept per person on this device, like the
 * heading groups. `actions` sits at the end of the title row (the Clear button of Recent).
 */
export function NavSection({ id, title, testid, actions, count, children }: { id: string; title: string; testid: string; actions?: ReactNode; count?: number; children: ReactNode }) {
  const { t } = useTranslation();
  const [closed, setClosed] = useState<string[]>(load);
  const open = !closed.includes(id);
  const toggle = () => setClosed((c) => { const n = c.includes(id) ? c.filter((x) => x !== id) : [...c, id]; savePref(KEY, n); return n; });
  return (
    <div className="mb-3" data-testid={testid}>
      <div className="flex items-center justify-between gap-1 px-1 py-0.5 text-xs font-semibold text-mute">
        <TreeToggle open={open} testid={`${testid}-toggle`} label={`${t(open ? 'nav.collapse' : 'nav.expand')}: ${title}`} onToggle={toggle}
          className="flex min-w-0 flex-1 items-center gap-1 rounded-md p-1 text-start hover:bg-hover"><span className="truncate">{title}</span>{count !== undefined && <TreeCount n={count} testid={`${testid}-count`} />}</TreeToggle>
        {open && actions}
      </div>
      {open && children}
    </div>
  );
}
