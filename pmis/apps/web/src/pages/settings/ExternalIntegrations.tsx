import { PlugZap } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useExternalIntegrations, useSaveExternalIntegration, useTeamsMessages, useTeamsNotify, useSlackMessages, useSlackNotify, useCalendarLinks, useSaveCalendarLink, usePushCalendarLink, usePullCalendar, useCalendarFreeBusy, useScheduleLinks, useSaveScheduleLink, useImportSchedule, useExportSchedule, type ExtIntegrationSetting } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

type FieldDef = { key: string; label: string; type: 'text' | 'select' | 'multi'; options?: { value: string; label: string }[] };
const NOTIFY_EVENTS = ['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published'] as const;
const ENTITY_TYPES = ['task', 'record', 'site', 'contractor', 'invoice', 'document'] as const;

const KIND_FIELDS: Record<string, FieldDef[]> = {
  teams: [
    { key: 'channel', label: 'extint.channel', type: 'text' },
    { key: 'team_name', label: 'extint.team_name', type: 'text' },
    { key: 'notify_on', label: 'extint.notify_on', type: 'multi', options: NOTIFY_EVENTS.map((e) => ({ value: e, label: `extint.ev_${e}` })) },
    { key: 'message_format', label: 'extint.message_format', type: 'select', options: [{ value: 'card', label: 'extint.format_card' }, { value: 'text', label: 'extint.format_text' }] },
  ],
  slack: [
    { key: 'channel', label: 'extint.channel', type: 'text' },
    { key: 'workspace_name', label: 'extint.workspace_name', type: 'text' },
    { key: 'notify_on', label: 'extint.notify_on', type: 'multi', options: NOTIFY_EVENTS.map((e) => ({ value: e, label: `extint.ev_${e}` })) },
    { key: 'message_format', label: 'extint.message_format', type: 'select', options: [{ value: 'card', label: 'extint.format_card' }, { value: 'text', label: 'extint.format_text' }] },
    { key: 'base_url', label: 'extint.base_url', type: 'text' },
  ],
  calendar: [
    { key: 'calendar_provider', label: 'extint.calendar_provider', type: 'select', options: [{ value: 'google', label: 'extint.provider_google' }, { value: 'outlook', label: 'extint.provider_outlook' }] },
    { key: 'calendar_id', label: 'extint.calendar_id', type: 'text' },
    { key: 'client_id', label: 'extint.client_id', type: 'text' },
    { key: 'tenant_id', label: 'extint.tenant_id', type: 'text' },
    { key: 'timezone', label: 'extint.timezone', type: 'text' },
    { key: 'direction', label: 'extint.direction', type: 'select', options: [{ value: 'two_way', label: 'extint.dir_two_way' }, { value: 'inbound', label: 'extint.dir_inbound' }, { value: 'outbound', label: 'extint.dir_outbound' }] },
    { key: 'sync_interval_minutes', label: 'extint.sync_interval_minutes', type: 'text' },
  ],
  schedule: [
    { key: 'schedule_provider', label: 'extint.schedule_provider', type: 'select', options: [{ value: 'ms_project', label: 'extint.provider_ms_project' }, { value: 'p6', label: 'extint.provider_p6' }] },
    { key: 'project_key', label: 'extint.project_key', type: 'text' },
    { key: 'base_url', label: 'extint.base_url', type: 'text' },
    { key: 'file_format', label: 'extint.file_format', type: 'select', options: [{ value: 'mpp', label: 'MPP' }, { value: 'xml', label: 'XML' }, { value: 'xer', label: 'XER' }] },
    { key: 'direction', label: 'extint.direction', type: 'select', options: [{ value: 'two_way', label: 'extint.dir_two_way' }, { value: 'inbound', label: 'extint.dir_inbound' }, { value: 'outbound', label: 'extint.dir_outbound' }] },
    { key: 'sync_interval_minutes', label: 'extint.sync_interval_minutes', type: 'text' },
  ],
  // __MORE_KIND_FIELDS__
};

