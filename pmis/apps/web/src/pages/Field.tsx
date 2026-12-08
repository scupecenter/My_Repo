import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, CloudOff, FileSignature, Image as ImageIcon, Inbox, ListTodo, Navigation, Plus, RefreshCw, RotateCcw, Send, Trash2, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useFieldPwaSettings, useFieldWorker, useOnline } from '@/api/fieldPwa';
import { useMe } from '@/api/hooks';
import { useMapSettings } from '@/api/mapSettings';
import { api } from '@/api/client';
import type { Snag, SnagSeverity, SnagSeverityList, SnagType } from '@/api/qc';
import { useUiFeatures } from '@/api/uiFeatures';
import type { RegisterDefinition, RegisterRecord, TaskSummary } from '@/api/types';
import { FieldCheckin } from '@/components/FieldCheckin';
import { FieldFormsPanel, type FormDraft } from '@/components/FieldFormsPanel';
import { FieldNewSnag, type NewSnagInput } from '@/components/FieldNewSnag';
import { FieldRegistersPanel, type EntryDraft } from '@/components/FieldRegistersPanel';
import { PageHeader } from '@/components/PageHeader';
import { useToast } from '@/components/Toast';
import { enqueue, indexedDbStore, labelOf, memoryStore, newActionId, snapshotFresh, type FieldAction, type FieldStore } from '@/lib/fieldOutbox';
import { apiSender, registerFieldSender, requeue, syncOutbox } from '@/lib/fieldSync';
import { useWeatherForecast } from '@/api/weather';
import { WeatherCredit } from '@/components/WeatherBadge';
import { accessOf, daysOf } from '@/lib/weather';
import { formatDistance, nearestFirst, type LatLon } from '@/lib/geoDistance';

/**
 * Field mode (contract 0.15.340, migration 0411): a narrow screen for site teams with a weak connection. It shows the person's tasks and the snags of a site,
 * takes a photo of the fix and submits the fix; each action is queued on the device and sent when there is a connection (see lib/fieldSync.ts for the rules).
 * Approving or rejecting a snag is not here: it stays with L2 and is never done offline.
 * Lists are read online and kept on the device (the last read, for the cache hours of the setting); offline the last read shows with its age.
 */
type FieldTab = 'tasks' | 'snags' | 'checkin' | 'forms' | 'queue';

// GAP2-11: a snag reported from the site is one queued action. On sync the report is raised with the action id as its Idempotency-Key (a replay after a
// lost answer returns the first answer), then its photo goes to the snag it made. The server checks the rights again when the action is sent.
registerFieldSender('snag_create', async (a) => {
  const p = (a.payload ?? {}) as { site_id?: string; snag_type_id?: string; scope?: 'CW' | 'TE'; title?: string; description?: string; severity?: string };
  const created = await api.post<Snag>(`/sites/${p.site_id}/snags`, { body: { snag_type_id: p.snag_type_id, scope: p.scope, title: p.title, ...(p.description ? { description: p.description } : {}), severity: p.severity }, idempotencyKey: a.id });
  if (a.blob) {
    const f = new FormData();
    f.append('file', a.blob, a.fileName ?? 'photo.jpg');
    if (a.lat != null && a.lon != null) { f.append('device_lat', String(a.lat)); f.append('device_lon', String(a.lon)); }
    if (a.inAppCamera) f.append('in_app_camera', 'true');
    await api.post(`/snags/${created.id}/photos`, { body: f, idempotencyKey: `${a.id}-photo` });
  }
  return { kind: 'ok' };
});

// GAP2-11: verified check-in/sign-off/completion payloads queue like snag reports and send to the site field-events door with the action id as Idempotency-Key.
for (const kind of ['crew_checkin', 'customer_signoff', 'field_completion'] as const) {
  registerFieldSender(kind, async (a) => {
    const payload = (a.payload ?? {}) as { site_id?: string };
    await api.post(`/sites/${payload.site_id}/field-events`, { body: { kind, payload: a.payload }, idempotencyKey: a.id });
    return { kind: 'ok' };
  });
}

type Page<T> = { items: T[] };
const BUCKETS = ['late', 'do_now', 'waiting'] as const;

