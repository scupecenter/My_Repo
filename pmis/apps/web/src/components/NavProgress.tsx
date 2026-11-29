import { useIsFetching } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * MO-2: a thin progress bar at the top of the page while a screen loads its data (a navigation starts the screen's first reads). It shows only
 * when the reads take longer than 150 ms, so quick screens never flash it. The bar is drawn by styles/motion.css and stands still under reduced motion.
 */
export function NavProgress() {
  const { t } = useTranslation();
  const busy = useIsFetching() > 0;
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const id = window.setTimeout(() => setLate(true), 150);
    return () => { window.clearTimeout(id); setLate(false); };
  }, [busy]);
  if (!busy || !late) return null;
  return <div role="progressbar" aria-busy="true" aria-label={t('common.loading')} data-testid="nav-progress" className="nav-progress" />;
}