function TextField({ label, value, onChange, required, type, wide }: { label: string; value: string; onChange: (v: string) => void; required?: boolean; type?: string; wide?: boolean }) {
  const { t } = useTranslation();
  return (
    <label className={wide ? 'block text-sm sm:col-span-2' : 'block text-sm'}>
      <span className="mb-1 block font-medium">{t(label)}</span>
      <input className="input w-full" type={type} value={value} onChange={(e) => onChange(e.target.value)} required={required} />
    </label>
  );
}

function SelectField({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  const { t } = useTranslation();
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">{t(label)}</span>
      <select className="input w-full" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
      </select>
    </label>
  );
}

const DIRECTION_OPTIONS = [
  { value: 'two_way', label: 'extint.dir_two_way' },
  { value: 'inbound', label: 'extint.dir_inbound' },
  { value: 'outbound', label: 'extint.dir_outbound' },
];

function LinksSection({ empty, children }: { empty: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <>
      <h4 className="mt-4 font-semibold">{t('extint.links')}</h4>
      {empty ? <p className="text-sm text-mute">{t('extint.empty_links')}</p> : <ul className="mt-2 divide-y divide-border">{children}</ul>}
    </>
  );
}

function IntegrationCard({ item }: { item: ExtIntegrationSetting }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveExternalIntegration();
  const [enabled, setEnabled] = useState(item.enabled);
  const [config, setConfig] = useState<Record<string, unknown>>(item.config);
  const [secret, setSecret] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const fields = KIND_FIELDS[item.kind] ?? [];
  const dirty = enabled !== item.enabled || JSON.stringify(config) !== JSON.stringify(item.config) || secret !== '' || clearSecret;
  const setField = (key: string, value: unknown) => setConfig((c) => ({ ...c, [key]: value }));
  return (
    <div className="rounded border border-border p-3" data-testid={`extint-card-${item.kind}`}>
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold">{t(`extint.kind_${item.kind}`)}</h3>
          <p className="text-sm text-mute">{t(`extint.desc_${item.kind}`)}</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span>{t('extint.enabled')}</span>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} aria-label={t('extint.enabled')} />
          <span className="text-mute">{enabled ? t('extint.on') : t('extint.off')}</span>
        </label>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {fields.map((f) => (
          <label key={f.key} className="block text-sm">
            <span className="mb-1 block font-medium">{t(f.label)}</span>
            {f.type === 'text' && (
              <input className="input w-full" value={typeof config[f.key] === 'string' ? (config[f.key] as string) : ''} onChange={(e) => setField(f.key, e.target.value)} />
            )}
            {f.type === 'select' && (
              <select className="input w-full" value={typeof config[f.key] === 'string' ? (config[f.key] as string) : ''} onChange={(e) => setField(f.key, e.target.value)}>
                <option value="" />
                {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
              </select>
            )}
            {f.type === 'multi' && (
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {(f.options ?? []).map((o) => {
                  const cur = Array.isArray(config[f.key]) ? (config[f.key] as string[]) : [];
                  return (
                    <label key={o.value} className="flex items-center gap-1">
                      <input type="checkbox" checked={cur.includes(o.value)} onChange={(e) => setField(f.key, e.target.checked ? [...cur, o.value] : cur.filter((v) => v !== o.value))} />
                      {t(o.label)}
                    </label>
                  );
                })}
              </div>
            )}
          </label>
        ))}
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.secret')}</span>
          <input className="input w-full" type="password" autoComplete="new-password" value={secret} placeholder={item.has_secret ? t('extint.secret_kept') : t('extint.secret_placeholder')} onChange={(e) => setSecret(e.target.value)} />
          {item.has_secret && (
            <label className="mt-1 flex items-center gap-1 text-xs text-mute">
              <input type="checkbox" checked={clearSecret} onChange={(e) => setClearSecret(e.target.checked)} />
              {t('extint.clear_secret')}
            </label>
          )}
        </label>
      </div>
      <div className="mt-3 flex justify-end">
        <button className="btn btn-primary" disabled={!dirty || save.isPending} onClick={() => setReasonOpen(true)}>{t('extint.save')}</button>
      </div>
      {save.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(save.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.save')} testid={`extint-save-${item.kind}`} onSubmit={async (reason) => {
        await save.mutateAsync({ kind: item.kind, enabled, config, secret: secret || undefined, clear_secret: clearSecret || undefined, reason });
        toast(t('settings.audited'));
        setSecret('');
        setClearSecret(false);
        setReasonOpen(false);
      }} />
    </div>
  );
}

