import { useEffect, useState } from 'react';

/** C3-6: a media query as state (the grid falls back to the list below 640px). Listens for changes; false on the server. */
export function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState<boolean>(() => (typeof window === 'undefined' ? false : window.matchMedia(query).matches));
  useEffect(() => {
    const m = window.matchMedia(query);
    const onChange = () => setMatch(m.matches);
    onChange();
    m.addEventListener('change', onChange);
    return () => m.removeEventListener('change', onChange);
  }, [query]);
  return match;
}
