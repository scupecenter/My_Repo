import type { ReactNode } from 'react';
import { useNavGadgets } from '@/lib/navGadgets';

/**
 * N-068: a collapsible section of a page (the Site page panels). A native `details`, open by default (unchanged), so the
 * collapse/expand-all gadget of the navigation gadgets drives it with the page's other sections. The switch in
 * Settings > Screens > Interface turns the controls off and leaves the content always open, exactly as before.
 */
export function CollapsibleSection({ title, testid, children, className = '' }: { title: string; testid: string; children: ReactNode; className?: string }) {
  const [g] = useNavGadgets();
  if (!g.site_sections) return <div className={className} data-testid={testid}>{children}</div>;
  return (
    <details open className={`group/sec ${className}`} data-testid={testid}>
      <summary className="flex cursor-pointer list-none items-center gap-1 rounded-md px-1 py-0.5 text-sm font-semibold text-mute hover:bg-hover [&::-webkit-details-marker]:hidden" data-testid={`${testid}-toggle`}>
        <span className="inline-block transition-transform motion-reduce:transition-none group-open/sec:rotate-90 rtl:group-open/sec:-rotate-90 rtl:rotate-180">›</span>{title}
      </summary>
      {children}
    </details>
  );
}
