import { useQuery } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { api } from '@/api/client';
import { useLogout } from '@/api/hooks';
import type { CountedPage, Me, Region, SiteListItem } from '@/api/types';
import type { components } from '@/api/schema';

type ClientStrip = components['schemas']['ClientAlertsStrip'];

/** The one assignment of a guest account (migration 0872): the role GUEST at level view with an end date. Staff never hold it (database guards), so its presence marks a guest. */
export function guestAssignment(me: Me | undefined) {
  return me?.assignments.find((a) => a.role.code === 'GUEST' && a.is_active_now !== false) ?? null;
}

type RegisterListItem = { register_key: string; name_en: string; name_ar?: string | null; record_count?: number };

/**
 * The client read-only portal (spec `docs/spec/client-readonly-portal.md`): the calm landing page of a guest account.
 * It reads only what the guest route list already allows (`auth/guest-routes.ts`: `/me`, `/regions`, `/sites`, `/registers`)
 * and draws no write, export, download or message control.
 */
export function Portal({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const logout = useLogout();
  const a = guestAssignment(me);
  const regionIds = a && a.region_ids !== 'all' ? a.region_ids : [];
  const moduleKeys = a && a.module_keys !== 'all' ? a.module_keys : [];
  const until = a?.valid_to ? new Date(a.valid_to) : null;
  const dateFmt = new Intl.DateTimeFormat(i18n.language === 'ar' ? 'ar-LY' : 'en-GB', { dateStyle: 'long' });
  const regions = useQuery({ queryKey: ['regions'], queryFn: () => api.get<{ items: Region[] }>('/regions') });
  const sites = useQuery({
    queryKey: ['portal-sites', ...regionIds],
    queryFn: () => api.get<CountedPage<SiteListItem>>('/sites', { query: { limit: 6, ...(regionIds.length ? { region_id: regionIds } : {}) } }),
  });
  const registers = useQuery({ queryKey: ['portal-registers'], queryFn: () => api.get<{ items: RegisterListItem[] }>('/registers') });
  // FINAL-D3 client view: the expiry chips, drawn only while the Settings option is on (the endpoint answers nothing otherwise)
  const strip = useQuery({ queryKey: ['client-alerts-strip'], queryFn: () => api.get<ClientStrip>('/dashboard/client-alerts-strip') });
  const regionName = (id: number) => {
    const r = regions.data?.items.find((x) => Number(x.id) === id);
    return r ? (i18n.language === 'ar' ? (r.name_ar ?? r.name_en) : r.name_en) : String(id);
  };
  const siteTotal = sites.data?.counts?.total ?? sites.data?.page.total ?? 0;
  return (
    <div className="mx-auto max-w-2xl p-6" data-testid="portal">
      <header className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-lg font-semibold">{t('app.name')}</h1>
        <button className="btn" data-testid="portal-signout" onClick={() => logout.mutate(undefined, { onSuccess: () => nav('/login') })}>
          <LogOut size={14} aria-hidden />{t('top.sign_out')}
        </button>
      </header>
      <p className="mb-1 text-base" data-testid="portal-welcome">{t('portal.welcome', { name: me.user.display_name })}</p>
      <p className="mb-2 text-sm text-mute">{t('portal.intro')}</p>
      {until && <p className="mb-2 text-sm" data-testid="portal-until">{t('portal.until', { date: dateFmt.format(until) })}</p>}
      <p className="mb-6 text-xs text-mute" data-testid="portal-readonly">{t('portal.readonly')}</p>

      {strip.data?.enabled && strip.data.expiries.length > 0 && (
        <section className="mb-4" data-testid="portal-alerts">
          <h2 className="mb-1 text-sm font-semibold">{t('portal.alerts')}</h2>
          <ul className="flex flex-wrap gap-2">
            {strip.data.expiries.map((e) => (
              <li key={e.register_key} className="rounded border border-line px-2 py-1 text-sm" data-testid={`portal-alert-${e.register_key}`}>
                {t('portal.alerts_chip', { name: i18n.language === 'ar' ? (e.name_ar ?? e.name_en) : e.name_en, expired: e.expired, soon: e.soon, days: e.lead_days })}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mb-4">
        <h2 className="mb-1 text-sm font-semibold">{t('portal.regions')}</h2>
        <ul className="flex flex-wrap gap-2" data-testid="portal-regions">
          {regionIds.map((id) => <li key={id} className="rounded border border-line px-2 py-1 text-sm">{regionName(id)}</li>)}
        </ul>
      </section>

      <section className="mb-4">
        <h2 className="mb-1 text-sm font-semibold">{t('portal.modules')}</h2>
        <ul className="flex flex-wrap gap-2" data-testid="portal-modules">
          {moduleKeys.map((k) => <li key={k} className="rounded border border-line px-2 py-1 text-sm">{t(`module.${k}`, { defaultValue: k })}</li>)}
        </ul>
      </section>

      <section className="mb-4">
        <h2 className="mb-1 text-sm font-semibold">{t('portal.sites', { count: siteTotal })}</h2>
        <ul className="space-y-1" data-testid="portal-sites">
          {(sites.data?.items ?? []).map((s) => (
            <li key={s.id} className="rounded border border-line px-2 py-1 text-sm">
              <span className="font-mono">{s.site_code}</span> {i18n.language === 'ar' ? (s.name_ar ?? s.name) : s.name}
            </li>
          ))}
          {sites.data && siteTotal === 0 && <li className="text-sm text-mute">{t('portal.empty_sites')}</li>}
        </ul>
      </section>

      <section className="mb-4">
        <h2 className="mb-1 text-sm font-semibold">{t('portal.registers', { count: registers.data?.items.length ?? 0 })}</h2>
        <ul className="space-y-1" data-testid="portal-registers">
          {(registers.data?.items ?? []).map((r) => (
            <li key={r.register_key} className="flex items-center justify-between rounded border border-line px-2 py-1 text-sm">
              <span>{i18n.language === 'ar' ? (r.name_ar ?? r.name_en) : r.name_en}</span>
              {typeof r.record_count === 'number' && <span className="text-mute">{t('portal.records', { count: r.record_count })}</span>}
            </li>
          ))}
          {registers.data && registers.data.items.length === 0 && <li className="text-sm text-mute">{t('portal.empty_registers')}</li>}
        </ul>
      </section>
    </div>
  );
}
