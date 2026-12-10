import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, CloudOff, FileSignature, ListChecks, PackageOpen, MessageSquarePlus, Wrench, Image as ImageIcon, Inbox, ListTodo, Navigation, RefreshCw, RotateCcw, Send, Trash2, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useFieldPwaSettings, useFieldWorker, useOnline } from '@/api/fieldPwa';
import { useMe } from '@/api/hooks';
import { useMapSettings } from '@/api/mapSettings';
import { api } from '@/api/client';
import type { Snag } from '@/api/qc';
import { useUiFeatures } from '@/api/uiFeatures';
import type { RegisterDefinition, RegisterRecord, TaskSummary, WarehouseItem } from '@/api/types';
import { FieldFormsPanel, type FormDraft } from '@/components/FieldFormsPanel';
import { FieldRegistersPanel, type EntryDraft } from '@/components/FieldRegistersPanel';
import { FieldEquipment } from '@/components/FieldEquipment';
import { FieldReceipt } from '@/components/FieldReceipt';
import { CUSTODY_KIND, registerCustody, type CustodyPayload } from '@/lib/fieldCustody';
import { RECEIPT_KIND, registerReceipt, type ReceiptLine, type ReceiptPayload } from '@/lib/fieldReceipt';
import { COMMENT_KIND, registerComment, type CommentPayload } from '@/lib/fieldComment';
import { SNAG_STATUS_KIND, registerSnagStatus, type SnagStatusPayload } from '@/lib/fieldSnagStatus';
import { CHECKLIST_KIND, pendingTicks, registerChecklistTick, type ChecklistPayload } from '@/lib/fieldChecklist';
import { FieldChecklist } from '@/components/FieldChecklist';
import { useKept } from '@/lib/useKept';
import { PageHeader } from '@/components/PageHeader';
import { useToast } from '@/components/Toast';
import { enqueue, indexedDbStore, labelOf, memoryStore, newActionId, type FieldAction, type FieldStore } from '@/lib/fieldOutbox';
import { apiSender, requeue, syncOutbox } from '@/lib/fieldSync';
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
type FieldTab = 'tasks' | 'snags' | 'forms' | 'equipment' | 'receiving' | 'queue';

