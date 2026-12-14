import type { CSSProperties } from 'react';

/** Adapted Primer foundation: a loading placeholder block (Primer Skeleton). Always decorative
 *  (aria-hidden); the loading region announces itself, e.g. with Spinner's label or aria-busy. */
export interface SkeletonProps { width?: string; height?: string; circle?: boolean; className?: string }
export function Skeleton({ width = '100%', height = '1em', circle = false, className = '' }: SkeletonProps) {
  const style: CSSProperties = { inlineSize: width, blockSize: height };
  return <span aria-hidden="true" data-circle={circle || undefined} style={style} className={['ui-skeleton', className].filter(Boolean).join(' ')} />;
}
