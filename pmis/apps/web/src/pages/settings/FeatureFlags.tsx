import { Flag } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useMe } from '@/api/hooks';
import { useFeatureFlags, useSetFeatureFlag, type FeatureFlagItem } from '@/api/featureFlags';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { isAdmin } from '@/lib/perm';
import { QueryFallback } from '@/components/States';
import { fmtDateTime } from '@/lib/time';

/** The screen of Settings that owns each flag (tab/section). A flag that is not listed has no link; it is still shown, by its key. */
export const FLAG_HOME: Record<string, string> = {
  'calendar.official_confirmed': 'sla/calendar',
  'comments.threads': 'alerts/threads',
  'dashboard.exclude_overrides': 'screens/dashboard',
  'dashboard.finance_readers': 'screens/dashboard',
  'expiry.radar': 'alerts/expiry',
  'export.unattended': 'data/export',
  'gecol.order_warnings': 'registers/gecol',
  'integrations.outbound_enabled': 'alerts/outbound',
  'security.api_tokens': 'security/tokens',
  'security.guest_access': 'security/guests',
  'security.new_device_code': 'security/newdevice',
  'security.passkeys': 'security/passkeys',
  'security.support_access': 'security/support',
  'tasks.idle_alert': 'workflow/idle',
  'templates.change_notice': 'data/imports',
  'ui.features.dash_default_filter': 'screens/dashboard',
  'ui.features.field_pwa': 'screens/field-mode',
  'ui.features.map': 'screens/map',
};
const homeOf = (key: string): string | null => FLAG_HOME[key] ?? (key.startsWith('ui.features.') ? 'screens/interface' : null);
/** i18n key of the name of a flag: dots become underscores. */
export const flagNameKey = (key: string) => `featureFlags.k.${key.replace(/\./g, '_')}`;

type Filter = 'all' | 'on' | 'off';

/**
 * Settings > Data > Feature flags (settings review item 25). Every switch the settings table holds and whether it is on. An interface feature (`ui.features.*`) can be switched here with a reason by a
 * person who holds `admin.feature_flags` edit together with `admin.settings` edit (System Admin, or a delegation naming both); every other flag is read only and links to the Settings screen that owns it. System administrators only.
 */
export function FeatureFlags() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const q = useFeatureFlags();
  const me = useMe(true);
  const toast = useToast();
  const set = useSetFeatureFlag();
  const [target, setTarget] = useState<FeatureFlagItem | null>(null);
  const holds = (k: string) => !!me.data?.effective.grants.some((g) => (g.action as string) === 'edit' && (g.module_key as string) === k);
  // The write's door also needs admin.settings edit, so the switch shows only when both keys are held: no dead switch.
  const canSwitch = isAdmin(me.data) || (holds('admin.feature_flags') && holds('admin.settings'));
  const [filter, setFilter] = useState<Filter>('all');
  const [text, setText] = useState('');
  const name = (f: FeatureFlagItem) => t(flagNameKey(f.key), { defaultValue: f.key });
  const rows = useMemo(() => {
    const n = text.trim().toLowerCase();
    return (q.data?.items ?? []).filter((f) => (filter === 'all' || (filter === 'on') === f.enabled) && (!n || f.key.toLowerCase().includes(n) || name(f).toLowerCase().includes(n)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data, filter, text, i18n.language]);
  if (!q.data) return <QueryFallback queries={[q]} testid="flags-loading" />;
  const d = q.data;
  return (
    <section className="card space-y-4 p-4" data-testid="page-feature-flags">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Flag size={16} aria-hidden />{t('featureFlags.title')}</h2>
        <p className="text-sm text-mute">{t('featureFlags.note')}</p>
      </div>
      <p className="text-sm" data-testid="flags-counts">{t('featureFlags.counts', { total: d.total, on: d.on, off: d.off })}</p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="ff-search">{t('featureFlags.search')}</label>
        <input id="ff-search" className="input w-64" data-testid="flags-search" placeholder={t('featureFlags.search')} value={text} onChange={(e) => setText(e.target.value)} />
        {(['all', 'on', 'off'] as const).map((f) => (
          <button key={f} type="button" className={`btn ${filter === f ? 'btn-primary' : ''}`} aria-pressed={filter === f} data-testid={`flags-filter-${f}`} onClick={() => setFilter(f)}>{t(`featureFlags.f_${f}`)}</button>
        ))}
      </div>
      {rows.length === 0 ? <p className="text-sm text-mute" data-testid="flags-empty">{t('featureFlags.empty')}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="flags-table">
            <thead><tr className="text-start text-xs text-mute"><th className="p-2 text-start">{t('featureFlags.col_name')}</th><th className="p-2 text-start">{t('featureFlags.col_key')}</th><th className="p-2 text-start">{t('featureFlags.col_state')}</th><th className="p-2 text-start">{t('featureFlags.col_changed')}</th><th className="p-2 text-start">{t('featureFlags.col_where')}</th>{canSwitch && <th className="p-2 text-start">{t('featureFlags.col_action')}</th>}</tr></thead>
            <tbody>
              {rows.map((f) => {
                const home = homeOf(f.key);
                return (
                  <tr key={f.key} className="border-t border-line" data-testid={`flag-${f.key}`}>
                    <td className="p-2 font-semibold">{name(f)}</td>
                    <td className="p-2 font-mono text-xs" dir="ltr">{f.key}</td>
                    <td className="p-2"><span className={`chip ${f.enabled ? 'bg-okSoft text-okText' : 'bg-card2 text-mute'}`} data-testid={`flag-state-${f.key}`}>{t(f.enabled ? 'featureFlags.on' : 'featureFlags.off')}</span></td>
                    <td className="p-2 text-xs text-mute">{f.updated_at ? fmtDateTime(f.updated_at, lang) : t('featureFlags.never')}</td>
                    <td className="p-2">{home ? <Link className="text-accent underline" data-testid={`flag-open-${f.key}`} to={`/admin/settings/${home}`}>{t('featureFlags.open')}</Link> : <span className="text-xs text-mute">{t('featureFlags.no_screen')}</span>}</td>
                    {canSwitch && <td className="p-2">{f.editable ? <button type="button" className="btn" data-testid={`flag-switch-${f.key}`} onClick={() => { set.reset(); setTarget(f); }}>{t('featureFlags.switch')}</button> : null}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {target && (
        <FormDialog open onClose={() => setTarget(null)} testid="flag-dialog" busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          title={t(target.enabled ? 'featureFlags.off_title' : 'featureFlags.on_title', { name: name(target) })}
          onSubmit={(reason) => set.mutate({ key: target.key, enabled: !target.enabled, reason, version: d.version }, { onSuccess: () => { toast(t('featureFlags.done')); setTarget(null); } })}>
          <p className="text-sm text-mute" dir="ltr">{target.key}</p>
        </FormDialog>
      )}
    </section>
  );
}
