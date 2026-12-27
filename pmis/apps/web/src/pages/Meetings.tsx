import { CalendarDays, ExternalLink, MapPin, Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import {
  useAddMeetingDecision, useCancelMeeting, useCreateMeeting, useLinkDecisionTask, useMeeting, useMeetings, useMeetingsFeatures,
  usePresenceOf, useRespondMeeting, useSetMeetingMinutes, type MeetingUpsert,
} from '@/api/mt';
import { usePresenceFeatures } from '@/api/msg';
import { useAiTranscribe } from '@/api/ai';
import { useTeamsMeetingAction, useTeamsMeetingLink } from '@/api/settings';
import type { MeetingSummary, UserPickerItem } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { PeoplePicker } from '@/components/PeoplePicker';
import { SitePicker } from '@/components/RegisterFields';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { safeHref } from '@/lib/markdown';
import { fmtDateTime } from '@/lib/time';
import { Select } from '@/components/ui/Select';

/**
 * Connect > Meetings (M3 of the 2026-12-02 communication program; migration 2120, contract 0.15.2120). The module is off by default
 * (Settings > Connect > Meetings); while off, the tab stays hidden. A meeting has an optional site, a join link (Zoom, Google Meet,
 * Teams or other), participants with an RSVP, minutes and decisions that can be linked to an existing task.
 */

const RSVP_STYLE: Record<string, string> = { yes: 'bg-okSoft text-okInk', no: 'bg-lateSoft text-lateInk', maybe: 'bg-warnSoft text-warnInk', pending: 'bg-soft text-mute', none: 'bg-soft text-mute' };
const PRESENCE_DOT: Record<string, string> = { available: 'bg-ok', busy: 'bg-warn', away: 'bg-mute', dnd: 'bg-late' };

function RsvpBadge({ rsvp, testid }: { rsvp: string; testid?: string }) {
  const { t } = useTranslation();
  return <span data-testid={testid} className={`rounded-full px-2 py-0.5 text-xs font-semibold ${RSVP_STYLE[rsvp] ?? RSVP_STYLE.pending}`}>{t(`meet.rsvp_${rsvp}`)}</span>;
}

function PresenceDot({ status, title }: { status?: string; title?: string }) {
  const { t } = useTranslation();
  return <span className={`inline-block h-2 w-2 rounded-full ${PRESENCE_DOT[status ?? 'available'] ?? PRESENCE_DOT.available}`} title={title ?? t(`presence.${status ?? 'available'}`)} data-testid="presence-dot" />;
}

function MeetingRow({ m, onOpen }: { m: MeetingSummary; onOpen: () => void }) {
  const { t, i18n } = useTranslation();
  return (
    <button type="button" onClick={onOpen} data-testid={`meet-row-${m.id}`}
      className="card flex w-full items-center gap-3 p-3 text-start hover:border-accent">
      <CalendarDays size={16} className="shrink-0 text-mute" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{m.title}{m.status === 'cancelled' && <span className="ms-2 text-xs font-normal text-lateInk">{t('meet.cancelled')}</span>}</span>
        <span className="block text-xs text-mute">
          {fmtDateTime(m.starts_at, i18n.language)} - {fmtDateTime(m.ends_at, i18n.language)}
          {m.site_code && ` · ${m.site_code}`}{m.has_join && ` · ${t('meet.has_join')}`}{m.has_minutes && ` · ${t('meet.has_minutes')}`}
        </span>
      </span>
      <span className="text-xs text-mute" data-testid={`meet-counts-${m.id}`}>{t('meet.counts', m.counts)}</span>
      <RsvpBadge rsvp={m.mine_rsvp} testid={`meet-mine-${m.id}`} />
    </button>
  );
}

function MeetingDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useMeeting(id);
  const features = useMeetingsFeatures();
  const respond = useRespondMeeting(id);
  const cancel = useCancelMeeting(id);
  const setMinutes = useSetMeetingMinutes(id);
  const addDecision = useAddMeetingDecision(id);
  const linkTask = useLinkDecisionTask();
  const [minutes, setMinutesDraft] = useState<string | null>(null);
  const [decision, setDecision] = useState('');
  const aiTranscribe = useAiTranscribe();
  const [speechConsent, setSpeechConsent] = useState(false);
  const [taskId, setTaskId] = useState<Record<string, string>>({});
  const m = q.data;
  const ids = (m?.participants ?? []).map((p) => p.user.id);
  // 8072: the dots serve the connect presence doors; hidden while the master is off.
  const presOn = usePresenceFeatures().data?.enabled === true;
  const teamsLink = useTeamsMeetingLink(id, m?.provider === 'teams');
  const teamsAction = useTeamsMeetingAction(id);
  const presence = usePresenceOf(presOn ? ids : []);
  if (!m) return <QueryFallback queries={[q]} testid="meet-detail-loading" />;
  const mine = m.mine_role;
  const isOrganizer = mine === 'organizer';
  const canMinutes = isOrganizer || (features.data?.minutes_edit === 'participants' && mine !== 'none');
  const cancelled = m.status === 'cancelled';
  return (
    <section className="card space-y-4 p-4" data-testid="meet-detail">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-bold">{m.title}{cancelled && <span className="ms-2 text-sm font-normal text-lateInk">{t('meet.cancelled')}</span>}</h3>
          <p className="text-sm text-mute">{fmtDateTime(m.starts_at, i18n.language)} - {fmtDateTime(m.ends_at, i18n.language)}</p>
          {m.location && <p className="flex items-center gap-1 text-sm text-mute"><MapPin size={12} aria-hidden />{m.location}</p>}
          {m.site_code && <p className="text-sm text-mute">{t('meet.site')}: {m.site_code}</p>}
        </div>
        <button type="button" className="btn-ghost text-sm" onClick={onClose} data-testid="meet-back">{t('common.back')}</button>
      </div>
      {m.body && <p className="whitespace-pre-wrap text-sm">{m.body}</p>}
      {m.provider === 'teams' && (
        <div className="rounded border border-border p-3" data-testid="meet-teams">
          <h4 className="mb-1 text-sm font-semibold">{t('extint.teams_meeting')}</h4>
          <p className="text-sm text-mute" data-testid="meet-teams-status">
            {t('extint.teams_status')}: {teamsLink.data?.exists ? teamsLink.data.status : '—'}
            {teamsLink.data?.error ? ` · ${teamsLink.data.error}` : ''}
          </p>
          {teamsLink.data?.recording_url && (
            <a href={teamsLink.data.recording_url} target="_blank" rel="noreferrer" className="btn-ghost text-sm" data-testid="meet-teams-recording">{t('extint.teams_recording')}</a>
          )}
          {teamsLink.data?.transcript_text && (
            <details className="mt-1 text-sm"><summary>{t('extint.teams_transcript')}</summary>
              <pre className="whitespace-pre-wrap" data-testid="meet-teams-transcript">{teamsLink.data.transcript_text}</pre></details>
          )}
          {(teamsLink.data?.attendance?.length ?? 0) > 0 && (
            <p className="text-sm text-mute" data-testid="meet-teams-attendance">
              {t('extint.teams_attendance')}: {teamsLink.data!.attendance!.map((a) => a.email ?? '').filter(Boolean).join(', ')}
            </p>
          )}
          {isOrganizer && !cancelled && (
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="btn text-sm" data-testid="meet-teams-create" disabled={teamsAction.isPending}
                onClick={() => teamsAction.mutate({ action: 'create', reason: 'Create the Teams meeting from Connect.' }, { onError: (e) => toast(errText(e, t)) })}>{t('extint.teams_create')}</button>
              <button type="button" className="btn-ghost text-sm" data-testid="meet-teams-update" disabled={teamsAction.isPending}
                onClick={() => teamsAction.mutate({ action: 'update', reason: 'Update the Teams meeting from Connect.' }, { onError: (e) => toast(errText(e, t)) })}>{t('extint.teams_update')}</button>
              <button type="button" className="btn-ghost text-sm" data-testid="meet-teams-sync" disabled={teamsAction.isPending}
                onClick={() => teamsAction.mutate({ action: 'sync', reason: 'Sync Teams recording and transcript.' }, { onError: (e) => toast(errText(e, t)) })}>{t('extint.teams_sync')}</button>
              <button type="button" className="btn-ghost text-sm text-lateInk" data-testid="meet-teams-cancel" disabled={teamsAction.isPending}
                onClick={() => teamsAction.mutate({ action: 'cancel', reason: 'Cancel the Teams meeting from Connect.' }, { onError: (e) => toast(errText(e, t)) })}>{t('extint.teams_cancel')}</button>
            </div>
          )}
        </div>
      )}
      {!cancelled && mine !== 'none' && (
        <div className="flex flex-wrap items-center gap-2" data-testid="meet-ai-transcribe">
          <label className="flex items-center gap-1 text-sm">
            <input type="checkbox" data-testid="meet-speech-consent" checked={speechConsent} onChange={(e) => setSpeechConsent(e.target.checked)} />
            {t('aiset.speech_consent')}
          </label>
          <label className="btn cursor-pointer text-sm">
            {t('aiset.speech_save_meeting')}
            <input type="file" accept="audio/*" className="hidden" data-testid="meet-speech-file" disabled={!speechConsent || aiTranscribe.isPending}
              onChange={(e) => {
                const file = e.target.files?.[0]; if (!file) return;
                void file.arrayBuffer().then((buf) => {
                  const bytes = new Uint8Array(buf); let bin = '';
                  for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
                  aiTranscribe.mutate(
                    { audio_base64: btoa(bin), file_name: file.name, content_type: file.type || 'audio/webm', meeting_id: id, consent_all_participants: speechConsent },
                    { onSuccess: () => toast(t('aiset.speech_saved')), onError: (err) => toast(errText(err, t)) });
                });
              }} />
          </label>
        </div>
      )}
      {m.join_url && safeHref(m.join_url) && (
        <a href={m.join_url} target="_blank" rel="noreferrer" className="btn inline-flex items-center gap-1 text-sm" data-testid="meet-join">
          <ExternalLink size={14} aria-hidden />{t('meet.join')}
        </a>
      )}
      {!cancelled && mine !== 'none' && (
        <div className="flex flex-wrap items-center gap-2" data-testid="meet-rsvp">
          <span className="text-sm font-semibold">{t('meet.my_answer')}</span>
          {(['yes', 'no', 'maybe'] as const).filter((r) => r !== 'maybe' || features.data?.allow_maybe !== false).map((r) => (
            <button key={r} type="button" className={m.mine_rsvp === r ? 'btn text-sm' : 'btn-ghost text-sm'} disabled={respond.isPending}
              data-testid={`meet-rsvp-${r}`} onClick={() => respond.mutate({ rsvp: r })}>{t(`meet.rsvp_${r}`)}</button>
          ))}
        </div>
      )}
      <div>
        <h4 className="mb-1 text-sm font-semibold">{t('meet.participants')}</h4>
        <ul className="space-y-1" data-testid="meet-participants">
          {m.participants.map((p) => (
            <li key={p.user.id} className="flex items-center gap-2 text-sm" data-testid={`meet-part-${p.user.id}`}>
              {presOn && <PresenceDot status={presence.data?.[p.user.id]?.status} title={presence.data?.[p.user.id]?.message ?? undefined} />}
              <span className="min-w-0 flex-1 truncate">{p.user.display_name}{p.user.employee_id && <span className="text-mute"> ({p.user.employee_id})</span>}</span>
              <span className="text-xs text-mute">{t(`meet.role_${p.role}`)}</span>
              <RsvpBadge rsvp={p.rsvp} />
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h4 className="mb-1 text-sm font-semibold">{t('meet.minutes')}</h4>
        {m.minutes_at && <p className="text-xs text-mute">{t('meet.minutes_by', { name: m.minutes_by?.display_name ?? '', at: fmtDateTime(m.minutes_at, i18n.language) })}</p>}
        {canMinutes && !cancelled ? (
          <div className="space-y-2">
            <textarea className="input min-h-28 w-full text-sm" data-testid="meet-minutes-edit" maxLength={20000} value={minutes ?? m.minutes ?? ''} onChange={(e) => setMinutesDraft(e.target.value)} />
            <button type="button" className="btn text-sm" data-testid="meet-minutes-save" disabled={setMinutes.isPending || (minutes ?? m.minutes ?? '') === (m.minutes ?? '')}
              onClick={() => setMinutes.mutate({ version: m.version, minutes: minutes ?? '' }, { onSuccess: () => { setMinutesDraft(null); toast(t('meet.saved')); }, onError: (e) => toast(errText(e, t)) })}>{t('common.save')}</button>
          </div>
        ) : (
          <p className="whitespace-pre-wrap text-sm" data-testid="meet-minutes-view">{m.minutes ?? t('meet.no_minutes')}</p>
        )}
      </div>
      <div>
        <h4 className="mb-1 text-sm font-semibold">{t('meet.decisions')}</h4>
        <ul className="space-y-2" data-testid="meet-decisions">
          {m.decisions.map((d) => (
            <li key={d.id} className="text-sm" data-testid={`meet-decision-${d.id}`}>
              <span>{d.position}. {d.body}</span>
              {d.task_id ? (
                <span className="ms-2 text-xs text-okInk" data-testid={`meet-decision-task-${d.id}`}>{t('meet.task_linked')}</span>
              ) : (
                !cancelled && (
                  <span className="ms-2 inline-flex items-center gap-1">
                    <input className="input w-40 px-1 py-0.5 text-xs" placeholder={t('meet.task_id_ph')} data-testid={`meet-decision-task-input-${d.id}`}
                      value={taskId[d.id] ?? ''} onChange={(e) => setTaskId({ ...taskId, [d.id]: e.target.value })} />
                    <button type="button" className="btn-ghost text-xs" data-testid={`meet-decision-link-${d.id}`} disabled={linkTask.isPending || !(taskId[d.id] ?? '').trim()}
                      onClick={() => linkTask.mutate({ decisionId: d.id, task_id: (taskId[d.id] ?? '').trim() }, { onError: (e) => toast(errText(e, t)) })}>{t('meet.link_task')}</button>
                  </span>
                )
              )}
            </li>
          ))}
        </ul>
        {!cancelled && mine !== 'none' && (
          <div className="mt-2 flex items-center gap-2">
            <input className="input flex-1 text-sm" maxLength={500} placeholder={t('meet.decision_ph')} data-testid="meet-decision-new" value={decision} onChange={(e) => setDecision(e.target.value)} />
            <button type="button" className="btn text-sm" data-testid="meet-decision-add" disabled={addDecision.isPending || !decision.trim()}
              onClick={() => addDecision.mutate({ body: decision.trim() }, { onSuccess: () => setDecision(''), onError: (e) => toast(errText(e, t)) })}>{t('meet.add_decision')}</button>
          </div>
        )}
      </div>
      {isOrganizer && !cancelled && (
        <button type="button" className="btn-ghost text-sm text-lateInk" data-testid="meet-cancel" disabled={cancel.isPending}
          onClick={() => cancel.mutate({}, { onError: (e) => toast(errText(e, t)) })}>{t('meet.cancel')}</button>
      )}
    </section>
  );
}

function NewMeetingDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  const create = useCreateMeeting();
  const features = useMeetingsFeatures();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [site, setSite] = useState<{ id: string; code: string } | null>(null);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [provider, setProvider] = useState<'none' | 'zoom' | 'google_meet' | 'teams' | 'other'>('none');
  const [joinUrl, setJoinUrl] = useState('');
  const [location, setLocation] = useState('');
  const [picked, setPicked] = useState<UserPickerItem[]>([]);
  const allowJoin = features.data?.allow_join_links !== false;
  const valid = title.trim() && start && end && new Date(end) > new Date(start) && picked.length >= 1
    && (provider === 'none' || provider === 'teams' || joinUrl.trim().startsWith('https://'))
    && (provider !== 'teams' || !joinUrl.trim() || joinUrl.trim().startsWith('https://'));
  const submit = () => {
    const b: MeetingUpsert & { participants: { user_id: string }[] } = {
      title: title.trim(), body, site_id: site?.id ?? null,
      starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString(),
      provider, join_url: provider === 'none' || !joinUrl.trim() ? null : joinUrl.trim(), location: location.trim() || null,
      participants: picked.map((p) => ({ user_id: p.id })),
    };
    create.mutate(b, { onSuccess: (m) => { onClose(); onCreated(m.id); } });
  };
  return (
    <FormDialog open onClose={onClose} testid="meet-new" withReason={false} title={t('meet.new')} submitLabel={t('meet.create')}
      busy={create.isPending} disabled={!valid} error={create.isError ? errText(create.error, t) : null} onSubmit={submit}>
      <label className="block text-sm font-semibold">{t('meet.title')}<input className="input mt-1 font-normal" data-testid="meet-new-title" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="block text-sm font-semibold">{t('meet.body')}<textarea className="input mt-1 min-h-20 font-normal" data-testid="meet-new-body" maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-sm font-semibold">{t('meet.starts')}<input type="datetime-local" className="input mt-1 font-normal" data-testid="meet-new-starts" value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label className="block text-sm font-semibold">{t('meet.ends')}<input type="datetime-local" className="input mt-1 font-normal" data-testid="meet-new-ends" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
      </div>
      <div>
        <span className="text-sm font-semibold">{t('meet.site')}</span>
        <div data-testid="meet-new-site"><SitePicker value={site} onChange={(s) => setSite(s)} /></div>
      </div>
      {allowJoin && (
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-sm font-semibold">{t('meet.provider')}
            <Select className="input mt-1 font-normal" data-testid="meet-new-provider" value={provider} onChange={(e) => setProvider(e.target.value as typeof provider)}>
              {(['none', 'zoom', 'google_meet', 'teams', 'other'] as const).map((p) => <option key={p} value={p}>{t(`meet.provider_${p}`)}</option>)}
            </Select></label>
          {provider !== 'none' && (
            <label className="block text-sm font-semibold">{t('meet.join_url')}
              <input className="input mt-1 font-normal" data-testid="meet-new-join" maxLength={500} placeholder="https://" value={joinUrl} onChange={(e) => setJoinUrl(e.target.value)} /></label>
          )}
        </div>
      )}
      <label className="block text-sm font-semibold">{t('meet.location')}<input className="input mt-1 font-normal" data-testid="meet-new-location" maxLength={200} value={location} onChange={(e) => setLocation(e.target.value)} /></label>
      <div><span className="text-sm font-semibold">{t('meet.participants')}</span><PeoplePicker id="meet-new-picker" value={picked} onChange={setPicked} />
        <span className="text-xs text-mute" data-testid="meet-new-hint">{t('meet.new_hint')}</span></div>
    </FormDialog>
  );
}

export function Meetings() {
  const { t } = useTranslation();
  const features = useMeetingsFeatures();
  const [past, setPast] = useState(false);
  const list = useMeetings(past, features.data?.enabled === true);
  const { meetingId } = useParams(); // the detail deep-links as /connect/meetings/:meetingId (the site page links here)
  const nav = useNavigate();
  const [creating, setCreating] = useState(false);
  if (!features.data) return <QueryFallback queries={[features]} testid="meet-loading" />;
  if (features.data.enabled !== true) return <p className="text-sm text-mute" data-testid="meet-off">{t('meet.off')}</p>;
  if (meetingId) return <MeetingDetail id={meetingId} onClose={() => nav('/connect/meetings')} />;
  return (
    <div className="space-y-3" data-testid="page-meetings">
      <div className="flex items-center gap-2">
        <div className="flex rounded-lg border border-line p-0.5 text-sm" role="tablist" data-testid="meet-range">
          {([false, true] as const).map((p) => (
            <button key={String(p)} type="button" role="tab" aria-selected={past === p} data-testid={p ? 'meet-tab-past' : 'meet-tab-upcoming'}
              className={`rounded-md px-3 py-1 ${past === p ? 'bg-accentSoft font-semibold' : 'text-mute'}`} onClick={() => setPast(p)}>{t(p ? 'meet.past' : 'meet.upcoming')}</button>
          ))}
        </div>
        <span className="flex-1" />
        <button type="button" className="btn inline-flex items-center gap-1 text-sm" data-testid="meet-new-open" onClick={() => setCreating(true)}><Plus size={14} aria-hidden />{t('meet.new')}</button>
      </div>
      {!list.data && <QueryFallback queries={[list]} testid="meet-list-loading" />}
      {list.data && list.data.items.length === 0 && <p className="text-sm text-mute" data-testid="meet-empty">{t('meet.empty')}</p>}
      <div className="space-y-2">
        {(list.data?.items ?? []).map((m) => <MeetingRow key={m.id} m={m} onOpen={() => nav(`/connect/meetings/${m.id}`)} />)}
      </div>
      {creating && <NewMeetingDialog onClose={() => setCreating(false)} onCreated={(id) => nav(`/connect/meetings/${id}`)} />}
    </div>
  );
}

