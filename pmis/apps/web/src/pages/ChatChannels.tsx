import { MessagesSquare } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useChannelDeliveries, useChannelPrefs, useChannelTest, useChatSettings, useSaveChannelPref, type ChatChannel } from '@/api/chatChannels';
import { errText } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const CHANNELS: ChatChannel[] = ['slack', 'teams', 'whatsapp'];

/**
 * Slack, Teams and WhatsApp as channels of the central notifications unit (C1-6, migration 10283). Each channel is
 * switched separately with its own stop switch; a test message goes to one channel before bulk use; a failure in one
 * channel is logged and tells the owner without dropping the other channels. Messages to outside contacts carry no
 * file, only a signed link.
 */
export function ChatChannelsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const settings = useChatSettings();
  const deliveries = useChannelDeliveries();
  const prefs = useChannelPrefs();
  const [channel, setChannel] = useState<ChatChannel>('slack');
  const [target, setTarget] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const test = useChannelTest();
  const savePref = useSaveChannelPref();
  const doTest = () => {
    setErr(null);
    test.mutate({ channel, target: target.trim() }, { onSuccess: (r) => toast(`${t('chatChannels.test_queued')} (${r.delivery_id})`), onError: (e) => setErr(errText(e, t)) });
  };
  const doPref = () => {
    setErr(null);
    savePref.mutate({ channel, target: target.trim(), enabled: true }, { onSuccess: () => toast(t('chatChannels.pref_saved')), onError: (e) => setErr(errText(e, t)) });
  };

  if (!settings.data || !deliveries.data || !prefs.data) return <div data-testid="page-chat-channels"><PageHeader title={t('chatChannels.title')} subtitle={t('chatChannels.subtitle')} /><QueryFallback queries={[settings, deliveries, prefs]} testid="chat-channels-loading" /></div>;
  if (!settings.data.enabled) return <div data-testid="page-chat-channels"><PageHeader title={t('chatChannels.title')} subtitle={t('chatChannels.subtitle')} /><EmptyState title={t('chatChannels.disabled')} /></div>;
  return (
    <div data-testid="page-chat-channels" className="space-y-4">
      <PageHeader title={t('chatChannels.title')} subtitle={t('chatChannels.subtitle')} />
      <p className="text-sm text-mute">{t('chatChannels.rate_line', { rate: settings.data.rate_limit_per_hour })}</p>
      <section className="card space-y-2 p-4" aria-label={t('chatChannels.switches')}>
        <h2 className="flex items-center gap-2 text-sm font-bold"><MessagesSquare size={16} aria-hidden /> {t('chatChannels.switches')}</h2>
        <ul className="space-y-1 text-sm" data-testid="chat-channels-switches">
          {CHANNELS.map((c) => (
            <li key={c}>{t(`chatChannels.channel_${c}`)} — {settings.data[c].enabled ? t('chatChannels.on') : t('chatChannels.off')}</li>
          ))}
        </ul>
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card space-y-3 p-4" aria-label={t('chatChannels.test')}>
          <h2 className="text-sm font-bold">{t('chatChannels.test')}</h2>
          <label className="block text-sm">{t('chatChannels.channel')}
            <select className="input mt-1 w-full" value={channel} onChange={(e) => setChannel(e.target.value as ChatChannel)} data-testid="chat-channels-channel">
              {CHANNELS.map((c) => <option key={c} value={c}>{t(`chatChannels.channel_${c}`)}</option>)}
            </select>
          </label>
          <label className="block text-sm">{t('chatChannels.target')}
            <input className="input mt-1 w-full" value={target} onChange={(e) => setTarget(e.target.value)} data-testid="chat-channels-target" />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" disabled={!target.trim() || test.isPending} onClick={doTest} data-testid="chat-channels-test">{t('chatChannels.send_test')}</button>
            <button type="button" className="btn" disabled={!target.trim() || savePref.isPending} onClick={doPref} data-testid="chat-channels-save-pref">{t('chatChannels.save_pref')}</button>
          </div>
          {err && <p className="text-sm text-bad" role="alert" data-testid="chat-channels-error">{err}</p>}
          <p className="text-xs text-mute">{t('chatChannels.test_note')}</p>
          {prefs.data.length > 0 && (
            <ul className="space-y-1 text-sm" data-testid="chat-channels-prefs">
              {prefs.data.map((p) => <li key={p.channel}>{t(`chatChannels.channel_${p.channel}`)}: {p.target} ({p.enabled ? t('chatChannels.on') : t('chatChannels.off')})</li>)}
            </ul>
          )}
        </section>
        <section className="card space-y-2 p-4" aria-label={t('chatChannels.deliveries')}>
          <h2 className="text-sm font-bold">{t('chatChannels.deliveries')}</h2>
          {deliveries.data.length === 0 ? <p className="text-sm text-mute" data-testid="chat-channels-none">{t('chatChannels.no_deliveries')}</p> : (
            <ul className="space-y-1 text-sm" data-testid="chat-channels-list">
              {deliveries.data.map((d) => <li key={d.id}>{t(`chatChannels.channel_${d.channel}`)} — {d.recipient_key} — {t(`chatChannels.status_${d.status}`)} — {d.created_at}{d.error ? ` (${d.error})` : ''}</li>)}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
