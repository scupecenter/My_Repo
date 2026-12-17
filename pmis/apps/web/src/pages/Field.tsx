import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, Check, ClipboardList, CloudOff, ListChecks, FileSignature, Image as ImageIcon, Inbox, ListTodo, Navigation, RefreshCw, RotateCcw, Send, Trash2, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { conflictSettingsOf, useFieldPwaSettings, useFieldWorker, useOnline } from '@/api/fieldPwa';
import { useMe } from '@/api/hooks';
import { useMapSettings } from '@/api/mapSettings';
import { api } from '@/api/client';
import type { Snag } from '@/api/qc';
import { useUiFeatures } from '@/api/uiFeatures';
import type { RegisterDefinition, RegisterRecord, RegisterRecordInput, TaskSummary } from '@/api/types';
import { FieldFormsPanel, type FormDraft } from '@/components/FieldFormsPanel';
import { GisFieldCollect } from '@/components/GisFieldCollect';
import type { GisCollectionInput } from '@/lib/gis';
import { GIS_COLLECTION_KIND, registerGisFieldSender } from '@/lib/gisField';
import { FieldRegistersPanel, type EntryDraft } from '@/components/FieldRegistersPanel';
import { PageHeader } from '@/components/PageHeader';
import { useToast } from '@/components/Toast';
import { enqueue, indexedDbStore, labelOf, memoryStore, newActionId, snapshotFresh, type FieldAction, type FieldStore } from '@/lib/fieldOutbox';
import { registerFieldOfflineSenders } from '@/lib/fieldOffline';
import { conflictInboxItem, planOfflineConflictRecovery, resolveConflictInboxItem, type ConflictChoice } from '@/lib/offlineConflictRecovery';
import { apiSender, requeue, syncOutbox } from '@/lib/fieldSync';
import { useWeatherForecast } from '@/api/weather';
import { WeatherCredit } from '@/components/WeatherBadge';
import { accessOf, daysOf } from '@/lib/weather';
import { formatDistance, nearestFirst, type LatLon } from '@/lib/geoDistance';

import type { TaskChecklist } from '@/api/taskChecklist';
import { FieldChecklist, type FieldChecklistItem } from '@/components/FieldChecklist';
import { pendingTicks, tickAction } from '@/lib/fieldChecklist';
/**
 * Field mode (contract 0.15.340, migration 0411): a narrow screen for site teams with a weak connection. It shows the person's tasks and the snags of a site,
 * takes a photo of the fix and submits the fix; each action is queued on the device and sent when there is a connection (see lib/fieldSync.ts for the rules).
 * Approving or rejecting a snag is not here: it stays with L2 and is never done offline.
 * FT-01: the same queue also takes register records (create / edit) and task completion (see lib/fieldOffline.ts). A record edit is sent only when the
 * record on the server is still the version read on the device; a task already submitted is done with a note. Lists are read online and kept on the device
 * (the last read, for the cache hours of the setting); offline the last read shows with its age.
 */
type FieldTab = 'tasks' | 'snags' | 'forms' | 'records' | 'queue';

/** FT-01: the register field types the offline form can type (the same set TaskRegisterFields.tsx edits inline). Anything else is left out of the form. */
const EDITABLE_FIELD_TYPES = ['text', 'number', 'date', 'list', 'yes_no'];

type Page<T> = { items: T[] };
const BUCKETS = ['late', 'do_now', 'waiting'] as const;

export type MyTasks = { items: TaskSummary[]; capped: boolean };

/** Snapshots kept by earlier builds hold a bare TaskSummary[] under the same 'my-tasks' key; normalise both shapes so an old kept copy renders instead of crashing on .items. */
export function normaliseMyTasks(data: unknown): MyTasks {
  if (Array.isArray(data)) return { items: data as TaskSummary[], capped: false };
  if (data && typeof data === 'object' && Array.isArray((data as MyTasks).items)) {
    return { items: (data as MyTasks).items, capped: Boolean((data as MyTasks).capped) };
  }
  return { items: [], capped: false };
}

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

