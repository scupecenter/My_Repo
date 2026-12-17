import { PlugZap } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useExternalIntegrations, useSaveExternalIntegration, useTeamsMessages, useTeamsNotify, useZoomCreateMeeting, useZoomMeetingAction, useZoomMeetings, useZoomOauthStart, useZoomProcessQueue, useZoomTest, type ExtIntegrationSetting } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

type FieldDef = { key: string; label: string; type: 'text' | 'select' | 'multi' | 'boolean'; options?: { value: string; label: string }[] };
const NOTIFY_EVENTS = ['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published'] as const;
const ENTITY_TYPES = ['task', 'record', 'site', 'contractor', 'invoice', 'document'] as const;

const KIND_FIELDS: Record<string, FieldDef[]> = {
  teams: [
    { key: 'channel', label: 'extint.channel', type: 'text' },
    { key: 'team_name', label: 'extint.team_name', type: 'text' },
    { key: 'notify_on', label: 'extint.notify_on', type: 'multi', options: NOTIFY_EVENTS.map((e) => ({ value: e, label: `extint.ev_${e}` })) },
    { key: 'message_format', label: 'extint.message_format', type: 'select', options: [{ value: 'card', label: 'extint.format_card' }, { value: 'text', label: 'extint.format_text' }] },
  ],
  zoom: [
    { key: 'auth_mode', label: 'extint.zoom_auth_mode', type: 'select', options: [{ value: 'server_to_server', label: 'extint.zoom_s2s' }, { value: 'oauth', label: 'extint.zoom_oauth' }] },
    { key: 'account_id', label: 'extint.zoom_account_id', type: 'text' },
    { key: 'client_id', label: 'extint.zoom_client_id', type: 'text' },
    { key: 'host_email', label: 'extint.zoom_host_email', type: 'text' },
    { key: 'timezone', label: 'extint.zoom_timezone', type: 'text' },
    { key: 'api_base_url', label: 'extint.zoom_api_base', type: 'text' },
    { key: 'oauth_base_url', label: 'extint.zoom_oauth_base', type: 'text' },
    { key: 'auto_create_on_meeting', label: 'extint.zoom_auto_create', type: 'boolean' },
    { key: 'decision_notify', label: 'extint.zoom_decision_notify', type: 'boolean' },
    { key: 'recording_enabled', label: 'extint.zoom_recording', type: 'boolean' },
    { key: 'transcript_enabled', label: 'extint.zoom_transcript', type: 'boolean' },
    { key: 'waiting_room', label: 'extint.zoom_waiting_room', type: 'boolean' },
    { key: 'join_before_host', label: 'extint.zoom_join_before_host', type: 'boolean' },
    { key: 'mute_upon_entry', label: 'extint.zoom_mute_upon_entry', type: 'boolean' },
    { key: 'registration_required', label: 'extint.zoom_registration', type: 'boolean' },
  ],
  // __MORE_KIND_FIELDS__
};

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
        {fields.filter((f) => f.type !== 'boolean').map((f) => (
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
        {fields.filter((f) => f.type === 'boolean').map((f) => (
          <label key={f.key} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={config[f.key] === true} onChange={(e) => setField(f.key, e.target.checked)} />
            <span>{t(f.label)}</span>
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
          <span className="mb-1 block font-medium">{t('extint.event_title')}</span>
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
      {notify.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(notify.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.notify')} testid="extint-teams-notify" onSubmit={async (reason) => {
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


function ZoomActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const list = useZoomMeetings();
  const test = useZoomTest();
  const oauth = useZoomOauthStart();
  const create = useZoomCreateMeeting();
  const action = useZoomMeetingAction();
  const queue = useZoomProcessQueue();
  const [topic, setTopic] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [duration, setDuration] = useState(60);
  const [inviteEmail, setInviteEmail] = useState('');
  const [reasonOpen, setReasonOpen] = useState<null | 'test' | 'oauth' | 'create' | 'queue'>(null);
  if (!list.data) return <QueryFallback queries={[list]} testid="zoom-meetings-loading" />;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-zoom">
      <h3 className="font-semibold">{t('extint.kind_zoom')}</h3>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className="btn" onClick={() => setReasonOpen('test')} disabled={test.isPending}>{t('extint.zoom_test')}</button>
        <button className="btn" onClick={() => setReasonOpen('oauth')} disabled={oauth.isPending}>{t('extint.zoom_connect_oauth')}</button>
        <button className="btn" onClick={() => setReasonOpen('queue')} disabled={queue.isPending}>{t('extint.zoom_process_queue')}</button>
      </div>
      {test.data && <p className="mt-2 text-sm">{t('extint.zoom_test_ok')}: {test.data.email ?? test.data.account_id ?? ''}</p>}
      <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setReasonOpen('create'); }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.zoom_topic')}</span>
          <input className="input w-full" value={topic} onChange={(e) => setTopic(e.target.value)} required />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.zoom_starts_at')}</span>
          <input className="input w-full" type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} required />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.zoom_duration')}</span>
          <input className="input w-full" type="number" min={1} max={1440} value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.zoom_invite_email')}</span>
          <input className="input w-full" type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
        </label>
        <div className="sm:col-span-2 flex justify-end">
          <button className="btn btn-primary" type="submit" disabled={!topic || !startsAt || create.isPending}>{t('extint.zoom_create_meeting')}</button>
        </div>
      </form>
      <FormDialog open={reasonOpen !== null} onClose={() => setReasonOpen(null)} title={t('extint.kind_zoom')} testid="extint-zoom-action" onSubmit={async (reason) => {
        if (reasonOpen === 'test') await test.mutateAsync({ reason });
        else if (reasonOpen === 'oauth') {
          const r = await oauth.mutateAsync({ redirect_uri: `${window.location.origin}/api/integrations/zoom/oauth/callback`, reason });
          window.open(r.authorize_url, '_blank', 'noopener');
        } else if (reasonOpen === 'queue') await queue.mutateAsync({ reason });
        else await create.mutateAsync({
          topic, starts_at: new Date(startsAt).toISOString(), duration_minutes: duration,
          invites: inviteEmail ? [{ email: inviteEmail, name: '', role: 'required' }] : [], reason,
        });
        toast(t('settings.audited'));
        setReasonOpen(null);
      }} />
      <h4 className="mt-4 font-semibold">{t('extint.zoom_meetings')}</h4>
      {list.data.items.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.zoom_empty_meetings')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {list.data.items.map((m) => (
            <li key={m.id} className="py-2 text-sm">
              <span className="font-medium">{m.topic}</span>
              <span className="text-mute"> · {m.status} · {fmtDateTime(m.created_at, ar ? 'ar' : 'en')}</span>
              {m.join_url && <> · <a className="underline" href={m.join_url} target="_blank" rel="noreferrer">{t('extint.zoom_join')}</a></>}
              <span className="ms-2 inline-flex gap-2">
                <button className="btn btn-sm" onClick={() => void action.mutateAsync({ id: m.id, action: 'sync-artifacts', reason: 'Sync Zoom recordings and transcript.' })}>{t('extint.zoom_sync_artifacts')}</button>
                <button className="btn btn-sm" onClick={() => void action.mutateAsync({ id: m.id, action: 'cancel', reason: 'Cancel the Zoom meeting.' })}>{t('extint.zoom_cancel')}</button>
              </span>
              {m.artifacts.filter((a) => a.has_transcript).map((a) => (
                <pre key={a.id} className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-surface p-2 text-xs">{a.transcript_text}</pre>
              ))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function KindActivity({ kind, ar }: { kind: string; ar: boolean }) {
  if (kind === 'teams') return <TeamsActivity ar={ar} />;
  if (kind === 'zoom') return <ZoomActivity ar={ar} />;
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
