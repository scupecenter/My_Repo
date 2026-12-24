import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { gisAiDecide, gisAiDraft, gisRoute, useAssignGisSites, useGisCollections, useGisOverview, useReviewGisCollection, useSaveGisLayers, useSaveGisNetwork, type GisAiDraft, type GisRoute } from '@/api/gis';
import { gisOn, useMapSettings } from '@/api/mapSettings';
import { useSites } from '@/api/sites';
import { API_BASE } from '@/api/client';
import { visibleLayers } from '@/lib/gis';
import { safeHref } from '@/lib/markdown';
import { EmptyState, LoadingSkeleton } from './States';
import { Select } from '@/components/ui/Select';

/**
 * ISDP-08: the GIS network layer under the site map — project, then network, then site,
 * with live task counts, layer switches, a navigation route and a report export.
 * OSM is the base provider; Google appears only when the admin settings option is on.
 */
export function GisNetworkPanel() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const cfg = useMapSettings();
  const [project, setProject] = useState('');
  const q = useGisOverview(project || undefined);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [route, setRoute] = useState<GisRoute | null>(null);
  const [aiDraft, setAiDraft] = useState<GisAiDraft | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [siteQ, setSiteQ] = useState('');
  const [assignNetwork, setAssignNetwork] = useState('');
  const saveNetwork = useSaveGisNetwork();
  const collections = useGisCollections();
  const reviewCollection = useReviewGisCollection();
  const saveLayers = useSaveGisLayers();
  const assign = useAssignGisSites();
  const sites = useSites({ q: siteQ, region_id: '', scenario: '', overall_status: '', stage_code: '' }, siteQ.trim().length >= 2);
  const siteItems = useMemo(() => sites.data?.pages.flatMap((p) => p.items) ?? [], [sites.data]);

  if (!gisOn(cfg)) return null;
  if (q.isLoading) return <LoadingSkeleton rows={3} />;
  if (q.isError || !q.data) {
    return <section className="card p-4" data-testid="gis-panel"><h2 className="mb-2 font-bold">{t('gis.title')}</h2>
      <EmptyState testid="gis-error" title={t('gis.unavailable')} /></section>;
  }
  const d = q.data;
  const layers = visibleLayers(d.layers, cfg.default_zoom, toggled);
  const s = d.summary;
  const cards: [string, number][] = [
    ['networks', s.networks], ['assigned_sites', s.assigned_sites], ['unassigned_sites', s.unassigned_sites],
    ['sites_without_coordinates', s.sites_without_coordinates], ['open_tasks', s.open_tasks],
    ['late_tasks', s.late_tasks], ['field_pending', s.field_pending], ['field_outside_geofence', s.field_outside_geofence],
  ];

  const planRoute = async (networkId: string) => {
    const at = await new Promise<{ lat: number; lon: number } | undefined>((res) => {
      if (!navigator.geolocation) return res(undefined);
      navigator.geolocation.getCurrentPosition(
        (p) => res({ lat: p.coords.latitude, lon: p.coords.longitude }), () => res(undefined), { timeout: 4000 });
    });
    setRoute(await gisRoute(networkId, at));
  };

  return (
    <section className="card space-y-3 p-4" data-testid="gis-panel" aria-label={t('gis.title')}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-bold">{t('gis.title')}</h2>
        <span className="text-sm text-mute">{t('gis.provider')}: {cfg.gis_provider === 'google' ? t('gis.provider_google') : t('gis.provider_osm')}</span>
        <label className="ms-auto flex items-center gap-2 text-sm">
          {t('gis.project')}
          <Select className="input" data-testid="gis-project" value={project} onChange={(e) => setProject(e.target.value)}>
            <option value="">{t('gis.all_projects')}</option>
            {d.projects.map((p) => <option key={p.code} value={p.code}>{(ar && p.name_ar) || p.name_en} ({p.code})</option>)}
          </Select>
        </label>
        <a className="btn px-2 py-1 text-xs" data-testid="gis-report-csv"
          href={`${API_BASE}/gis/report?format=csv${project ? `&project_code=${encodeURIComponent(project)}` : ''}`}>{t('gis.report_csv')}</a>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="gis-summary">
        {cards.map(([k, n]) => (
          <div key={k} className="rounded border border-line p-2">
            <div className="tnum text-lg font-bold">{n}</div>
            <div className="text-xs text-mute">{t(`gis.summary.${k}`)}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2" data-testid="gis-layers">
        <span className="text-sm font-semibold">{t('gis.layers')}</span>
        {d.layers.map((l) => {
          const on = layers.some((x) => x.code === l.code);
          return (
            <button key={l.code} type="button" className={`btn px-2 py-0.5 text-xs ${on ? 'border-accent bg-accentSoft text-accentText' : ''}`}
              aria-pressed={on} data-testid={`gis-layer-${l.code}`}
              onClick={() => setToggled((v) => ({ ...v, [l.code]: !on }))}>
              <span aria-hidden className="me-1 inline-block h-2 w-2 rounded-full" style={{ background: l.color }} />
              {(ar && l.name_ar) || l.name_en}
            </button>
          );
        })}
      </div>

      {d.networks.length === 0 && <EmptyState testid="gis-empty" title={t('gis.no_networks')} />}
      {d.networks.map((n) => (
        <details key={n.id} className="rounded border border-line p-3" data-testid={`gis-network-${n.code}`} open>
          <summary className="cursor-pointer font-semibold">
            <span aria-hidden className="me-1 inline-block h-2.5 w-2.5 rounded-full" style={{ background: n.color }} />
            {n.project_code} · {(ar && n.name_ar) || n.name_en} ({n.code}) — {t('gis.site_count', { n: n.site_count })}
            <button type="button" className="btn ms-2 px-2 py-0.5 text-xs" data-testid={`gis-route-${n.code}`}
              onClick={(e) => { e.preventDefault(); void planRoute(n.id); }}>{t('gis.route')}</button>
          </summary>
          <ul className="mt-2 space-y-1 text-sm">
            {n.sites.map((site) => (
              <li key={site.id} className="flex flex-wrap items-center gap-2">
                <Link className="font-semibold text-accent" to={`/sites/${site.id}`}>{site.site_code}</Link>
                <span>{(ar && site.name_ar) || site.name}</span>
                <span className="text-mute">{t(`gis.role.${site.role}`)}</span>
                <span className="text-mute">{t('gis.tasks', { open: site.open_tasks, late: site.late_tasks })}</span>
                {!site.has_coordinates && <span className="text-lateInk">{t('gis.no_coordinates')}</span>}
                {site.has_coordinates && (
                  <a className="text-accent" target="_blank" rel="noreferrer"
                    href={`https://www.openstreetmap.org/?mlat=${site.latitude}&mlon=${site.longitude}#map=15/${site.latitude}/${site.longitude}`}>
                    {t('gis.navigate')}
                  </a>
                )}
              </li>
            ))}
          </ul>
        </details>
      ))}

      {route && (
        <div className="rounded border border-line p-3 text-sm" data-testid="gis-route-result">
          <div className="font-semibold">{t('gis.route_title', { km: (route.total_m / 1000).toFixed(1) })}</div>
          <ol className="mt-1 list-decimal ps-5">
            {route.stops.map((st) => <li key={st.id}>{st.site_code} · {st.name} — {(st.leg_m / 1000).toFixed(1)} km</li>)}
          </ol>
          {route.navigation_link && safeHref(route.navigation_link) && <a className="text-accent" target="_blank" rel="noreferrer" href={route.navigation_link}>{t('gis.open_navigation')}</a>}
        </div>
      )}

      <form className="flex flex-wrap items-end gap-2 border-t border-line pt-3" data-testid="gis-create"
        onSubmit={(e) => { e.preventDefault(); saveNetwork.mutate({ code, name_en: name, project_code: project || 'program' }); }}>
        <label className="text-sm">{t('gis.network_code')}
          <input className="input mt-1 block" required value={code} onChange={(e) => setCode(e.target.value)} data-testid="gis-new-code" /></label>
        <label className="text-sm">{t('gis.network_name')}
          <input className="input mt-1 block" required value={name} onChange={(e) => setName(e.target.value)} data-testid="gis-new-name" /></label>
        <button type="submit" className="btn px-3 py-1" disabled={saveNetwork.isPending}>{t('gis.create_network')}</button>
      </form>

      <div className="flex flex-wrap items-end gap-2" data-testid="gis-assign">
        <label className="text-sm">{t('gis.assign_network')}
          <Select className="input mt-1 block" value={assignNetwork} onChange={(e) => setAssignNetwork(e.target.value)} data-testid="gis-assign-network">
            <option value="">{t('gis.choose_network')}</option>
            {d.networks.map((n) => <option key={n.id} value={n.id}>{n.code}</option>)}
          </Select></label>
        <label className="text-sm">{t('gis.assign_site')}
          <input className="input mt-1 block" value={siteQ} onChange={(e) => setSiteQ(e.target.value)} data-testid="gis-assign-site-q" /></label>
        <div className="flex flex-wrap gap-1">
          {siteItems.slice(0, 8).map((site) => (
            <button key={site.id} type="button" className="btn px-2 py-0.5 text-xs" disabled={!assignNetwork || assign.isPending}
              data-testid={`gis-assign-${site.site_code}`}
              onClick={() => assign.mutate({ networkId: assignNetwork, siteIds: [site.id] })}>
              {site.site_code} +
            </button>
          ))}
        </div>
      </div>

      <div className="border-t border-line pt-3" data-testid="gis-collections">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">{t('gis.collections_title')}</h3>
          <button type="button" className="btn px-2 py-0.5 text-xs" disabled={saveLayers.isPending}
            data-testid="gis-save-layers"
            onClick={() => saveLayers.mutate({ layers: d.layers, reason: t('gis.layers_save_reason') })}>{t('gis.layers_save')}</button>
        </div>
        {(collections.data ?? []).slice(0, 10).map((c) => (
          <div key={c.id} className="mt-1 flex flex-wrap items-center gap-2 text-sm" data-testid={`gis-collection-${c.id}`}>
            <span className="mono">{c.site_code ?? c.site_id}</span>
            <span>{t(`gis.geofence_${c.geofence_status}`)}</span>
            <span className="text-mute">{c.state}</span>
            {c.state === 'pending' && (['reviewed', 'accepted', 'rejected'] as const).map((st) => (
              <button key={st} type="button" className="btn px-2 py-0.5 text-xs" disabled={reviewCollection.isPending}
                data-testid={`gis-collection-${st}-${c.id}`}
                onClick={() => reviewCollection.mutate({ id: c.id, state: st })}>{t(`gis.collection_${st}`)}</button>
            ))}
          </div>
        ))}
      </div>

      {cfg.gis_ai_draft_enabled && (
        <div className="border-t border-line pt-3" data-testid="gis-ai">
          <button type="button" className="btn px-3 py-1 text-sm"
            onClick={() => void gisAiDraft({ project_code: project || undefined, prompt: t('gis.ai_prompt') }).then(setAiDraft)}>
            {t('gis.ai_draft')}
          </button>
          {aiDraft && (
            <div className="mt-2 text-sm">
              <ul className="list-disc ps-5">{(aiDraft.draft.findings ?? []).map((f) => <li key={f}>{f}</li>)}</ul>
              <p className="text-mute">{t('gis.ai_draft_note')}</p>
              <div className="mt-1 flex gap-2">
                <button type="button" className="btn px-2 py-0.5 text-xs"
                  onClick={() => void gisAiDecide(aiDraft.id, 'approved').then(setAiDraft)}>{t('gis.ai_approve')}</button>
                <button type="button" className="btn px-2 py-0.5 text-xs"
                  onClick={() => void gisAiDecide(aiDraft.id, 'rejected').then(setAiDraft)}>{t('gis.ai_reject')}</button>
                <span>{t(`gis.ai_state.${aiDraft.state}`)}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