/** Reads online and keeps the answer; when the read fails (no connection) the kept answer is returned if it is still fresh. */
function useKept<T>(store: FieldStore | null, key: string, cacheHours: number, enabled: boolean, read: () => Promise<T>) {
  return useQuery<{ data: T; at: string | null; offline: boolean } | null>({
    queryKey: ['field', key, !!store], enabled: enabled && !!store, retry: false, staleTime: 15_000,
    queryFn: async () => {
      try {
        const data = await read();
        await store!.putSnapshot(key, data);
        return { data, at: null, offline: false };
      } catch (e) {
        const snap = await store!.getSnapshot(key);
        if (snapshotFresh(snap, cacheHours)) return { data: snap!.data as T, at: snap!.at, offline: true };
        throw e;
      }
    },
  });
}

const geo = (): Promise<{ lat: number; lon: number } | null> => new Promise((res) => {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return res(null);
  navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lon: p.coords.longitude }), () => res(null), { timeout: 5000, maximumAge: 60_000 });
});

export function Field() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const me = useMe(true).data;
  const cfg = useFieldPwaSettings();
  const mapCfg = useMapSettings();
  const online = useOnline();
  useFieldWorker(cfg.enabled);
  const store = useMemo<FieldStore | null>(() => (me ? (typeof indexedDB === 'undefined' ? memoryStore() : indexedDbStore(me.user.id)) : null), [me]);
  const [queue, setQueue] = useState<FieldAction[]>([]);
  const [tab, setTab] = useState<FieldTab>('tasks');
  // auto-fill: the site last worked on (only its id, kept on this device)
  const siteKey = `sham-field-site-${me?.user.id ?? ''}`;
  const legacySiteKey = `gsdn-field-site-${me?.user.id ?? ''}`;
  const [siteChoice, setSiteChoice] = useState<string | null | undefined>(undefined);
  const stored = useMemo(() => { try { return me ? (localStorage.getItem(siteKey) ?? localStorage.getItem(legacySiteKey)) : null; } catch { return null; } }, [me, siteKey, legacySiteKey]);
  const siteId = siteChoice === undefined ? stored : siteChoice;
  const setSiteId = (v: string | null) => { setSiteChoice(v); try { if (v) localStorage.setItem(siteKey, v); else localStorage.removeItem(siteKey); localStorage.removeItem(legacySiteKey); } catch { /* storage may be blocked */ } };
  const syncing = useRef(false);

  const reload = useCallback(async () => { if (store) setQueue(await store.list()); }, [store]);
  const sync = useCallback(async () => {
    if (!store || syncing.current) return;
    syncing.current = true;
    try {
      const r = await syncOutbox(store, apiSender);
      if (r.sent) { void qc.invalidateQueries({ queryKey: ['field'] }); void qc.invalidateQueries({ queryKey: ['field-forms-site'] }); toast(t('field.synced', { count: r.sent })); }
    } finally { syncing.current = false; await reload(); }
  }, [store, qc, toast, t, reload]);

  useEffect(() => {
    let live = true;
    void store?.list().then((q) => { if (live) setQueue(q); });
    return () => { live = false; };
  }, [store]);
  const waiting = queue.filter((a) => a.state === 'waiting').length;
  // a sync on opening, when the connection comes back, and every few seconds while something waits
  useEffect(() => { if (cfg.enabled && online && waiting) void sync(); }, [cfg.enabled, online, waiting, sync]);
  useEffect(() => {
    if (!cfg.enabled || !online || !waiting) return;
    const id = window.setInterval(() => { void sync(); }, cfg.sync_seconds * 1000);
    return () => window.clearInterval(id);
  }, [cfg.enabled, cfg.sync_seconds, online, waiting, sync]);

  const tasks = useKept<TaskSummary[]>(store, 'my-tasks', cfg.cache_hours, cfg.enabled, async () => {
    const pages = await Promise.all(BUCKETS.map((b) => api.get<Page<TaskSummary>>('/me/tasks', { query: { bucket: b, limit: 100 } })));
    const seen = new Map<string, TaskSummary>();
    pages.forEach((p) => p.items.forEach((x) => seen.set(x.id, x)));
    return [...seen.values()];
  });
  const sites = useMemo(() => {
    const m = new Map<string, string>();
    (tasks.data?.data ?? []).forEach((x) => m.set(x.site_id, x.site_code));
    return [...m.entries()].map(([id, code]) => ({ id, code })).sort((a, b) => a.code.localeCompare(b.code));
  }, [tasks.data]);
  const regKeys = useUiFeatures().field_registers?.keys ?? [];
  const regDefs = useKept<RegisterDefinition[]>(store, 'register-defs', cfg.cache_hours, cfg.enabled && regKeys.length > 0, async () => (await api.get<{ items: RegisterDefinition[] }>('/registers')).items);
  const [regOpen, setRegOpen] = useState('');
  const regEntries = useKept<RegisterRecord[]>(store, `reg-entries:${regOpen}:${siteId ?? ''}`, cfg.cache_hours, cfg.enabled && !!regOpen && !!siteId,
    async () => (await api.get<Page<RegisterRecord>>(`/registers/${regOpen}/records`, { query: { site_id: siteId ?? undefined, state: 'entry', limit: 50 } })).items);
  // N-099: the distance to each site, nearest first. The device position is read only when the button is pressed and is not kept.
  const showDistance = cfg.show_distance !== false && sites.length > 1;
  const [here, setHere] = useState<LatLon | null>(null);
  const [locating, setLocating] = useState(false);
  const coordsKey = sites.map((x) => x.id).join(',');
  const coords = useKept<Record<string, LatLon | null>>(store, `sitecoords:${coordsKey}`, cfg.cache_hours, cfg.enabled && sites.length > 0, async () => {
    const out: Record<string, LatLon | null> = {};
    await Promise.all(sites.map(async (x) => {
      const d = await api.get<{ latitude?: number | null; longitude?: number | null }>(`/sites/${x.id}`);
      out[x.id] = typeof d.latitude === 'number' && typeof d.longitude === 'number' ? { lat: d.latitude, lon: d.longitude } : null;
    }));
    return out;
  });
  const sitesByDistance = useMemo(() => (here && coords.data ? nearestFirst(sites, coords.data.data, here) : sites.map((x) => ({ ...x, km: null as number | null }))), [here, coords.data, sites]);
  const findNearest = async () => {
    if (!coords.data || !Object.values(coords.data.data).some(Boolean)) { toast(t('field.nearest_none')); return; }
    setLocating(true);
    const p = await geo();
    setLocating(false);
    if (!p) { toast(t('field.nearest_denied'), 'err'); return; }
    setHere(p);
    const first = nearestFirst(sites, coords.data.data, p)[0];
    if (first && first.km !== null) setSiteId(first.id);
  };
  const snags = useKept<Snag[]>(store, `snags:${siteId ?? ''}`, cfg.cache_hours, cfg.enabled && !!siteId, async () => (await api.get<Page<Snag>>(`/sites/${siteId}/snags`, { query: { limit: 200 } })).items);
  // GAP2-11: the report form reads the types and severities the device kept from its last online read, so it still opens without a connection.
  const snagTypes = useKept<SnagType[]>(store, 'snag-types', cfg.cache_hours, cfg.enabled, async () => (await api.get<{ items: SnagType[] }>('/snag-types')).items);
  const severities = useKept<SnagSeverity[]>(store, 'snag-severities', cfg.cache_hours, cfg.enabled, async () => (await api.get<SnagSeverityList>('/snag-severities')).items.filter((x) => x.is_active));
  const [newSnag, setNewSnag] = useState(false);
  // N-078: the weather and access note of the chosen site (Settings > Screens > Map). The forecast is the server cache of the weather overlay
  // (setting weather.config); the browser never calls a weather host. Nothing shows while that overlay is off.
  const fc = useWeatherForecast(cfg.enabled && mapCfg.weather_mode === 'forecast');
  const wxDays = siteId && fc.data ? daysOf(fc.data, siteId) : [];
  async function add(snag: Snag, kind: 'photo' | 'submit', file?: File, inApp = false) {
    if (!store) return;
    const pos = file ? await geo() : null;
    const r = await enqueue(store, kind === 'photo'
      ? { kind: 'snag_photo', snagId: snag.id, snagLabel: `${snag.site_code} ${snag.title ?? ''}`.trim(), blob: file, fileName: file?.name, capturedAt: new Date().toISOString(), lat: pos?.lat ?? null, lon: pos?.lon ?? null, inAppCamera: inApp }
      : { kind: 'snag_submit', snagId: snag.id, snagLabel: `${snag.site_code} ${snag.title ?? ''}`.trim() }, cfg);
    if (!r.ok) { toast(t(r.reason === 'queue_full' ? 'field.queue_full' : 'field.too_large', { max: cfg.max_photo_mb })); return; }
    await reload();
    toast(t('field.queued'));
    if (online) void sync();
  }
  async function addNewSnag(input: NewSnagInput, file?: File, inApp = false) {
    if (!store || !siteId) return;
    const pos = file ? await geo() : null;
    const r = await enqueue(store, {
      kind: 'snag_create', groupId: `site:${siteId}`, label: input.title, payload: { site_id: siteId, ...input },
      ...(file ? { blob: file, fileName: file.name, capturedAt: new Date().toISOString(), lat: pos?.lat ?? null, lon: pos?.lon ?? null, inAppCamera: inApp } : {}),
    }, cfg);
    if (!r.ok) { toast(t(r.reason === 'queue_full' ? 'field.queue_full' : 'field.too_large', { max: cfg.max_photo_mb })); return; }
    setNewSnag(false);
    await reload();
    toast(t('field.queued'));
    if (online) void sync();
  }
  async function addCheckin(kind: 'crew_checkin' | 'customer_signoff' | 'field_completion', payload: Record<string, unknown>, label: string) {
    if (!store || !siteId) return;
    const r = await enqueue(store, { kind, groupId: `site:${siteId}`, label, payload }, cfg);
    if (!r.ok) { toast(t(r.reason === 'queue_full' ? 'field.queue_full' : 'field.too_large', { max: cfg.max_photo_mb })); return; }
    await reload();
    toast(t('field.queued'));
    if (online) void sync();
  }
  /** A filled form (0.15.1496): queued like a photo, with the site, the answers and the signature; each form is its own group so one refusal never blocks another. */
  async function addForm(d: FormDraft): Promise<boolean> {
    if (!store || !siteId) return false;
    const code = sites.find((s) => s.id === siteId)?.code ?? '';
    const r = await enqueue(store, { kind: 'form_submit', snagId: `form:${newActionId()}`, snagLabel: `${d.formLabel} ${code}`.trim(), siteId, formCode: d.formCode, answers: d.answers, signature: d.signature, signerName: d.signerName, capturedAt: new Date().toISOString() }, cfg);
    if (!r.ok) { toast(t(r.reason === 'queue_full' ? 'field.queue_full' : 'field.too_large', { max: cfg.max_photo_mb })); return false; }
    await reload();
    toast(t('field.queued'));
    if (online) void sync();
    return true;
  }
  /** A register entry (0.15.1502): a new record or a change of one, queued with the data and (for a change) the version it was read at. Each record is its own group. */
  async function addEntry(d: EntryDraft): Promise<boolean> {
    if (!store || !siteId) return false;
    const code = sites.find((s) => s.id === siteId)?.code ?? '';
    const r = await enqueue(store, { kind: 'register_entry', snagId: `reg:${d.recordId ?? newActionId()}`, snagLabel: `${d.registerLabel} ${code}`.trim(), siteId, registerKey: d.registerKey, recordId: d.recordId, baseVersion: d.baseVersion, recordData: d.data, capturedAt: new Date().toISOString() }, cfg);
    if (!r.ok) { toast(t(r.reason === 'queue_full' ? 'field.queue_full' : 'field.too_large', { max: cfg.max_photo_mb })); return false; }
    await reload();
    toast(t('field.queued'));
    if (online) void sync();
    return true;
  }
  async function discard(a: FieldAction) { await store?.remove(a.id); await reload(); }
  /** The person takes an action that needed attention back into the queue and sends it right away when there is a connection. */
  async function retryAction(a: FieldAction) { if (!store) return; await requeue(store, a); await reload(); if (online) void sync(); }

  if (!cfg.enabled) {
    return (
      <div className="space-y-3" data-testid="page-field">
        <PageHeader title={t('field.title')} settings="field_pwa" />
        <p className="card p-4 text-mute" data-testid="field-off">{t('field.off')}</p>
      </div>
    );
  }
  const pendingOf = (id: string) => queue.filter((a) => a.snagId === id && a.state !== 'done');
  const attention = queue.filter((a) => a.state === 'attention').length;
  const tabs: { key: FieldTab; label: string; icon: typeof ListTodo; badge: number }[] = [
    { key: 'tasks', label: t('field.tab_tasks'), icon: ListTodo, badge: tasks.data?.data.length ?? 0 },
    { key: 'snags', label: t('field.tab_snags'), icon: TriangleAlert, badge: snags.data?.data.filter((s) => s.state === 'open' || s.state === 'fix_submitted').length ?? 0 },
    { key: 'checkin', label: t('field.tab_checkin'), icon: Navigation, badge: 0 },
    { key: 'forms', label: t('field.tab_forms'), icon: FileSignature, badge: 0 },
    { key: 'queue', label: t('field.tab_queue'), icon: Inbox, badge: waiting + attention },
  ];
  return (
    <div className="space-y-4 pb-20" data-testid="page-field">
      <PageHeader title={t('field.title')} subtitle={t('field.subtitle')} settings="field_pwa" />
      {!online && <p role="status" className="card flex items-center gap-2 p-3 text-waitInk" data-testid="field-offline"><CloudOff size={16} aria-hidden />{t('field.offline')}</p>}
      {(tasks.data?.offline || snags.data?.offline) && <p className="text-sm text-mute" data-testid="field-stale">{t('field.stale', { at: new Date((tasks.data?.at ?? snags.data?.at) as string).toLocaleString() })}</p>}

      {tab === 'queue' && <section className="card space-y-2 p-4" data-testid="field-queue">
        <div className="flex items-center gap-2">
          <h2 className="font-bold">{t('field.queue_title')}</h2>
          <span className="chip bg-card text-ink" data-testid="field-waiting">{waiting}</span>
          <button type="button" className="btn ms-auto" disabled={!online || !waiting} onClick={() => void sync()} data-testid="field-sync"><RefreshCw size={14} aria-hidden />{t('field.sync_now')}</button>
        </div>
        {queue.filter((a) => a.state !== 'done').length === 0 && <p className="text-sm text-mute">{t('field.queue_empty')}</p>}
        {queue.filter((a) => a.state !== 'done').map((a) => (
          <div key={a.id} className="flex flex-wrap items-center gap-2 border-t border-line pt-2 text-sm" data-testid={`field-action-${a.state}`}>
            <span>{t(a.kind === 'snag_photo' ? 'field.k_photo' : a.kind === 'snag_submit' ? 'field.k_submit' : `field.k_${a.kind}`, { defaultValue: a.kind })}</span>
            <span className="text-mute">{labelOf(a)}</span>
            <span className={`chip ${a.state === 'attention' ? 'bg-lateBg text-lateInk' : 'bg-waitBg text-waitInk'}`}>{t(`field.s_${a.state}`)}</span>
            {a.state === 'attention' && <span className="text-lateInk" data-testid="field-reason">{t(`field.r_${a.reason}`, { defaultValue: a.message || a.reason || '' })}{a.message && a.reason && !['earlier_failed', 'retries_exhausted'].includes(a.reason) ? `: ${a.message}` : ''}</span>}
            {a.state === 'attention' && <button type="button" className="btn ms-auto" onClick={() => void retryAction(a)} data-testid="field-retry"><RotateCcw size={14} aria-hidden />{t('field.retry')}</button>}
            {a.state === 'attention' && <button type="button" className="btn" onClick={() => void discard(a)} data-testid="field-discard"><Trash2 size={14} aria-hidden />{t('field.discard')}</button>}
          </div>
        ))}
      </section>}

      {tab === 'tasks' && <section className="card space-y-2 p-4" data-testid="field-tasks">
        <h2 className="font-bold">{t('field.tasks_title')}</h2>
        {tasks.isError && <p role="alert" className="text-lateInk">{t('field.no_data')}</p>}
        {tasks.data && (tasks.data.data.length === 0 ? <p className="text-sm text-mute">{t('field.tasks_none')}</p> : (
          <ul className="space-y-1">
            {tasks.data.data.slice(0, 60).map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid="field-task">
                <Link to={`/sites/${x.site_id}`} className="font-mono text-link">{x.site_code}</Link>
                <span>{x.name_en}</span><span className="chip bg-card text-ink">{x.state}</span>
                {x.planned_date && <span className="text-mute">{x.planned_date}</span>}
              </li>
            ))}
          </ul>
        ))}
      </section>}

      {tab === 'checkin' && <section className="card space-y-3 p-4" data-testid="field-checkin">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-bold">{t('field.ci_title')}</h2>
          <select className="input" aria-label={t('field.pick_site')} data-testid="field-ci-site" value={siteId ?? ''} onChange={(e) => setSiteId(e.target.value || null)}>
            <option value="">{t('field.pick_site')}</option>
            {sitesByDistance.map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}
          </select>
        </div>
        {siteId
          ? <FieldCheckin siteId={siteId} site={coords.data?.data[siteId] ?? null} crewSeed={me?.user.display_name ?? me?.user.id ?? ''} settings={cfg.checkin} onQueue={(kind, payload, label) => void addCheckin(kind, payload, label)} />
          : <p className="text-sm text-mute">{t('field.pick_site')}</p>}
      </section>}

      {tab === 'snags' && <section className="card space-y-3 p-4" data-testid="field-snags">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-bold">{t('field.snags_title')}</h2>
          <select className="input" aria-label={t('field.pick_site')} data-testid="field-site" value={siteId ?? ''} onChange={(e) => setSiteId(e.target.value || null)}>
            <option value="">{t('field.pick_site')}</option>
            {sitesByDistance.map((s) => <option key={s.id} value={s.id}>{s.km === null ? s.code : `${s.code} · ${t('field.site_away', { distance: formatDistance(s.km, cfg.distance_unit ?? 'km') })}`}</option>)}
          </select>
          {showDistance && <button type="button" className="btn text-sm" data-testid="field-nearest" disabled={locating || !coords.data} title={t('field.nearest_note')} onClick={() => void findNearest()}><Navigation size={14} aria-hidden />{locating ? t('field.nearest_busy') : t('field.nearest')}</button>}
          {siteId && <button type="button" className={`btn text-sm ${newSnag ? 'btn-accent' : ''}`} data-testid="field-new-snag" aria-expanded={newSnag} onClick={() => setNewSnag((v) => !v)}><Plus size={14} aria-hidden />{t('field.new_snag')}</button>}
        </div>
        {newSnag && siteId && (
          snagTypes.data && severities.data
            ? <FieldNewSnag types={snagTypes.data.data} severities={severities.data.data} onQueue={(input, file, inApp) => void addNewSnag(input, file, inApp)} onCancel={() => setNewSnag(false)} />
            : <p className="text-sm text-mute" data-testid="field-ns-loading">{t('field.no_data')}</p>
        )}
        {mapCfg.weather_mode === 'manual' && siteId && (i18n.language.startsWith('ar') ? mapCfg.weather_note_ar || mapCfg.weather_note_en : mapCfg.weather_note_en || mapCfg.weather_note_ar) && (
          <div className="space-y-1 border-t border-line pt-2" data-testid="field-weather">
            <h3 className="text-sm font-semibold">{t('field.weather_title')}</h3>
            <p className="text-sm" data-testid="field-weather-manual">{i18n.language.startsWith('ar') ? mapCfg.weather_note_ar || mapCfg.weather_note_en : mapCfg.weather_note_en || mapCfg.weather_note_ar}</p>
          </div>
        )}
        {mapCfg.weather_mode === 'forecast' && siteId && fc.data?.enabled && (
          <div className="space-y-1 border-t border-line pt-2" data-testid="field-weather">
            <h3 className="text-sm font-semibold">{t('field.weather_title')}</h3>
            {fc.isError && <p role="alert" className="text-sm text-lateInk" data-testid="field-weather-failed">{t('field.weather_failed')}</p>}
            {!fc.isError && wxDays.length === 0 && <p className="text-sm text-mute" data-testid="field-weather-none">{t('field.weather_none')}</p>}
            {wxDays.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {wxDays.map((d) => { const a = accessOf(d, fc.data!.thresholds); return (
                  <li key={d.date} className="chip bg-card text-ink" data-testid={`field-weather-day-${a}`}>
                    <span className="font-semibold">{new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}</span>{' '}
                    <span dir="ltr">{d.tmin !== null ? Math.round(d.tmin) : '—'}–{d.tmax !== null ? Math.round(d.tmax) : '—'}°</span>
                    {(d.rain_mm ?? 0) > 0 && <span dir="ltr"> {d.rain_mm} mm</span>}
                    {' '}<span className={a === 'poor' ? 'text-lateInk' : 'text-ok'}>{t(`field.w_${a}`)}</span>
                  </li>
                ); })}
              </ul>
            )}
            {fc.data.provider && <WeatherCredit provider={fc.data.provider} />}
          </div>
        )}
        {snags.isError && <p role="alert" className="text-lateInk">{t('field.no_data')}</p>}
        {snags.data && snags.data.data.filter((s) => s.state === 'open' || s.state === 'fix_submitted').map((s) => {
          const can = (s.allowed_actions ?? []).includes('upload') || (s.allowed_actions ?? []).includes('submit');
          const mine = pendingOf(s.id);
          return (
            <article key={s.id} className="space-y-2 border-t border-line pt-2" data-testid="field-snag">
              <div className="flex flex-wrap items-center gap-2"><b>{s.title ?? s.snag_type.code}</b><span className="chip bg-card text-ink">{s.state}</span>{mine.length > 0 && <span className="chip bg-waitBg text-waitInk">{t('field.pending', { count: mine.length })}</span>}</div>
              {(s.photos_missing ?? []).length > 0 && <p className="text-sm text-mute">{t('field.photos_missing', { count: (s.photos_required ?? 0) - (s.photos?.length ?? 0) })}</p>}
              {can && <p className="text-xs text-mute" data-testid="field-photo-limits">{t('field.photo_limits', { mb: cfg.max_photo_mb })}</p>}
              {can ? (
                <div className="flex flex-wrap gap-2">
                  <label className="btn cursor-pointer" data-testid="field-take"><Camera size={14} aria-hidden />{t('field.take_photo')}
                    <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void add(s, 'photo', f, true); }} /></label>
                  <label className="btn cursor-pointer" data-testid="field-gallery"><ImageIcon size={14} aria-hidden />{t('field.from_gallery')}
                    <input type="file" accept="image/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void add(s, 'photo', f, false); }} /></label>
                  <button type="button" className="btn btn-accent" data-testid="field-submit" onClick={() => void add(s, 'submit')}><Send size={14} aria-hidden />{t('field.submit_fix')}</button>
                </div>
              ) : <p className="text-sm text-mute">{t('field.no_rights')}</p>}
            </article>
          );
        })}
        {snags.data && snags.data.data.filter((s) => s.state === 'open' || s.state === 'fix_submitted').length === 0 && <p className="text-sm text-mute">{t('field.snags_none')}</p>}
      </section>}
      {regKeys.length > 0 && <FieldRegistersPanel siteId={siteId ?? null} keys={regKeys} defs={regDefs.data?.data} entries={regEntries.data?.data} onQueue={addEntry} loadEntries={setRegOpen} />}

      {tab === 'forms' && <FieldFormsPanel siteId={siteId ?? null} online={online} onQueue={addForm} />}

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur" aria-label={t('field.title')} data-testid="field-tabs">
        <div className="mx-auto flex max-w-lg">
          {tabs.map((x) => (
            <button key={x.key} type="button" onClick={() => setTab(x.key)} aria-current={tab === x.key ? 'page' : undefined}
              className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-xs ${tab === x.key ? 'font-bold text-accent' : 'text-mute'}`} data-testid={`field-tab-${x.key}`}>
              <span className="relative">
                <x.icon size={18} aria-hidden />
                {x.badge > 0 && <span className="absolute -end-2 -top-1 rounded-full bg-accent px-1 text-[10px] leading-3 text-white" data-testid={`field-tab-badge-${x.key}`}>{x.badge}</span>}
              </span>
              {x.label}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}
