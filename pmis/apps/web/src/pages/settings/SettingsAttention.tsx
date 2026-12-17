import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useHealth } from '@/api/health';
import { useIntegrityRuns, useMailStatus, useOpenAlertCount } from '@/api/logs';
import { useHolidays, useStartChecklist } from '@/api/settings';

/**
 * SL-6: a setup checklist and attention badges for Settings, for a System Admin. Read only: every row is answered by a read the Settings screens
 * already make (system health, mail status, the holiday summary). A row that cannot be read is left out, never guessed. Nothing is saved or changed here.
 */
export type SetupState = 'done' | 'todo' | 'attention';
export interface SetupItem { id: string; tab: string; section: string; state: SetupState }

/**
 * The checklist and the marks are a setting of the person, default OFF (a System Admin switches them on at the top of Settings > All).
 * Kept on this device, like the other screen preferences, so nothing is saved on the server and no one else is affected.
 */
const PREF_KEY = 'pmis.settings.attention';
const prefListeners = new Set<() => void>();
const readPref = () => { try { return localStorage.getItem(PREF_KEY) === '1'; } catch { return false; } };
export function setAttentionPref(on: boolean) {
  try { if (on) localStorage.setItem(PREF_KEY, '1'); else localStorage.removeItem(PREF_KEY); } catch { /* storage unavailable: stays off */ }
  prefListeners.forEach((l) => l());
}
export const useAttentionPref = (): boolean => useSyncExternalStore((cb) => { prefListeners.add(cb); return () => { prefListeners.delete(cb); }; }, readPref, () => false);

const Ctx = createContext<SetupItem[]>([]);
export const useSetupItems = (): SetupItem[] => useContext(Ctx);

function Loader({ onItems }: { onItems: (items: SetupItem[]) => void }) {
  const health = useHealth(), mail = useMailStatus();
  const hol = useHolidays(new Date().getFullYear());
  const start = useStartChecklist();
  const alerts = useOpenAlertCount(true), runs = useIntegrityRuns();
  const items: SetupItem[] = [];
  const sum = hol.data?.summary;
  if (sum) {
    items.push({ id: 'calendar_confirmed', tab: 'sla', section: 'calendar', state: sum.official_calendar_pending ? 'todo' : 'done' });
    items.push({ id: 'holidays_next_year', tab: 'sla', section: 'calendar', state: sum.next_year_table_empty ? 'todo' : 'done' });
  }
  if (mail.data) items.push({ id: 'mail_verified', tab: 'alerts', section: 'mail', state: mail.data.state === 'verified' ? 'done' : mail.data.state === 'failing' ? 'attention' : 'todo' });
  if (health.data) items.push({ id: 'system_health', tab: 'data', section: 'health', state: health.data.status === 'ok' ? 'done' : 'attention' });
  if (start.data && start.data.total > 0) items.push({ id: 'project_start', tab: 'data', section: 'start', state: start.data.done >= start.data.total ? 'done' : 'todo' });
  if (alerts.data !== undefined) items.push({ id: 'security_alerts', tab: 'security', section: 'alerts', state: alerts.data > 0 ? 'attention' : 'done' });
  const lastRun = runs.data?.find((r) => r.status !== 'running');
  if (lastRun) items.push({ id: 'log_integrity', tab: 'security', section: 'viewlog', state: lastRun.status === 'ok' ? 'done' : 'attention' });
  const key = JSON.stringify(items);
  useEffect(() => { onItems(JSON.parse(key) as SetupItem[]); }, [key, onItems]);
  return null;
}

/** Only a System Admin reads these screens; for everyone else the context stays empty and nothing is fetched. The page below never remounts when the admin answer arrives. */
export function SettingsAttentionProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [items, setItems] = useState<SetupItem[]>([]);
  const on = useAttentionPref() && enabled;
  return <Ctx.Provider value={on ? items : []}>{on && <Loader onItems={setItems} />}{children}</Ctx.Provider>;
}

const open = (i: SetupItem) => i.state !== 'done';

/** A small mark on a tab or section button when a row of the checklist behind it is still open. */
export function AttentionDot({ tab, section }: { tab: string; section?: string }) {
  const { t } = useTranslation();
  const items = useSetupItems().filter((i) => i.tab === tab && (section === undefined || i.section === section) && open(i));
  if (items.length === 0) return null;
  const hot = items.some((i) => i.state === 'attention');
  return <span className={`ms-1 inline-block size-2 rounded-full ${hot ? 'bg-late' : 'bg-wait'}`} data-testid={`settings-attention-dot-${tab}${section ? `-${section}` : ''}`} data-state={hot ? 'attention' : 'todo'} title={t('settings.setup_dot')}><span className="sr-only">{t('settings.setup_dot')}</span></span>;
}

/** The checklist at the top of Settings > All. */
export function SetupChecklist() {
  const { t } = useTranslation();
  const items = useSetupItems();
  if (items.length === 0) return null;
  const left = items.filter(open).length;
  return (
    <section className="card mb-3 space-y-2 p-4" data-testid="settings-checklist" aria-labelledby="settings-checklist-h">
      <h2 id="settings-checklist-h" className="font-bold">{t('settings.setup_title')}</h2>
      <p className="text-xs text-mute" data-testid="settings-checklist-count">{t('settings.setup_count', { done: items.length - left, total: items.length })}</p>
      <ul className="space-y-1 text-sm">
        {items.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-2" data-testid={`settings-setup-${i.id}`} data-state={i.state}>
            <span className={`chip ${i.state === 'done' ? 'bg-okSoft text-okText' : i.state === 'attention' ? 'bg-dangerSoft text-dangerText' : 'bg-warnSoft text-warnText'}`}>{t(`settings.setup_state_${i.state}`)}</span>
            <span>{t(`settings.setup_${i.id}`)}</span>
            {i.state !== 'done' && <Link to={`/admin/settings/${i.tab}/${i.section}`} className="btn px-2 py-0.5 text-xs" data-testid={`settings-setup-open-${i.id}`}>{t('settings.setup_open')}</Link>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The switch for the checklist and the marks (default off). Shown to a System Admin only, the only person the checklist is for. */
export function AttentionToggle() {
  const { t } = useTranslation();
  const on = useAttentionPref();
  return (
    <label className="mb-3 flex items-start gap-2 text-sm" data-testid="settings-attention-toggle-row">
      <input type="checkbox" className="mt-1" checked={on} onChange={(e) => setAttentionPref(e.target.checked)} data-testid="settings-attention-toggle" />
      <span><span className="font-semibold">{t('settings.setup_toggle')}</span><span className="block text-xs text-mute">{t('settings.setup_toggle_note')}</span></span>
    </label>
  );
}