/** WH-5: the checklist of one task, read online and kept on the device like the other lists; its ticks are queued (setting checklist_outbox). */
function TaskChecklistBox({ task, store, cacheHours, queue, onTick }: { task: TaskSummary; store: FieldStore | null; cacheHours: number; queue: FieldAction[]; onTick: (task: TaskSummary, item: FieldChecklistItem, done: boolean) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const list = useKept<TaskChecklist>(store, `checklist:${task.id}`, cacheHours, open, () => api.get<TaskChecklist>(`/tasks/${task.id}/checklist`));
  return (
    <>
      <button type="button" className="btn" aria-expanded={open} data-testid="field-checklist-open" onClick={() => setOpen((v) => !v)}><ListChecks size={14} aria-hidden />{t('fieldChecklist.title')}</button>
      {open && list.isError && <p role="alert" className="w-full text-lateInk">{t('field.no_data')}</p>}
      {open && list.data && <FieldChecklist items={list.data.data.items} canEdit={list.data.data.can_edit} pending={pendingTicks(queue, task.id)} onTick={(i, d) => onTick(task, i, d)} />}
    </>
  );
}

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
  const [conflictId, setConflictId] = useState<string | null>(null);
  const [tab, setTab] = useState<FieldTab>('tasks');
  // auto-fill: the site last worked on (only its id, kept on this device)
  const siteKey = `sham-field-site-${me?.user.id ?? ''}`;
  const legacySiteKey = `gsdn-field-site-${me?.user.id ?? ''}`;
  const [siteChoice, setSiteChoice] = useState<string | null | undefined>(undefined);
  const stored = useMemo(() => { try { return me ? (localStorage.getItem(siteKey) ?? localStorage.getItem(legacySiteKey)) : null; } catch { return null; } }, [me, siteKey, legacySiteKey]);
  const siteId = siteChoice === undefined ? stored : siteChoice;
  const setSiteId = (v: string | null) => { setSiteChoice(v); try { if (v) localStorage.setItem(siteKey, v); else localStorage.removeItem(siteKey); localStorage.removeItem(legacySiteKey); } catch { /* storage may be blocked */ } };
  const syncing = useRef(false);
  // FT-01: the senders of the offline record / task-completion kinds (lib/fieldOffline.ts).
  useEffect(() => { registerFieldOfflineSenders(); }, []);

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

  const tasks = useKept<MyTasks | TaskSummary[]>(store, 'my-tasks', cfg.cache_hours, cfg.enabled, async () => {
    const pages = await Promise.all(BUCKETS.map((b) => api.get<Page<TaskSummary>>('/me/tasks', { query: { bucket: b, limit: 100 } })));
    const seen = new Map<string, TaskSummary>();
    pages.forEach((p) => p.items.forEach((x) => seen.set(x.id, x)));
    // a bucket that answers its full 100 may hold more on the server; the note under the list says so instead of dropping rows silently
    return { items: [...seen.values()], capped: pages.some((p) => p.items.length === 100) };
  });
  const myTasks = useMemo(() => normaliseMyTasks(tasks.data?.data), [tasks.data]);
  const sites = useMemo(() => {
    const m = new Map<string, string>();
    myTasks.items.forEach((x) => m.set(x.site_id, x.site_code));
    return [...m.entries()].map(([id, code]) => ({ id, code })).sort((a, b) => a.code.localeCompare(b.code));
  }, [myTasks]);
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
  const snags = useKept<Snag[]>(store, `snags:${siteId ?? ''}`, cfg.cache_hours, cfg.enabled && !!siteId, async () => (await api.get<Page<Snag>>(`/sites/${siteId}/snags`, { query: { limit: 200 } })).items);
  // FT-01: the register catalogue and the records of the chosen register, kept on the device like the tasks and snags above.
  const defs = useKept<RegisterDefinition[]>(store, 'register-defs', cfg.cache_hours, cfg.enabled, async () => (await api.get<{ items: RegisterDefinition[] }>('/registers')).items);
  const [regKey, setRegKey] = useState('');
  const def = (defs.data?.data ?? []).find((d) => d.register_key === regKey);
  const records = useKept<RegisterRecord[]>(store, `records:${regKey}:${siteId ?? ''}`, cfg.cache_hours, cfg.enabled && !!regKey, async () =>
    (await api.get<Page<RegisterRecord>>(`/registers/${regKey}/records`, { query: { limit: 100, ...(siteId ? { site_id: siteId } : {}) } })).items);
  const [formData, setFormData] = useState<Record<string, unknown>>({});
  const [editing, setEditing] = useState<RegisterRecord | null>(null);
  const [formType, setFormType] = useState('');
  const editableFields = (def?.fields ?? []).filter((f) => EDITABLE_FIELD_TYPES.includes(f.type) && !f.read_only && !f.locked);
  const skippedFields = (def?.fields ?? []).filter((f) => !EDITABLE_FIELD_TYPES.includes(f.type)).length;
  const regName = (d: RegisterDefinition) => (i18n.language.startsWith('ar') ? d.name_ar || d.name_en : d.name_en);
  const fieldLabel = (f: RegisterDefinition['fields'][number]) => (i18n.language.startsWith('ar') ? f.label_ar || f.label_en : f.label_en);

  /** MB-02: what the camera writes on the photo; empty values are left out. */
  const stampOf = (snag: Snag, pos: LatLon | null, site: LatLon | null, engineer: string): Record<string, string | number | null> => {
    const s: Record<string, string | number | null> = { site_id: snag.site_code, captured_at: new Date().toISOString(), engineer, task: snag.title ?? '' };
    if (site) { s.site_lat = site.lat; s.site_lon = site.lon; }
    if (pos) { s.device_lat = pos.lat; s.device_lon = pos.lon; }
    return Object.fromEntries(Object.entries(s).filter(([, v]) => v !== '' && v !== null));
  };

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
  /** Queue one offline action: refusal toast, queued toast, reload, and sync when online. */
  async function queueAction(action: Parameters<typeof enqueue>[1]): Promise<boolean> {
    if (!store) return false;
    const r = await enqueue(store, action, cfg);
  // WH-5: a tick on a checklist item of a task through the same queue, only while the setting is on
  const ticksOn = cfg.checklist_outbox === true;
  async function addTick(x: TaskSummary, item: FieldChecklistItem, done: boolean) {
    const r = await enqueue(store, tickAction(x.id, item.id, done, `${x.site_code} ${x.name_en} - ${item.label}`.trim()), cfg);
    if (!r.ok) { toast(t(r.reason === 'queue_full' ? 'field.queue_full' : 'field.too_large', { max: cfg.max_photo_mb })); return false; }
    await reload();
    toast(t('field.queued'));
    if (online) void sync();
    return true;
  }
  /** A filled form (0.15.1496): queued like a photo, with the site, the answers and the signature; each form is its own group so one refusal never blocks another. */
  async function addForm(d: FormDraft): Promise<boolean> {
    if (!store || !siteId) return false;
    const code = sites.find((s) => s.id === siteId)?.code ?? '';
    return queueAction({ kind: 'form_submit', snagId: `form:${newActionId()}`, snagLabel: `${d.formLabel} ${code}`.trim(), siteId, formCode: d.formCode, answers: d.answers, signature: d.signature, signerName: d.signerName, photos: d.photos, links: d.links, capturedAt: new Date().toISOString() });
  }
  /** A register entry (0.15.1502): a new record or a change of one, queued with the data and (for a change) the version it was read at. Each record is its own group. */
  async function addEntry(d: EntryDraft): Promise<boolean> {
    if (!store || !siteId) return false;
    const code = sites.find((s) => s.id === siteId)?.code ?? '';
    return queueAction({ kind: 'register_entry', snagId: `reg:${d.recordId ?? newActionId()}`, snagLabel: `${d.registerLabel} ${code}`.trim(), siteId, registerKey: d.registerKey, recordId: d.recordId, baseVersion: d.baseVersion, recordData: d.data, capturedAt: new Date().toISOString() });
  }
  // ISDP-08: one GIS field point, queued like a form; the action id is the client_id, so an offline replay never duplicates it.
  async function addGisCollection(input: GisCollectionInput): Promise<boolean> {
    if (!store) return false;
    registerGisFieldSender();
    const code = sites.find((s) => s.id === input.site_id)?.code ?? '';
    const r = await enqueue(store, { kind: GIS_COLLECTION_KIND, groupId: `gis:${input.site_id}`, label: `${t('gis.field_title')} ${code}`.trim(), payload: { ...input }, capturedAt: input.captured_at, lat: input.latitude, lon: input.longitude }, cfg);
    if (!r.ok) { toast(t(r.reason === 'queue_full' ? 'field.queue_full' : 'field.too_large', { max: cfg.max_photo_mb })); return false; }
    await reload();
    toast(t('field.queued'));
    if (online) void sync();
    return true;
  }
  async function discard(a: FieldAction) { await store?.remove(a.id); await reload(); }
  /** The person takes an action that needed attention back into the queue and sends it right away when there is a connection. */
  async function retryAction(a: FieldAction) { if (!store) return; await requeue(store, a); await reload(); if (online) void sync(); }
  /** 8431: per-field conflict inbox for a queued record edit whose server version moved on.
   *  The person chooses keep-mine / keep-theirs / merge per field on the CURRENT server
   *  version; nothing is overwritten silently and a missing choice holds the whole edit.
   *  The resolution audit and the owner-notify flag ride in the fresh edit payload; the
   *  server PATCH writes its own audit row. Settings come from ui.features field_pwa
   *  conflict_* (9949): off by default, and while off nothing here resolves. */
  async function resolveConflict(a: FieldAction, choices: Record<string, ConflictChoice>, server: { version: number; data: Record<string, unknown> }) {
    if (!store) return;
    const payload = (a.payload ?? {}) as { registerKey?: string; recordId?: string; patch?: { data?: Record<string, unknown> } };
    const local = payload.patch?.data ?? {};
    const settings = conflictSettingsOf(cfg);
    const plan = planOfflineConflictRecovery(settings, {}, local, server.data);
    const item = conflictInboxItem(settings, a.id, payload.recordId ?? '', server.version, plan);
    const r = resolveConflictInboxItem(settings, item, server.data, choices);
    if (r.decision !== 'resolved' || !r.merged) { toast(t('field.conflict_held'), 'err'); return; }
    const data: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r.merged)) if (JSON.stringify(v) !== JSON.stringify(server.data[k])) data[k] = v;
    const enq = await enqueue(store, { kind: 'record_edit', groupId: a.groupId, label: labelOf(a), payload: { registerKey: payload.registerKey, recordId: payload.recordId, version: server.version, patch: { data }, conflictAudit: r.audit, conflictNotifyOwner: r.notifyOwner } }, cfg);
    if (!enq.ok) { toast(t('field.conflict_held'), 'err'); return; }
    await store.remove(a.id);
    setConflictId(null);
    await reload();
    toast(t('field.conflict_resolved'));
    if (online) void sync();
  }
  /** FT-01: complete a task offline — queued and submitted on sync (lib/fieldOffline.ts reads the task first; an already submitted one is a skip). */
  async function completeTask(x: TaskSummary) {
    if (!store) return;
    const r = await enqueue(store, { kind: 'task_complete', groupId: `task:${x.id}`, label: `${x.site_code} ${x.name_en}`, payload: { taskId: x.id, version: x.version } }, cfg);
    if (!r.ok) { toast(t(r.reason === 'queue_full' ? 'field.queue_full' : 'field.too_large', { max: cfg.max_photo_mb })); return; }
    await reload();
    toast(t('field.queued'));
    if (online) void sync();
  }
  const pendingTaskOf = (id: string) => queue.filter((a) => a.groupId === `task:${id}` && a.state !== 'done');
  /** FT-01: save the offline record form — a new record, or the edit of the record opened below (the version read on the device goes with it). */
  async function saveRecord() {
    if (!store || !def) return;
    const data: Record<string, unknown> = {};
    for (const f of editableFields) {
      const v = formData[f.code];
      if (v === undefined || v === null || v === '') continue;
      data[f.code] = f.type === 'number' ? Number(v) : v;
    }
    const r = editing
      ? await enqueue(store, { kind: 'record_edit', groupId: `record:${def.register_key}:${editing.id}`, label: `${regName(def)}`, payload: { registerKey: def.register_key, recordId: editing.id, version: editing.version, patch: { data } } }, cfg)
      : await enqueue(store, {
        kind: 'record_create', label: `${regName(def)}`,
        payload: { registerKey: def.register_key, input: { ...(def.site_scoped && siteId ? { site_id: siteId } : {}), ...(formType ? { record_type: formType } : {}), data } as RegisterRecordInput },
      }, cfg);
    if (!r.ok) { toast(t(r.reason === 'queue_full' ? 'field.queue_full' : 'field.too_large', { max: cfg.max_photo_mb })); return; }
    setFormData({}); setEditing(null); setFormType('');
    await reload();
    toast(t('field.queued'));
    if (online) void sync();
  }
  const startEdit = (rec: RegisterRecord) => { setEditing(rec); setFormData({ ...rec.data }); setFormType(rec.record_type ?? ''); };

  if (!cfg.enabled) {
    return (
      <div className="space-y-3" data-testid="page-field">
      <p><Link className="underline" to="/ai/design48/mobile">Connect Mobile AI</Link></p>
        <PageHeader title={t('field.title')} settings="field_pwa" />
        <p className="card p-4 text-mute" data-testid="field-off">{t('field.off')}</p>
      </div>
    );
  }
  const pendingOf = (id: string) => queue.filter((a) => a.snagId === id && a.state !== 'done');
  const attention = queue.filter((a) => a.state === 'attention').length;
  const tabs: { key: FieldTab; label: string; icon: typeof ListTodo; badge: number }[] = [
    { key: 'tasks', label: t('field.tab_tasks'), icon: ListTodo, badge: myTasks.items.length },
    { key: 'snags', label: t('field.tab_snags'), icon: TriangleAlert, badge: snags.data?.data.filter((s) => s.state === 'open' || s.state === 'fix_submitted').length ?? 0 },
    { key: 'records', label: t('field.tab_records'), icon: ClipboardList, badge: records.data?.data.length ?? 0 },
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
            {a.state === 'attention' && a.kind === 'record_edit' && cfg.conflict_enabled && <button type="button" className="btn ms-auto" onClick={() => setConflictId(conflictId === a.id ? null : a.id)} data-testid="field-conflict-open">{t('field.conflict_open')}</button>}
            {a.state === 'attention' && <button type="button" className={`btn ${a.kind === 'record_edit' ? '' : 'ms-auto'}`} onClick={() => void retryAction(a)} data-testid="field-retry"><RotateCcw size={14} aria-hidden />{t('field.retry')}</button>}
            {a.state === 'attention' && <button type="button" className="btn" onClick={() => void discard(a)} data-testid="field-discard"><Trash2 size={14} aria-hidden />{t('field.discard')}</button>}
            {conflictId === a.id && a.kind === 'record_edit' && cfg.conflict_enabled && <ConflictInboxPanel action={a} attachmentFields={cfg.conflict_attachment_fields ?? []} onResolve={(choices, server) => void resolveConflict(a, choices, server)} />}
          </div>
        ))}
      </section>}

      {tab === 'tasks' && <section className="card space-y-2 p-4" data-testid="field-tasks">
        <h2 className="font-bold">{t('field.tasks_title')}</h2>
        {tasks.isError && <p role="alert" className="text-lateInk">{t('field.no_data')}</p>}
        {tasks.data && (myTasks.items.length === 0 ? <p className="text-sm text-mute">{t('field.tasks_none')}</p> : (
          <>
          <ul className="space-y-1">
            {myTasks.items.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid="field-task">
                <Link to={`/sites/${x.site_id}`} className="font-mono text-link">{x.site_code}</Link>
                <span>{x.name_en}</span><span className="chip bg-card text-ink">{x.state}</span>
                {x.planned_date && <span className="text-mute">{x.planned_date}</span>}
                {pendingTaskOf(x.id).length > 0 && <span className="chip bg-waitBg text-waitInk">{t('field.pending', { count: pendingTaskOf(x.id).length })}</span>}
                {(x.state === 'open' || x.state === 'entry') && pendingTaskOf(x.id).length === 0 && (
                  <button type="button" className="btn btn-accent" data-testid="field-complete-task" onClick={() => void completeTask(x)}><Check size={14} aria-hidden />{t('field.complete_task')}</button>
                )}
                {ticksOn && <TaskChecklistBox task={x} store={store} cacheHours={cfg.cache_hours} queue={queue} onTick={(task, item, done) => void addTick(task, item, done)} />}
              </li>
            ))}
          </ul>
          {myTasks.capped && <p className="text-xs text-mute" data-testid="field-tasks-capped">{t('field.tasks_capped')}</p>}
          </>
        ))}
      </section>}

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
                </div>
              ) : <p className="text-sm text-mute">{t('field.no_rights')}</p>}
            </article>
          );
        })}
        {snags.data && snags.data.data.filter((s) => s.state === 'open' || s.state === 'fix_submitted').length === 0 && <p className="text-sm text-mute">{t('field.snags_none')}</p>}
      </section>}
      {regKeys.length > 0 && <FieldRegistersPanel siteId={siteId ?? null} keys={regKeys} defs={regDefs.data?.data} entries={regEntries.data?.data} onQueue={addEntry} loadEntries={setRegOpen} />}

      {tab === 'forms' && <FieldFormsPanel siteId={siteId ?? null} online={online} onQueue={addForm} />}
      <GisFieldCollect siteId={siteId ?? null} onQueue={addGisCollection} />

      {tab === 'records' && <section className="card space-y-3 p-4" data-testid="field-records">
        <h2 className="font-bold">{t('field.records_title')}</h2>
        <select className="input" aria-label={t('field.pick_register')} data-testid="field-register" value={regKey}
          onChange={(e) => { setRegKey(e.target.value); setEditing(null); setFormData({}); setFormType(''); }}>
          <option value="">{t('field.pick_register')}</option>
          {(defs.data?.data ?? []).map((d) => <option key={d.register_key} value={d.register_key}>{regName(d)}</option>)}
        </select>
        {defs.isError && <p role="alert" className="text-lateInk">{t('field.no_data')}</p>}
        {def && def.site_scoped && !siteId && <p className="text-sm text-mute">{t('field.records_pick_site')}</p>}
        {def && records.isError && <p role="alert" className="text-lateInk">{t('field.no_data')}</p>}
        {def && records.data && (
          <ul className="space-y-1">
            {records.data.data.slice(0, 20).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid="field-record">
                <span className="font-mono">{r.id.slice(0, 8)}</span>
                {r.record_type && <span>{r.record_type}</span>}
                <span className="chip bg-card text-ink">{r.state}</span>
                {r.state === 'entry' && (!r.allowed_actions || r.allowed_actions.includes('edit')) && (
                  <button type="button" className="btn" data-testid="field-edit-record" onClick={() => startEdit(r)}>{t('field.edit_record')}</button>
                )}
              </li>
            ))}
            {records.data.data.length === 0 && <p className="text-sm text-mute">{t('field.records_none')}</p>}
          </ul>
        )}
        {def && (
          <div className="space-y-2 border-t border-line pt-2" data-testid="field-record-form">
            <h3 className="text-sm font-semibold">{editing ? t('field.edit_record_title') : t('field.new_record_title', { register: regName(def) })}</h3>
            {skippedFields > 0 && <p className="text-xs text-mute">{t('field.form_partial', { count: skippedFields })}</p>}
            {(def.record_types?.length ?? 0) > 0 && !editing && (
              <label className="block text-sm"><span>{t('field.record_type')}</span>
                <select className="input mt-1 w-full" data-testid="field-record-type" value={formType} onChange={(e) => setFormType(e.target.value)}>
                  <option value="">{t('field.record_type_none')}</option>
                  {def.record_types!.map((rt) => <option key={rt} value={rt}>{rt}</option>)}
                </select>
              </label>
            )}
            {editableFields.map((f) => (
              <label key={f.code} className="block text-sm"><span>{fieldLabel(f)}{f.required ? ' *' : ''}</span>
                {f.type === 'list' ? (
                  <select className="input mt-1 w-full" data-testid={`field-input-${f.code}`} value={String(formData[f.code] ?? '')}
                    onChange={(e) => setFormData((d) => ({ ...d, [f.code]: e.target.value }))}>
                    <option value="" />
                    {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{i18n.language.startsWith('ar') ? o.label_ar || o.label_en : o.label_en}</option>)}
                  </select>
                ) : f.type === 'yes_no' ? (
                  <input type="checkbox" className="ms-2" data-testid={`field-input-${f.code}`} checked={formData[f.code] === true}
                    onChange={(e) => setFormData((d) => ({ ...d, [f.code]: e.target.checked }))} />
                ) : (
                  <input type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} className="input mt-1 w-full"
                    data-testid={`field-input-${f.code}`} value={String(formData[f.code] ?? '')}
                    onChange={(e) => setFormData((d) => ({ ...d, [f.code]: e.target.value }))} />
                )}
              </label>
            ))}
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-accent" data-testid="field-save-record" onClick={() => void saveRecord()}><Send size={14} aria-hidden />{t('field.save_record')}</button>
              {editing && <button type="button" className="btn" data-testid="field-cancel-edit" onClick={() => { setEditing(null); setFormData({}); setFormType(''); }}>{t('field.cancel_edit')}</button>}
            </div>
          </div>
        )}
      </section>}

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