function ChatActivity({ kind, ar, list, notify }: { kind: 'teams' | 'slack'; ar: boolean; list: ReturnType<typeof useTeamsMessages>; notify: ReturnType<typeof useTeamsNotify> }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [event, setEvent] = useState<string>('task_created');
  const [entity, setEntity] = useState<string>('task');
  const [localId, setLocalId] = useState('');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [reasonOpen, setReasonOpen] = useState(false);
  if (!list.data) return <QueryFallback queries={[list]} testid={`${kind}-messages-loading`} />;
  return (
    <div className="rounded border border-border p-3" data-testid={`extint-activity-${kind}`}>
      <h3 className="font-semibold">{t(`extint.kind_${kind}`)}</h3>
      <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setReasonOpen(true); }}>
        <SelectField label="extint.event" value={event} onChange={setEvent} options={NOTIFY_EVENTS.map((e) => ({ value: e, label: `extint.ev_${e}` }))} />
        <SelectField label="extint.entity" value={entity} onChange={setEntity} options={ENTITY_TYPES.map((e) => ({ value: e, label: `extint.ent_${e}` }))} />
        <TextField label="extint.local_id" value={localId} onChange={setLocalId} />
        <TextField label="extint.event_title" value={title} onChange={setTitle} required />
        <TextField label="extint.message_format" value={text} onChange={setText} wide />
        <div className="sm:col-span-2 flex justify-end">
          <button className="btn btn-primary" type="submit" disabled={!title || notify.isPending}>{t('extint.send')}</button>
        </div>
      </form>
      {notify.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(notify.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.notify')} testid={`extint-${kind}-notify`} onSubmit={async (reason) => {
        await notify.mutateAsync({ event_type: event, entity_type: entity, local_id: localId || undefined, title, text: text || undefined, reason });
        toast(t('settings.audited'));
        setReasonOpen(false);
      }} />
      <h4 className="mt-4 font-semibold">{t('extint.messages')}</h4>
      {list.data.items.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_messages')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {list.data.items.map((m) => (
            <li key={m.id} className="py-2 text-sm">
              <span className="font-medium">{m.title}</span>
              <span className="text-mute"> · {m.direction} · {m.event_type} · {m.status} · {fmtDateTime(m.created_at, ar ? 'ar' : 'en')}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TeamsActivity({ ar }: { ar: boolean }) {
  const list = useTeamsMessages();
  const notify = useTeamsNotify();
  return <ChatActivity kind="teams" ar={ar} list={list} notify={notify} />;
}

function SlackActivity({ ar }: { ar: boolean }) {
  const list = useSlackMessages();
  const notify = useSlackNotify();
  return <ChatActivity kind="slack" ar={ar} list={list} notify={notify} />;
}

function CalendarActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const links = useCalendarLinks();
  const saveLink = useSaveCalendarLink();
  const push = usePushCalendarLink();
  const pull = usePullCalendar();
  const [entity, setEntity] = useState('task');
  const [localId, setLocalId] = useState('');
  const [extId, setExtId] = useState('');
  const [title, setTitle] = useState('');
  const [direction, setDirection] = useState('two_way');
  const [reasonOpen, setReasonOpen] = useState(false);
  const [pushId, setPushId] = useState<string | null>(null);
  const [pullOpen, setPullOpen] = useState(false);
  const [timeMin, setTimeMin] = useState('');
  const [timeMax, setTimeMax] = useState('');
  const [fbMin, setFbMin] = useState('');
  const [fbMax, setFbMax] = useState('');
  const [fbGo, setFbGo] = useState(false);
  const fb = useCalendarFreeBusy(fbGo ? fbMin : '', fbGo ? fbMax : '');
  if (!links.data) return <QueryFallback queries={[links]} testid="calendar-links-loading" />;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-calendar">
      <h3 className="font-semibold">{t('extint.kind_calendar')}</h3>
      <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setReasonOpen(true); }}>
        <SelectField label="extint.entity" value={entity} onChange={setEntity} options={[{ value: 'task', label: 'extint.ent_task' }, { value: 'record', label: 'extint.ent_record' }, { value: 'site', label: 'extint.ent_site' }]} />
        <TextField label="extint.local_id" value={localId} onChange={setLocalId} required />
        <TextField label="extint.external_event_id" value={extId} onChange={setExtId} />
        <TextField label="extint.event_title" value={title} onChange={setTitle} />
        <SelectField label="extint.direction" value={direction} onChange={setDirection} options={DIRECTION_OPTIONS} />
        <div className="flex items-end justify-end">
          <button className="btn btn-primary" type="submit" disabled={!localId || saveLink.isPending}>{t('extint.new_link')}</button>
        </div>
      </form>
      {saveLink.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(saveLink.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.new_link')} testid="extint-calendar-link" onSubmit={async (reason) => {
        await saveLink.mutateAsync({ entity_type: entity, local_id: localId, external_event_id: extId || undefined, title: title || undefined, direction, reason });
        toast(t('settings.audited'));
        setReasonOpen(false);
      }} />
      <LinksSection empty={links.data.items.length === 0}>
        {links.data.items.map((l) => (
          <li key={l.id} className="flex items-center justify-between gap-2 py-2 text-sm">
            <span><span className="font-medium">{l.title || l.local_id}</span><span className="text-mute"> · {l.entity_type} · {l.direction} · {l.status}</span></span>
            <button className="btn btn-secondary" disabled={push.isPending} onClick={() => setPushId(l.id)}>{t('extint.push')}</button>
          </li>
        ))}
      </LinksSection>
      <FormDialog open={pushId !== null} onClose={() => setPushId(null)} title={t('extint.push')} testid="extint-calendar-push" onSubmit={async (reason) => {
        if (pushId) await push.mutateAsync({ id: pushId, reason });
        toast(t('settings.audited'));
        setPushId(null);
      }} />
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn btn-secondary" onClick={() => setPullOpen(true)}>{t('extint.pull')}</button>
      </div>
      <FormDialog open={pullOpen} onClose={() => setPullOpen(false)} title={t('extint.pull')} testid="extint-calendar-pull" onSubmit={async (reason) => {
        await pull.mutateAsync({ time_min: timeMin || undefined, time_max: timeMax || undefined, reason });
        toast(t('settings.audited'));
        setPullOpen(false);
      }}>
        <TextField label="extint.time_min" type="datetime-local" value={timeMin} onChange={setTimeMin} />
        <TextField label="extint.time_max" type="datetime-local" value={timeMax} onChange={setTimeMax} />
      </FormDialog>
      <h4 className="mt-4 font-semibold">{t('extint.freebusy')}</h4>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <TextField label="extint.time_min" type="datetime-local" value={fbMin} onChange={setFbMin} />
        <TextField label="extint.time_max" type="datetime-local" value={fbMax} onChange={setFbMax} />
        <div className="flex items-end">
          <button className="btn btn-secondary" disabled={!fbMin || !fbMax} onClick={() => setFbGo(true)}>{t('extint.check')}</button>
        </div>
      </div>
      {fb.data && (
        <ul className="mt-2 divide-y divide-border">
          {fb.data.busy.map((b, i) => (
            <li key={i} className="py-1 text-sm">{JSON.stringify(b)}</li>
          ))}
        </ul>
      )}
      <h4 className="mt-4 font-semibold">{t('extint.events')}</h4>
      {links.data.events.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_messages')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {links.data.events.map((e) => (
            <li key={e.id} className="py-2 text-sm">
              <span className="font-medium">{e.event_type}</span>
              <span className="text-mute"> · {e.direction} · {e.status} · {fmtDateTime(e.received_at, ar ? 'ar' : 'en')}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}


function ScheduleActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const links = useScheduleLinks();
  const saveLink = useSaveScheduleLink();
  const imp = useImportSchedule();
  const exp = useExportSchedule();
  const [entity, setEntity] = useState('task');
  const [localId, setLocalId] = useState('');
  const [extId, setExtId] = useState('');
  const [wbs, setWbs] = useState('');
  const [direction, setDirection] = useState('two_way');
  const [reasonOpen, setReasonOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [tasksJson, setTasksJson] = useState('');
  const [fileRef, setFileRef] = useState('');
  const [importProvider, setImportProvider] = useState('ms_project');
  const [importProject, setImportProject] = useState('');
  const [importMode, setImportMode] = useState<'preview' | 'apply'>('preview');
  const [importResult, setImportResult] = useState<Awaited<ReturnType<typeof imp.mutateAsync>> | null>(null);
  const [exportPayload, setExportPayload] = useState<string | null>(null);
  if (!links.data) return <QueryFallback queries={[links]} testid="schedule-links-loading" />;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-schedule">
      <h3 className="font-semibold">{t('extint.kind_schedule')}</h3>
      <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setReasonOpen(true); }}>
        <SelectField label="extint.entity" value={entity} onChange={setEntity} options={[{ value: 'task', label: 'extint.ent_task' }, { value: 'site', label: 'extint.ent_site' }]} />
        <TextField label="extint.local_id" value={localId} onChange={setLocalId} required />
        <TextField label="extint.external_id" value={extId} onChange={setExtId} required />
        <TextField label="extint.wbs" value={wbs} onChange={setWbs} />
        <SelectField label="extint.direction" value={direction} onChange={setDirection} options={DIRECTION_OPTIONS} />
        <div className="flex items-end justify-end">
          <button className="btn btn-primary" type="submit" disabled={!localId || !extId || saveLink.isPending}>{t('extint.new_link')}</button>
        </div>
      </form>
      {saveLink.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(saveLink.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.new_link')} testid="extint-schedule-link" onSubmit={async (reason) => {
        await saveLink.mutateAsync({ entity_type: entity, local_id: localId, external_id: extId, wbs: wbs || undefined, direction, reason });
        toast(t('settings.audited'));
        setReasonOpen(false);
      }} />
      <LinksSection empty={links.data.items.length === 0}>
        {links.data.items.map((l) => (
          <li key={l.id} className="py-2 text-sm">
            <span className="font-medium">{l.external_id}</span>
            <span className="text-mute"> · {l.entity_type} · {l.wbs ?? ''} · {l.direction} · {l.status}</span>
          </li>
        ))}
      </LinksSection>
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn btn-secondary" onClick={() => { setImportMode('preview'); setImportOpen(true); }}>{t('ui.preview')}</button>
        <button className="btn btn-secondary" onClick={() => { setImportMode('apply'); setImportOpen(true); }}>{t('extint.import')}</button>
        <button className="btn btn-secondary" onClick={() => setExportOpen(true)}>{t('extint.export')}</button>
      </div>
      {imp.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(imp.error, t)}</p>}
      {exp.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(exp.error, t)}</p>}
      {importResult && (
        <div className="mt-2 text-sm" role="status" data-testid="extint-schedule-import-result">
          <p>{importResult.provider} · {importResult.project_key} · {importResult.mode} · {importResult.status ?? ''}</p>
          <p>{t('ui.preview')}: {importResult.previewed ?? 0} · {importResult.existing ?? 0} · {t('registers.duplicate')}: {importResult.duplicates ?? 0} · {t('tmap.review_status_conflict')}: {importResult.conflicts ?? 0}</p>
          {(importResult.items ?? []).length > 0 && (<ul className="mt-1 list-disc ps-5">{(importResult.items ?? []).map((x) => <li key={x.row}>{x.row}: {x.external_id} · {x.status}</li>)}</ul>)}
        </div>
      )}
      <FormDialog open={importOpen} onClose={() => setImportOpen(false)} title={importMode === 'preview' ? t('ui.preview') : t('extint.import')} testid="extint-schedule-import" onSubmit={async (reason) => {
        let tasks: unknown[];
        try { tasks = JSON.parse(tasksJson || '[]') as unknown[]; } catch { throw new Error('Invalid JSON'); }
        setImportResult(await imp.mutateAsync({ template: 'schedule-import', version: 1, provider: importProvider, project_key: importProject, mode: importMode, confirm: importMode === 'apply', tasks, file_ref: fileRef || undefined, reason }));
        toast(t('settings.audited'));
        setImportOpen(false);
      }}>
        <SelectField label="extint.schedule_provider" value={importProvider} onChange={setImportProvider} options={[{ value: 'ms_project', label: 'extint.provider_ms_project' }, { value: 'p6', label: 'extint.provider_p6' }]} />
        <TextField label="extint.project_key" value={importProject} onChange={setImportProject} required />
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.tasks_json')}</span>
          <textarea className="input w-full" rows={6} value={tasksJson} onChange={(e) => setTasksJson(e.target.value)} />
        </label>
        <TextField label="extint.file_ref" value={fileRef} onChange={setFileRef} />
      </FormDialog>
      <FormDialog open={exportOpen} onClose={() => setExportOpen(false)} title={t('extint.export')} testid="extint-schedule-export" onSubmit={async (reason) => {
        const res = await exp.mutateAsync({ reason });
        if (res.payload) setExportPayload(JSON.stringify(res.payload, null, 2));
        toast(t('settings.audited'));
        setExportOpen(false);
      }} />
      {exportPayload && (
        <pre className="mt-2 max-h-64 overflow-auto rounded bg-surface-muted p-2 text-xs">{exportPayload}</pre>
      )}
      <h4 className="mt-4 font-semibold">{t('extint.runs')}</h4>
      {links.data.runs.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_runs')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {links.data.runs.map((r) => (
            <li key={r.id} className="py-2 text-sm">
              <span className="font-medium">{r.direction}</span>
              <span className="text-mute"> · {r.status} · {fmtDateTime(r.received_at, ar ? 'ar' : 'en')}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function KindActivity({ kind, ar }: { kind: string; ar: boolean }) {
  if (kind === 'teams') return <TeamsActivity ar={ar} />;
  if (kind === 'slack') return <SlackActivity ar={ar} />;
  if (kind === 'calendar') return <CalendarActivity ar={ar} />;
  if (kind === 'schedule') return <ScheduleActivity ar={ar} />;
  // __MORE_ACTIVITIES__
  return null;
}

/** External integrations (migrations 4296, 9619-9622): all kinds, off by default, admin-activated. */
export function ExternalIntegrations() {
  const { t, i18n } = useTranslation();
  const list = useExternalIntegrations();
  if (!list.data) return <QueryFallback queries={[list]} testid="extint-loading" />;
  const ar = i18n.language === 'ar';
  return (
    <section className="card space-y-5 p-4" data-testid="page-external-integrations">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><PlugZap size={16} aria-hidden />{t('extint.title')}</h2>
        <p className="text-sm text-mute">{t('extint.note')}</p>
      </div>
      {list.data.items.map((item) => <IntegrationCard key={item.kind} item={item} />)}
      {list.data.items.map((item) => <KindActivity key={`act-${item.kind}`} kind={item.kind} ar={ar} />)}
    </section>
  );
}
