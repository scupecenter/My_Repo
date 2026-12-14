import { Button } from './Button';

/** Adapted Primer foundation: pagination. Page numbers with a window around the current
 *  page and ellipses; previous/next labels come from the caller (i18n). Choosing a page
 *  only reports to the caller; the caller keeps owning the data. */
export interface PaginationProps {
  label: string;
  page: number;
  pageCount: number;
  onPage: (page: number) => void;
  previousLabel: string;
  nextLabel: string;
  className?: string;
}

function windowOf(page: number, pageCount: number): (number | '…')[] {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1);
  const keep = new Set([1, 2, page - 1, page, page + 1, pageCount - 1, pageCount].filter((p) => p >= 1 && p <= pageCount));
  const out: (number | '…')[] = [];
  let prev = 0;
  for (const p of [...keep].sort((a, b) => a - b)) {
    if (prev && p - prev > 1) out.push('…');
    out.push(p);
    prev = p;
  }
  return out;
}

export function Pagination({ label, page, pageCount, onPage, previousLabel, nextLabel, className = '' }: PaginationProps) {
  if (pageCount < 1) return null;
  const current = Math.min(Math.max(page, 1), pageCount);
  return (
    <nav aria-label={label} className={['ui-pagination', className].filter(Boolean).join(' ')}>
      <Button size="sm" disabled={current <= 1} onClick={() => onPage(current - 1)}>{previousLabel}</Button>
      {windowOf(current, pageCount).map((p, i) => p === '…' ? (
        <span key={`gap-${i}`} aria-hidden="true" className="px-1 text-mute">…</span>
      ) : (
        <Button key={p} size="sm" priority={p === current ? 'primary' : 'secondary'}
          aria-current={p === current ? 'page' : undefined} aria-label={`${label} ${p}`}
          className="tnum" onClick={() => onPage(p)}>{p}</Button>
      ))}
      <Button size="sm" disabled={current >= pageCount} onClick={() => onPage(current + 1)}>{nextLabel}</Button>
    </nav>
  );
}
