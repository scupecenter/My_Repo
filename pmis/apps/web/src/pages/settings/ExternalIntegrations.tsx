import { PlugZap } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useExternalIntegrations, useSaveExternalIntegration, useTeamsMessages, useTeamsNotify, useSlackMessages, useSlackNotify, useCalendarLinks, useSaveCalendarLink, usePushCalendarLink, usePullCalendar, useCalendarFreeBusy, useScheduleLinks, useSaveScheduleLink, useImportSchedule, useExportSchedule, useJiraLinks, useSaveJiraLink, usePushJiraLink, useJiraSyncNow, useJiraSyncRuns, type ExtIntegrationSetting } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

type FieldDef = { key: string; label: string; type: 'text' | 'select' | 'multi' | 'number' | 'map'; options?: { value: string; label: string }[] };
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
    { key: 'sync_interval_minutes', label: 'extint.sync_interval_minutes', type: 'number' },
  ],
  schedule: [
    { key: 'schedule_provider', label: 'extint.schedule_provider', type: 'select', options: [{ value: 'ms_project', label: 'extint.provider_ms_project' }, { value: 'p6', label: 'extint.provider_p6' }] },
    { key: 'project_key', label: 'extint.project_key', type: 'text' },
    { key: 'base_url', label: 'extint.base_url', type: 'text' },
    { key: 'file_format', label: 'extint.file_format', type: 'select', options: [{ value: 'mpp', label: 'MPP' }, { value: 'xml', label: 'XML' }, { value: 'xer', label: 'XER' }] },
    { key: 'direction', label: 'extint.direction', type: 'select', options: [{ value: 'two_way', label: 'extint.dir_two_way' }, { value: 'inbound', label: 'extint.dir_inbound' }, { value: 'outbound', label: 'extint.dir_outbound' }] },
    { key: 'sync_interval_minutes', label: 'extint.sync_interval_minutes', type: 'number' },
  ],
  jira: [
    { key: 'base_url', label: 'extint.base_url', type: 'text' },
    { key: 'project_key', label: 'extint.project_key', type: 'text' },
    { key: 'push_path', label: 'extint.push_path', type: 'text' },
    { key: 'direction', label: 'extint.direction', type: 'select', options: [{ value: 'two_way', label: 'extint.dir_two_way' }, { value: 'inbound', label: 'extint.dir_inbound' }, { value: 'outbound', label: 'extint.dir_outbound' }] },
    { key: 'conflict_policy', label: 'extint.conflict_policy', type: 'select', options: [{ value: 'manual', label: 'extint.pol_manual' }, { value: 'external_wins', label: 'extint.pol_external_wins' }, { value: 'local_wins', label: 'extint.pol_local_wins' }] },
    { key: 'sync_interval_minutes', label: 'extint.sync_interval_minutes', type: 'number' },
    { key: 'issue_type_map', label: 'extint.issue_type_map', type: 'map', options: ENTITY_TYPES.map((e) => ({ value: e, label: `extint.ent_${e}` })) },
    { key: 'status_map', label: 'extint.status_map', type: 'map' },
  ],
  // __MORE_KIND_FIELDS__
};

