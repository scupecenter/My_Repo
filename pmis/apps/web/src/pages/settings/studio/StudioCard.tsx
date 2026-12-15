/**
 * The Studio card shell, in its own leaf module so StudioColumns can use
 * it without importing StudioForms, which renders the task columns card
 * (dependency cycle StudioColumns -> StudioForms -> StudioColumns,
 * reported by the dependency graph in #3542). Moved unchanged from
 * StudioForms.tsx, which re-exports it for existing importers.
 */
import type { ReactNode } from 'react';

/** A calm card: white, 12px radius, 1px border, 16 to 18px padding. */
export function StudioCard({ title, children, testid, aside }: { title: string; children: ReactNode; testid: string; aside?: ReactNode }) {
  return (
    <section className="card space-y-3 rounded-xl p-4 sm:p-[18px]" data-testid={testid} aria-label={title}>
      <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-bold">{title}</h3>{aside}</div>
      {children}
    </section>
  );
}
