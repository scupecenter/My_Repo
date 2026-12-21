import type { ReactNode } from 'react';

/** The studio card shell, in its own module: StudioColumns uses it and StudioForms uses StudioColumns' TaskColumnsCard, so defining it in StudioForms closed a cycle. StudioForms re-exports it for existing importers. */
export function StudioCard({ title, children, testid, aside }: { title: string; children: ReactNode; testid: string; aside?: ReactNode }) {
  return (
    <section className="card space-y-3 rounded-xl p-4 sm:p-[18px]" data-testid={testid} aria-label={title}>
      <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-bold">{title}</h3>{aside}</div>
      {children}
    </section>
  );
}
