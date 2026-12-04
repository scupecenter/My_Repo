import { useEffect, useState } from 'react';

/** Seconds left before a high-risk OK turns on: starts at `total` each time `open` turns true, counts down once a second, stops at 0. `total` 0 means no wait. */
export function useCountdown(open: boolean, total: number): number {
  const [left, setLeft] = useState(total);
  // a new opening (or a new length) starts the countdown again; adjusted while rendering, not in an effect
  const [seen, setSeen] = useState({ open, total });
  if (seen.open !== open || seen.total !== total) { setSeen({ open, total }); setLeft(total); }
  useEffect(() => {
    if (!open || total <= 0) return;
    const iv = setInterval(() => setLeft((n) => { if (n <= 1) { clearInterval(iv); return 0; } return n - 1; }), 1000);
    return () => clearInterval(iv);
  }, [open, total]);
  return open ? left : total;
}