/** 8431: the conflict inbox panel — current server values beside the queued local
 *  values, one explicit keep-mine / keep-theirs / merge choice per conflict field. */
function ConflictInboxPanel({ action, attachmentFields, onResolve }: { action: FieldAction; attachmentFields: string[]; onResolve: (choices: Record<string, ConflictChoice>, server: { version: number; data: Record<string, unknown> }) => void }) {
  const { t } = useTranslation();
  const payload = (action.payload ?? {}) as { registerKey?: string; recordId?: string; patch?: { data?: Record<string, unknown> } };
  const local = payload.patch?.data ?? {};
  const serverQ = useQuery({
    queryKey: ['field-conflict', action.id],
    queryFn: () => api.get<{ version: number; data: Record<string, unknown> }>(`/registers/${payload.registerKey}/records/${payload.recordId}`),
    retry: false,
  });
  const [choices, setChoices] = useState<Record<string, ConflictChoice>>({});
  if (serverQ.isPending) return <p className="w-full text-sm text-mute" data-testid="field-conflict-loading">{t('field.conflict_loading')}</p>;
  if (serverQ.isError || !serverQ.data) return <p className="w-full text-sm text-lateInk" data-testid="field-conflict-error">{t('field.conflict_error')}</p>;
  const server = serverQ.data;
  const fields = Object.keys(local).filter((k) => JSON.stringify(local[k]) !== JSON.stringify(server.data[k]));
  const show = (v: unknown) => (v === undefined || v === null || v === '' ? '—' : Array.isArray(v) ? v.join(', ') : String(v));
  return (
    <div className="w-full space-y-2 rounded border border-line p-3" data-testid="field-conflict-inbox">
      <h3 className="font-semibold">{t('field.conflict_title')}</h3>
      <p className="text-sm text-mute">{t('field.conflict_note')}</p>
      {fields.length === 0 && <p className="text-sm">{t('field.conflict_none')}</p>}
      {fields.map((f) => (
        <div key={f} className="flex flex-wrap items-center gap-2 border-t border-line pt-2" data-testid={`field-conflict-${f}`}>
          <span className="font-mono">{f}</span>{attachmentFields.includes(f) && <span className="chip" data-testid={`field-conflict-${f}-attachment`}>{t('field.conflict_attachment')}</span>}
          <span>{t('field.conflict_mine')}: {show(local[f])}</span>
          <span>{t('field.conflict_theirs')}: {show(server.data[f])}</span>
          {(['mine', 'theirs', 'merge'] as ConflictChoice[]).map((c) => (
            <button key={c} type="button" className={`btn btn-sm ${choices[f] === c ? 'btn-accent' : ''}`} aria-pressed={choices[f] === c}
              onClick={() => setChoices((prev) => ({ ...prev, [f]: c }))} data-testid={`field-conflict-${f}-${c}`}>{t(`field.conflict_${c}`)}</button>
          ))}
        </div>
      ))}
      <button type="button" className="btn btn-accent" disabled={fields.some((f) => !choices[f])}
        onClick={() => onResolve(choices, server)} data-testid="field-conflict-apply">{t('field.conflict_apply')}</button>
    </div>
  );
}