/** A record editor (migration 9625): local value to provider value, one row per mapping. */
function MapEditor({ value, keys, onChange }: { value: Record<string, string>; keys?: string[]; onChange: (v: Record<string, string>) => void }) {
  const { t } = useTranslation();
  const [newKey, setNewKey] = useState(keys?.[0] ?? '');
  const [newValue, setNewValue] = useState('');
  const entries = Object.entries(value);
  const unused = (keys ?? []).filter((k) => !(k in value));
  return (
    <div className="space-y-1">
      {entries.map(([k, v]) => (
        <div key={k} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-medium">{keys ? t(`extint.ent_${k}`) : k}</span>
          <input className="input min-w-0 flex-1" value={v} onChange={(e) => onChange({ ...value, [k]: e.target.value })} aria-label={t('extint.map_value')} />
          <button type="button" className="btn btn-secondary" onClick={() => { const next = { ...value }; delete next[k]; onChange(next); }}>{t('extint.map_remove')}</button>
        </div>
      ))}
      <div className="flex items-center gap-2">
        {keys ? (
          <select className="input min-w-0 flex-1" value={newKey} onChange={(e) => setNewKey(e.target.value)} aria-label={t('extint.map_key')}>
            {unused.map((k) => <option key={k} value={k}>{t(`extint.ent_${k}`)}</option>)}
          </select>
        ) : (
          <input className="input min-w-0 flex-1" value={newKey} onChange={(e) => setNewKey(e.target.value)} placeholder={t('extint.map_key')} aria-label={t('extint.map_key')} />
        )}
        <input className="input min-w-0 flex-1" value={newValue} onChange={(e) => setNewValue(e.target.value)} placeholder={t('extint.map_value')} aria-label={t('extint.map_value')} />
        <button type="button" className="btn btn-secondary" disabled={!newKey.trim() || !newValue.trim()} onClick={() => { onChange({ ...value, [newKey.trim()]: newValue.trim() }); setNewValue(''); }}>{t('extint.map_add')}</button>
      </div>
    </div>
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
            {f.type === 'number' && (
              <input className="input w-full" type="number" min={5} max={1440} value={typeof config[f.key] === 'number' ? String(config[f.key]) : ''} onChange={(e) => setField(f.key, e.target.value === '' ? undefined : Number(e.target.value))} />
            )}
            {f.type === 'map' && (
              <MapEditor value={typeof config[f.key] === 'object' && config[f.key] !== null ? (config[f.key] as Record<string, string>) : {}} keys={f.options ? f.options.map((o) => o.value) : undefined} onChange={(v) => setField(f.key, v)} />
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
      {save.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(save.error)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.save')} reasonRequired onSubmit={async (reason) => {
        await save.mutateAsync({ kind: item.kind, enabled, config, secret: secret || undefined, clear_secret: clearSecret || undefined, reason });
        toast(t('settings.audited'));
        setSecret('');
        setClearSecret(false);
        setReasonOpen(false);
      }} />
    </div>
  );
}

function TeamsActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const list = useTeamsMessages();
  const notify = useTeamsNotify();
  const [event, setEvent] = useState<string>('task_created');
  const [entity, setEntity] = useState<string>('task');
  const [localId, setLocalId] = useState('');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [reasonOpen, setReasonOpen] = useState(false);
  if (!list.data) return <QueryFallback queries={[list]} testid="teams-messages-loading" />;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-teams">
      <h3 className="font-semibold">{t('extint.kind_teams')}</h3>
      <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setReasonOpen(true); }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.event')}</span>
          <select className="input w-full" value={event} onChange={(e) => setEvent(e.target.value)}>
            {NOTIFY_EVENTS.map((e) => <option key={e} value={e}>{t(`extint.ev_${e}`)}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.entity')}</span>
          <select className="input w-full" value={entity} onChange={(e) => setEntity(e.target.value)}>
            {ENTITY_TYPES.map((e) => <option key={e} value={e}>{t(`extint.ent_${e}`)}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.local_id')}</span>
          <input className="input w-full" value={localId} onChange={(e) => setLocalId(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.title')}</span>
          <input className="input w-full" value={title} onChange={(e) => setTitle(e.target.value)} required />
        </label>
        <label className="block text-sm sm:col-span-2">
          <span className="mb-1 block font-medium">{t('extint.message_format')}</span>
          <input className="input w-full" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <div className="sm:col-span-2 flex justify-end">
          <button className="btn btn-primary" type="submit" disabled={!title || notify.isPending}>{t('extint.send')}</button>
        </div>
      </form>
      {notify.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(notify.error)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.notify')} reasonRequired onSubmit={async (reason) => {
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
              <span className="text-mute"> · {m.direction} · {m.event_type} · {m.status} · {fmtDateTime(m.created_at, ar)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}


function SlackActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const list = useSlackMessages();
  const notify = useSlackNotify();
  const [event, setEvent] = useState<string>('task_created');
  const [entity, setEntity] = useState<string>('task');
  const [localId, setLocalId] = useState('');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [reasonOpen, setReasonOpen] = useState(false);
  if (!list.data) return <QueryFallback queries={[list]} testid="slack-messages-loading" />;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-slack">
      <h3 className="font-semibold">{t('extint.kind_slack')}</h3>
      <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setReasonOpen(true); }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.event')}</span>
          <select className="input w-full" value={event} onChange={(e) => setEvent(e.target.value)}>
            {NOTIFY_EVENTS.map((e) => <option key={e} value={e}>{t(`extint.ev_${e}`)}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.entity')}</span>
          <select className="input w-full" value={entity} onChange={(e) => setEntity(e.target.value)}>
            {ENTITY_TYPES.map((e) => <option key={e} value={e}>{t(`extint.ent_${e}`)}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.local_id')}</span>
          <input className="input w-full" value={localId} onChange={(e) => setLocalId(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.title')}</span>
          <input className="input w-full" value={title} onChange={(e) => setTitle(e.target.value)} required />
        </label>
        <label className="block text-sm sm:col-span-2">
          <span className="mb-1 block font-medium">{t('extint.message_format')}</span>
          <input className="input w-full" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <div className="sm:col-span-2 flex justify-end">
          <button className="btn btn-primary" type="submit" disabled={!title || notify.isPending}>{t('extint.send')}</button>
        </div>
      </form>
      {notify.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(notify.error)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.notify')} reasonRequired onSubmit={async (reason) => {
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
              <span className="text-mute"> · {m.direction} · {m.event_type} · {m.status} · {fmtDateTime(m.created_at, ar)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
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
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.entity')}</span>
          <select className="input w-full" value={entity} onChange={(e) => setEntity(e.target.value)}>
            <option value="task">{t('extint.ent_task')}</option>
            <option value="record">{t('extint.ent_record')}</option>
            <option value="site">{t('extint.ent_site')}</option>
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.local_id')}</span>
          <input className="input w-full" value={localId} onChange={(e) => setLocalId(e.target.value)} required />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.external_event_id')}</span>
          <input className="input w-full" value={extId} onChange={(e) => setExtId(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.title')}</span>
          <input className="input w-full" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.direction')}</span>
          <select className="input w-full" value={direction} onChange={(e) => setDirection(e.target.value)}>
            <option value="two_way">{t('extint.dir_two_way')}</option>
            <option value="inbound">{t('extint.dir_inbound')}</option>
            <option value="outbound">{t('extint.dir_outbound')}</option>
          </select>
        </label>
        <div className="flex items-end justify-end">
          <button className="btn btn-primary" type="submit" disabled={!localId || saveLink.isPending}>{t('extint.new_link')}</button>
        </div>
      </form>
      {saveLink.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(saveLink.error)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.new_link')} reasonRequired onSubmit={async (reason) => {
        await saveLink.mutateAsync({ entity_type: entity, local_id: localId, external_event_id: extId || undefined, title: title || undefined, direction, reason });
        toast(t('settings.audited'));
        setReasonOpen(false);
      }} />
      <h4 className="mt-4 font-semibold">{t('extint.links')}</h4>
      {links.data.items.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_links')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {links.data.items.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2 py-2 text-sm">
              <span><span className="font-medium">{l.title || l.local_id}</span><span className="text-mute"> · {l.entity_type} · {l.direction} · {l.status}</span></span>
              <button className="btn btn-secondary" disabled={push.isPending} onClick={() => setPushId(l.id)}>{t('extint.push')}</button>
            </li>
          ))}
        </ul>
      )}
      <FormDialog open={pushId !== null} onClose={() => setPushId(null)} title={t('extint.push')} reasonRequired onSubmit={async (reason) => {
        if (pushId) await push.mutateAsync({ id: pushId, reason });
        toast(t('settings.audited'));
        setPushId(null);
      }} />
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn btn-secondary" onClick={() => setPullOpen(true)}>{t('extint.pull')}</button>
      </div>
      <FormDialog open={pullOpen} onClose={() => setPullOpen(false)} title={t('extint.pull')} reasonRequired onSubmit={async (reason) => {
        await pull.mutateAsync({ time_min: timeMin || undefined, time_max: timeMax || undefined, reason });
        toast(t('settings.audited'));
        setPullOpen(false);
      }} />
      <h4 className="mt-4 font-semibold">{t('extint.freebusy')}</h4>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.time_min')}</span>
          <input className="input w-full" type="datetime-local" value={fbMin} onChange={(e) => setFbMin(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.time_max')}</span>
          <input className="input w-full" type="datetime-local" value={fbMax} onChange={(e) => setFbMax(e.target.value)} />
        </label>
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
              <span className="text-mute"> · {e.direction} · {e.status} · {fmtDateTime(e.received_at, ar)}</span>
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
  const [exportPayload, setExportPayload] = useState<string | null>(null);
  if (!links.data) return <QueryFallback queries={[links]} testid="schedule-links-loading" />;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-schedule">
      <h3 className="font-semibold">{t('extint.kind_schedule')}</h3>
      <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setReasonOpen(true); }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.entity')}</span>
          <select className="input w-full" value={entity} onChange={(e) => setEntity(e.target.value)}>
            <option value="task">{t('extint.ent_task')}</option>
            <option value="site">{t('extint.ent_site')}</option>
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.local_id')}</span>
          <input className="input w-full" value={localId} onChange={(e) => setLocalId(e.target.value)} required />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.external_id')}</span>
          <input className="input w-full" value={extId} onChange={(e) => setExtId(e.target.value)} required />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.wbs')}</span>
          <input className="input w-full" value={wbs} onChange={(e) => setWbs(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.direction')}</span>
          <select className="input w-full" value={direction} onChange={(e) => setDirection(e.target.value)}>
            <option value="two_way">{t('extint.dir_two_way')}</option>
            <option value="inbound">{t('extint.dir_inbound')}</option>
            <option value="outbound">{t('extint.dir_outbound')}</option>
          </select>
        </label>
        <div className="flex items-end justify-end">
          <button className="btn btn-primary" type="submit" disabled={!localId || !extId || saveLink.isPending}>{t('extint.new_link')}</button>
        </div>
      </form>
      {saveLink.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(saveLink.error)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.new_link')} reasonRequired onSubmit={async (reason) => {
        await saveLink.mutateAsync({ entity_type: entity, local_id: localId, external_id: extId, wbs: wbs || undefined, direction, reason });
        toast(t('settings.audited'));
        setReasonOpen(false);
      }} />
      <h4 className="mt-4 font-semibold">{t('extint.links')}</h4>
      {links.data.items.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_links')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {links.data.items.map((l) => (
            <li key={l.id} className="py-2 text-sm">
              <span className="font-medium">{l.external_id}</span>
              <span className="text-mute"> · {l.entity_type} · {l.wbs ?? ''} · {l.direction} · {l.status}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn btn-secondary" onClick={() => setImportOpen(true)}>{t('extint.import')}</button>
        <button className="btn btn-secondary" onClick={() => setExportOpen(true)}>{t('extint.export')}</button>
      </div>
      {imp.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(imp.error)}</p>}
      {exp.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(exp.error)}</p>}
      <FormDialog open={importOpen} onClose={() => setImportOpen(false)} title={t('extint.import')} reasonRequired onSubmit={async (reason) => {
        let tasks: unknown[] = [];
        try { tasks = JSON.parse(tasksJson || '[]') as unknown[]; } catch { throw new Error('Invalid JSON'); }
        await imp.mutateAsync({ tasks, file_ref: fileRef || undefined, reason });
        toast(t('settings.audited'));
        setImportOpen(false);
      }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.tasks_json')}</span>
          <textarea className="input w-full" rows={6} value={tasksJson} onChange={(e) => setTasksJson(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.file_ref')}</span>
          <input className="input w-full" value={fileRef} onChange={(e) => setFileRef(e.target.value)} />
        </label>
      </FormDialog>
      <FormDialog open={exportOpen} onClose={() => setExportOpen(false)} title={t('extint.export')} reasonRequired onSubmit={async (reason) => {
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
              <span className="text-mute"> · {r.status} · {fmtDateTime(r.received_at, ar)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function JiraActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const links = useJiraLinks();
  const runs = useJiraSyncRuns();
  const saveLink = useSaveJiraLink();
  const push = usePushJiraLink();
  const syncNow = useJiraSyncNow();
  const [entity, setEntity] = useState('task');
  const [localId, setLocalId] = useState('');
  const [extId, setExtId] = useState('');
  const [extKey, setExtKey] = useState('');
  const [direction, setDirection] = useState('two_way');
  const [reasonOpen, setReasonOpen] = useState(false);
  const [pushId, setPushId] = useState<string | null>(null);
  const [syncOpen, setSyncOpen] = useState(false);
  if (!links.data || !runs.data) return <QueryFallback queries={[links, runs]} testid="jira-links-loading" />;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-jira">
      <h3 className="font-semibold">{t('extint.kind_jira')}</h3>
      <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setReasonOpen(true); }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.entity')}</span>
          <select className="input w-full" value={entity} onChange={(e) => setEntity(e.target.value)}>
            {ENTITY_TYPES.map((e) => <option key={e} value={e}>{t(`extint.ent_${e}`)}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.local_id')}</span>
          <input className="input w-full" value={localId} onChange={(e) => setLocalId(e.target.value)} required />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.external_id')}</span>
          <input className="input w-full" value={extId} onChange={(e) => setExtId(e.target.value)} required />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.external_key')}</span>
          <input className="input w-full" value={extKey} onChange={(e) => setExtKey(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.direction')}</span>
          <select className="input w-full" value={direction} onChange={(e) => setDirection(e.target.value)}>
            <option value="two_way">{t('extint.dir_two_way')}</option>
            <option value="inbound">{t('extint.dir_inbound')}</option>
            <option value="outbound">{t('extint.dir_outbound')}</option>
          </select>
        </label>
        <div className="flex items-end justify-end">
          <button className="btn btn-primary" type="submit" disabled={!localId || !extId || saveLink.isPending}>{t('extint.new_link')}</button>
        </div>
      </form>
      {saveLink.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(saveLink.error)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.new_link')} reasonRequired onSubmit={async (reason) => {
        await saveLink.mutateAsync({ entity_type: entity, local_id: localId, external_id: extId, external_key: extKey || undefined, direction, reason });
        toast(t('settings.audited'));
        setReasonOpen(false);
      }} />
      <h4 className="mt-4 font-semibold">{t('extint.links')}</h4>
      {links.data.items.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_links')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {links.data.items.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2 py-2 text-sm">
              <span><span className="font-medium">{l.external_key || l.external_id}</span><span className="text-mute"> · {l.entity_type} · {l.direction} · {l.status}</span></span>
              <button className="btn btn-secondary" disabled={push.isPending} onClick={() => setPushId(l.id)}>{t('extint.push')}</button>
            </li>
          ))}
        </ul>
      )}
      <FormDialog open={pushId !== null} onClose={() => setPushId(null)} title={t('extint.push')} reasonRequired onSubmit={async (reason) => {
        if (pushId) await push.mutateAsync({ id: pushId, reason });
        toast(t('settings.audited'));
        setPushId(null);
      }} />
      {push.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(push.error)}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn btn-secondary" onClick={() => setSyncOpen(true)} disabled={syncNow.isPending}>{t('extint.sync_now')}</button>
      </div>
      {syncNow.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(syncNow.error)}</p>}
      <FormDialog open={syncOpen} onClose={() => setSyncOpen(false)} title={t('extint.sync_now')} reasonRequired onSubmit={async (reason) => {
        await syncNow.mutateAsync({ reason });
        toast(t('settings.audited'));
        setSyncOpen(false);
      }} />
      <h4 className="mt-4 font-semibold">{t('extint.sync_runs')}</h4>
      {runs.data.runs.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_runs')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {runs.data.runs.map((r) => (
            <li key={r.id} className="py-2 text-sm">
              <span className="font-medium">{r.trigger} · {r.direction}</span>
              <span className="text-mute"> · {r.status} · {fmtDateTime(r.started_at, ar)}</span>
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
  if (kind === 'jira') return <JiraActivity ar={ar} />;
  // __MORE_ACTIVITIES__
  return null;
}

/** External integrations (migrations 4296, 9619-9622, 9625): all kinds, off by default, admin-activated. */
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
