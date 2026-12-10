import { GraduationCap, HeartPulse } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useOnline } from '@/api/fieldPwa';
import { useTrainingMode } from '@/api/settings';
import { fieldPendingCount } from '@/lib/fieldOutbox';

/**
 * The footer of the sidebar: product version (the newest contract history entry, set at build time), the training state (setting ui.training_mode, the same one the
 * banner reads), the connection state (the browser's online signal and the actions this device still has to send), and, for a System Admin only, a link to the System
 * log. It shows information that screens already have; it reads no permission of its own and changes nothing.
 */
export function SidebarFooter({ userId, admin, onNavigate }: { userId: string | undefined; admin: boolean; onNavigate?: () => void }) {
  const { t } = useTranslation();
  const online = useOnline();
  const training = useTrainingMode();
  const [pending, setPending] = useState(0);
  useEffect(() => {
    let live = true;
    const read = () => { void fieldPendingCount(userId).then((n) => { if (live) setPending(n); }); };
    read();
    const id = window.setInterval(read, 15000);
    return () => { live = false; window.clearInterval(id); };
  }, [userId, online]);
  const state = !online ? 'offline' : pending > 0 ? 'syncing' : 'online';
  const tone = state === 'online' ? 'bg-done' : state === 'syncing' ? 'bg-wait' : 'bg-late';
  const version = typeof __PRODUCT_VERSION__ === 'string' ? __PRODUCT_VERSION__ : '';
  return (
    <div className="mt-auto space-y-1 border-t border-line px-4 py-2 text-xs text-faint" data-testid="sidebar-footer">
      <p className="flex items-center gap-2" data-testid="sidebar-conn" data-state={state}>
        <span aria-hidden className={`inline-block h-2 w-2 rounded-full ${tone}`} />
        {t(`sidebar.conn_${state}`, { count: pending })}
      </p>
      {training.data?.on && <p className="flex items-center gap-1 font-semibold text-warnText" data-testid="sidebar-training"><GraduationCap size={12} aria-hidden />{t('training.pill')}</p>}
      <p className="flex items-center justify-between gap-2">
        {version ? <span className="mono" data-testid="sidebar-version">{t('sidebar.version', { version })}</span> : <span />}
        {admin && <Link className="inline-flex items-center gap-1 font-semibold text-link hover:underline" data-testid="sidebar-health" to="/admin/logs/system" onClick={onNavigate}><HeartPulse size={12} aria-hidden />{t('sidebar.health')}</Link>}
      </p>
    </div>
  );
}
