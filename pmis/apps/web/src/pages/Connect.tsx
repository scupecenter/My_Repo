import { CalendarDays, Mail, MessagesSquare, Phone, UserCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, useMatch, useParams, Link } from 'react-router-dom';
import { useMe } from '@/api/hooks';
import { useMeetingsFeatures, usePresenceOf, useSetMyPresence } from '@/api/mt';
import { usePresenceFeatures } from '@/api/msg';
import { errText, FormDialog } from '@/components/FormDialog';
import { Messages } from './Messages';
import { ConnectAdvancedPanel } from '@/components/ConnectAdvancedPanel';
import { Meetings } from './Meetings';
import { Select } from '@/components/ui/Select';

const PRESENCE_DOT: Record<string, string> = { available: 'bg-ok', busy: 'bg-warn', away: 'bg-mute', dnd: 'bg-late' };

/**
 * The availability status picker (the M7 ruling, shipped with M3, migration 2120): available, busy, away or DND, an optional message
 * and an optional duration. DND acts as quiet hours (wired in M7). The status shows beside the name in the pickers of Connect.
 */
function PresencePicker() {
  const { t } = useTranslation();
  const me = useMe(true);
  const master = usePresenceFeatures();
  const set = useSetMyPresence();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<'available' | 'busy' | 'away' | 'dnd'>('available');
  const [message, setMessage] = useState('');
  const [duration, setDuration] = useState('');
  const myId = me.data?.user.id;
  const presence = usePresenceOf(myId ? [myId] : []);
  const cur = (myId ? presence.data?.[myId]?.status : undefined) ?? 'available';
  // 8072: the picker serves the same doors, which the connect presence master now gates; hidden while it is off.
  if (master.data?.enabled !== true) return null;
  return (
    <>
      <button type="button" className="btn-ghost inline-flex items-center gap-1.5 text-sm" data-testid="presence-open" onClick={() => { setStatus(cur); setOpen(true); }}>
        <span className={`inline-block h-2 w-2 rounded-full ${PRESENCE_DOT[cur] ?? PRESENCE_DOT.available}`} aria-hidden />
        {t(`presence.${cur}`)}
      </button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="presence-dialog" withReason={false} title={t('presence.title')} submitLabel={t('common.save')}
          busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={() => set.mutate({ status, message: message.trim() || null, until: duration ? new Date(Date.now() + Number(duration) * 60000).toISOString() : null }, { onSuccess: () => { setOpen(false); void presence.refetch(); } })}>
          <div data-connect-surface className="space-y-3">
          <div className="grid grid-cols-2 gap-2" data-testid="presence-options">
            {(['available', 'busy', 'away', 'dnd'] as const).map((st) => (
              <label key={st} className="flex items-center gap-2 text-sm">
                <input type="radio" name="presence-status" data-testid={`presence-opt-${st}`} checked={status === st} onChange={() => setStatus(st)} />
                <span className={`inline-block h-2 w-2 rounded-full ${PRESENCE_DOT[st]}`} aria-hidden />{t(`presence.${st}`)}
              </label>
            ))}
          </div>
          <label className="block text-sm font-semibold">{t('presence.message')}
            <input className="input mt-1 font-normal" data-testid="presence-message" maxLength={140} value={message} onChange={(e) => setMessage(e.target.value)} /></label>
          <label className="block text-sm font-semibold">{t('presence.duration')}
            <Select className="input mt-1 font-normal" data-testid="presence-duration" value={duration} onChange={(e) => setDuration(e.target.value)}>
              <option value="">{t('presence.duration_none')}</option>
              <option value="30">{t('presence.duration_30')}</option>
              <option value="60">{t('presence.duration_60')}</option>
              <option value="240">{t('presence.duration_240')}</option>
              <option value="480">{t('presence.duration_480')}</option>
            </Select></label>
          </div>
        </FormDialog>
      )}
    </>
  );
}

/**
 * Connect (the 2026-12-02 communication program): one home for internal communication.
 * A tab shows only when its module is enabled; M1 brings Chat (open messaging), M3 brings Meetings, the rest join with their modules.
 */
export function Connect() {
  const { t } = useTranslation();
  const { threadId } = useParams();
  const onMeetingsList = useMatch('/connect/meetings');
  const onMeetingsOne = useMatch('/connect/meetings/:meetingId');
  const onMeetings = onMeetingsList || onMeetingsOne;
  const meetingsFeatures = useMeetingsFeatures();
  const tabs = [
    { key: 'chat', to: '/connect/chat', icon: MessagesSquare, on: true },
    { key: 'mail', to: '/connect/mail', icon: Mail, on: false },
    { key: 'meetings', to: '/connect/meetings', icon: CalendarDays, on: meetingsFeatures.data?.enabled === true },
    { key: 'calls', to: '/connect/calls', icon: Phone, on: false },
    { key: 'attendance', to: '/connect/attendance', icon: UserCheck, on: false },
  ] as const;
  return (
    <div data-testid="page-connect" data-connect-surface>
      <p><Link className="underline" to="/ai/design48/connect">AI meetings, mail, voice and notifications</Link></p>
      <div className="mb-3 flex items-center gap-1 border-b border-line">
        <nav className="flex flex-1 flex-wrap gap-1" aria-label={t('connect.title')} data-testid="connect-tabs">
          {tabs.filter((x) => x.on).map((x) => (
            <NavLink key={x.key} to={threadId && x.key === 'chat' ? `/connect/chat/${threadId}` : x.to} end={x.key === 'chat'} data-testid={`connect-tab-${x.key}`}
              className={({ isActive }) => `flex items-center gap-1 border-b-2 px-3 py-2 text-sm font-semibold ${isActive ? 'border-accent text-ink' : 'border-transparent text-mute hover:text-ink'}`}>
              <x.icon size={14} />{t(`connect.${x.key}`)}
            </NavLink>
          ))}
        </nav>
        <span className="pb-1 pe-1"><PresencePicker /></span>
      </div>
      {onMeetings ? <Meetings /> : <><Messages /><ConnectAdvancedPanel /></>}
    </div>
  );
}