type Page<T> = { items: T[] };
const BUCKETS = ['late', 'do_now', 'waiting'] as const;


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
  const [snote, setSnote] = useState<Record<string, string>>({});
  const [clTask, setClTask] = useState<string | null>(null);
  const [cmt, setCmt] = useState<{ id: string; text: string } | null>(null);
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
  const coords = useKept<Record<string, LatLon | null>>(store, `sitecoords:${coordsKey}`, cfg.cache_hours, cfg.enabled && showDistance, async () => {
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
  // the extra kinds of action the System Admin switched on (Settings > Screens > Field mode); none by default
  const custodyOn = cfg.enabled && (cfg.queue_kinds ?? []).includes('equipment_custody');
  useEffect(() => { if (custodyOn) registerCustody(); }, [custodyOn]);
  const equipment = useKept<RegisterRecord[]>(store, 'equipment', cfg.cache_hours, custodyOn, async () => (await api.get<Page<RegisterRecord>>('/registers/tools_equipment/records', { query: { limit: 200 } })).items.filter((r) => r.state !== 'voided'));
  const snags = useKept<Snag[]>(store, `snags:${siteId ?? ''}`, cfg.cache_hours, cfg.enabled && !!siteId, async () => (await api.get<Page<Snag>>(`/sites/${siteId}/snags`, { query: { limit: 200 } })).items);

  /** MB-02: what the camera writes on the photo; empty values are left out. */
  const stampOf = (snag: Snag, pos: LatLon | null, site: LatLon | null, engineer: string): Record<string, string | number | null> => {
    const s: Record<string, string | number | null> = { site_id: snag.site_code, captured_at: new Date().toISOString(), engineer, task: snag.title ?? '' };
    if (site) { s.site_lat = site.lat; s.site_lon = site.lon; }
    if (pos) { s.device_lat = pos.lat; s.device_lon = pos.lon; }
    return Object.fromEntries(Object.entries(s).filter(([, v]) => v !== '' && v !== null));
  };
  const receiptOn = cfg.enabled && (cfg.queue_kinds ?? []).includes(RECEIPT_KIND);
  const commentOn = cfg.enabled && (cfg.queue_kinds ?? []).includes(COMMENT_KIND);
  useEffect(() => { if (commentOn) registerComment(); }, [commentOn]);
  const snagStatusOn = cfg.enabled && (cfg.queue_kinds ?? []).includes(SNAG_STATUS_KIND);
  useEffect(() => { if (snagStatusOn) registerSnagStatus(); }, [snagStatusOn]);
  const checklistOn = cfg.enabled && (cfg.queue_kinds ?? []).includes(CHECKLIST_KIND);
  useEffect(() => { if (checklistOn) registerChecklistTick(); }, [checklistOn]);
  useEffect(() => { if (receiptOn) registerReceipt(); }, [receiptOn]);
  const items = useKept<WarehouseItem[]>(store, 'wh-items', cfg.cache_hours, receiptOn, async () => (await api.get<Page<WarehouseItem>>('/warehouse/items', { query: { limit: 200 } })).items.filter((r) => r.is_active !== false));

  // N-078: the weather and access note of the chosen site (Settings > Screens > Map). The forecast is the server cache of the weather overlay
  // (setting weather.config); the browser never calls a weather host. Nothing shows while that overlay is off.
  const fc = useWeatherForecast(cfg.enabled && mapCfg.weather_mode === 'forecast');
  const wxDays = siteId && fc.data ? daysOf(fc.data, siteId) : [];
  async function add(snag: Snag, kind: 'photo' | 'submit', file?: File, inApp = false) {
    if (!store) return;
    const pos = file ? await geo() : null;
    const r = await enqueue(store, kind === 'photo'
      ? { kind: 'snag_photo', snagId: snag.id, snagLabel: `${snag.site_code} ${snag.title ?? ''}`.trim(), blob: file, fileName: file?.name, capturedAt: new Date().toISOString(), lat: pos?.lat ?? null, lon: pos?.lon ?? null, inAppCamera: inApp, ...(inApp ? { stamp: stampOf(snag, pos, coords.data?.data[snag.site_id] ?? null, me?.user.display_name ?? '') } : {}) }
      : { kind: 'snag_submit', snagId: snag.id, snagLabel: `${snag.site_code} ${snag.title ?? ''}`.trim() }, cfg);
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
  async function custody(rec: RegisterRecord, op: 'check_out' | 'check_in', code: string) {
    if (!store || !me) return;
    const d = rec.data as { equipment_no?: string; name?: string };
    const r = await enqueue(store, { kind: CUSTODY_KIND, groupId: rec.id, label: `${d.equipment_no ?? ''} ${d.name ?? ''}`.trim(), payload: { op, code: code.slice(0, 200), person: { id: me.user.id, display_name: me.user.display_name } } satisfies CustodyPayload }, cfg);
    if (!r.ok) { toast(t(r.reason === 'queue_full' ? 'field.queue_full' : 'field.too_large', { max: cfg.max_photo_mb })); return; }
    await reload();
    toast(t('field.queued'));
    if (online) void sync();
  }
  async function receipt(po: string, docNo: string, lines: ReceiptLine[]) {
    if (!store) return;
    const r = await enqueue(store, { kind: RECEIPT_KIND, groupId: po, label: po, payload: { po, ...(docNo ? { doc_no: docNo } : {}), lines } satisfies ReceiptPayload }, cfg);
    if (!r.ok) { toast(t(r.reason === 'queue_full' ? 'field.queue_full' : 'field.too_large', { max: cfg.max_photo_mb })); return; }
    await reload();
    toast(t('field.queued'));
    if (online) void sync();
  }
  async function comment(task: TaskSummary, text: string) {
    if (!store || !text.trim()) return;
    const r = await enqueue(store, { kind: COMMENT_KIND, groupId: task.id, label: `${task.site_code} ${task.name_en ?? ''}`.trim(), payload: { task_id: task.id, body: text.trim() } satisfies CommentPayload }, cfg);
    if (!r.ok) { toast(t(r.reason === 'queue_full' ? 'field.queue_full' : 'field.too_large', { max: cfg.max_photo_mb })); return; }
    setCmt(null);
    await reload();
    toast(t('field.queued'));
    if (online) void sync();
  }
  /** Kind 4 (WH-5): the fixer's submission with an optional note to the reviewer; the group is the snag, so it waits behind its queued photos. */
  async function snagStatus(snag: Snag, note: string) {
    if (!store) return;
    const r = await enqueue(store, { kind: SNAG_STATUS_KIND, groupId: snag.id, label: `${snag.site_code} ${snag.title ?? ''}`.trim(), payload: { snag_id: snag.id, ...(note.trim() ? { note: note.trim() } : {}) } satisfies SnagStatusPayload }, cfg);
    if (!r.ok) { toast(t(r.reason === 'queue_full' ? 'field.queue_full' : 'field.too_large', { max: cfg.max_photo_mb })); return; }
    await reload();
    toast(t('field.queued'));
    if (online) void sync();
  }
  /** Kind 5 (WH-5): a checklist tick of one task; the group is the task, so its ticks go in order and stop together. */
  async function tick(task: TaskSummary, item: { id: string; label: string }, done: boolean) {
    if (!store) return;
    const r = await enqueue(store, { kind: CHECKLIST_KIND, groupId: task.id, label: `${task.site_code} ${task.name_en ?? ''}`.trim() + `: ${item.label}`, payload: { task_id: task.id, item_id: item.id, done } satisfies ChecklistPayload }, cfg);
    if (!r.ok) { toast(t(r.reason === 'queue_full' ? 'field.queue_full' : 'field.too_large', { max: cfg.max_photo_mb })); return; }
    await reload();
    toast(t('field.queued'));
    if (online) void sync();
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
    { key: 'forms', label: t('field.tab_forms'), icon: FileSignature, badge: 0 },
    ...(custodyOn ? [{ key: 'equipment' as FieldTab, label: t('field.tab_equipment'), icon: Wrench, badge: 0 }] : []),
    ...(receiptOn ? [{ key: 'receiving' as FieldTab, label: t('field.tab_receiving'), icon: PackageOpen, badge: 0 }] : []),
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
                {commentOn && queue.filter((a) => a.kind === COMMENT_KIND && a.groupId === x.id && a.state !== 'done').length > 0 && <span className="chip bg-waitBg text-waitInk">{t('field.pending', { count: queue.filter((a) => a.kind === COMMENT_KIND && a.groupId === x.id && a.state !== 'done').length })}</span>}
                {checklistOn && <button type="button" className={`btn ${commentOn ? '' : 'ms-auto'}`} data-testid={`field-cl-open-${x.id}`} onClick={() => setClTask(clTask === x.id ? null : x.id)}><ListChecks size={14} aria-hidden />{t('field.cl_open')}</button>}
                {commentOn && <button type="button" className="btn ms-auto" data-testid={`field-cmt-open-${x.id}`} onClick={() => setCmt(cmt?.id === x.id ? null : { id: x.id, text: '' })}><MessageSquarePlus size={14} aria-hidden />{t('field.comment_add')}</button>}
                {checklistOn && clTask === x.id && <FieldChecklist store={store} cacheHours={cfg.cache_hours} taskId={x.id} desired={pendingTicks(queue, x.id)} pending={(iid) => queue.filter((a) => a.kind === CHECKLIST_KIND && a.groupId === x.id && (a.payload as ChecklistPayload | undefined)?.item_id === iid && a.state !== 'done').length} onTick={(it, done) => void tick(x, it, done)} />}
                {commentOn && cmt?.id === x.id && (
                  <form className="flex w-full gap-2" onSubmit={(e) => { e.preventDefault(); void comment(x, cmt.text); }}>
                    <input className="input flex-1" data-testid="field-cmt-text" aria-label={t('field.comment_add')} placeholder={t('field.comment_hint')} maxLength={4000} value={cmt.text} onChange={(e) => setCmt({ id: x.id, text: e.target.value })} />
                    <button type="submit" className="btn btn-accent" data-testid="field-cmt-queue" disabled={!cmt.text.trim()}>{t('field.comment_queue')}</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        ))}
      </section>}

      {tab === 'equipment' && custodyOn && <FieldEquipment records={equipment.data?.data ?? []} meId={me?.user.id} pending={(id) => queue.filter((a) => a.kind === CUSTODY_KIND && a.groupId === id && a.state !== 'done').length} onAct={(r, op, c) => void custody(r, op, c)} />}

      {tab === 'receiving' && receiptOn && <FieldReceipt items={items.data?.data ?? []} pending={(po) => queue.filter((a) => a.kind === RECEIPT_KIND && a.groupId === po && a.state !== 'done').length} onAct={(po, d, ls) => void receipt(po, d, ls)} />}

      {tab === 'snags' && <section className="card space-y-3 p-4" data-testid="field-snags">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-bold">{t('field.snags_title')}</h2>
          <select className="input" aria-label={t('field.pick_site')} data-testid="field-site" value={siteId ?? ''} onChange={(e) => setSiteId(e.target.value || null)}>
            <option value="">{t('field.pick_site')}</option>
            {sitesByDistance.map((s) => <option key={s.id} value={s.id}>{s.km === null ? s.code : `${s.code} · ${t('field.site_away', { distance: formatDistance(s.km, cfg.distance_unit ?? 'km') })}`}</option>)}
          </select>
          {showDistance && <button type="button" className="btn text-sm" data-testid="field-nearest" disabled={locating || !coords.data} title={t('field.nearest_note')} onClick={() => void findNearest()}><Navigation size={14} aria-hidden />{locating ? t('field.nearest_busy') : t('field.nearest')}</button>}
        </div>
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
                  {snagStatusOn && (
                    <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); void snagStatus(s, snote[s.id] ?? ''); setSnote((m) => ({ ...m, [s.id]: '' })); }}>
                      <input className="input flex-1" data-testid="field-snote" aria-label={t('field.snote_hint')} placeholder={t('field.snote_hint')} maxLength={2000} value={snote[s.id] ?? ''} onChange={(e) => setSnote((m) => ({ ...m, [s.id]: e.target.value }))} />
                      <button type="submit" className="btn" data-testid="field-snote-submit">{t('field.snote_submit')}</button>
                    </form>
                  )}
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
