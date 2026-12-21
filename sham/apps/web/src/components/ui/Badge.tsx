import type { HTMLAttributes } from 'react';

/** DS-4 stage 2: the one count badge (a number or short text in a small round pill, for tabs, menus and navigation). Status words use StatusChip. */
export function Badge({ className = '', ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return <span className={['inline-flex min-w-5 items-center justify-center rounded-full bg-accentSoft px-1.5 text-xs font-semibold text-accentText tnum', className].filter(Boolean).join(' ')} {...rest} />;
}
