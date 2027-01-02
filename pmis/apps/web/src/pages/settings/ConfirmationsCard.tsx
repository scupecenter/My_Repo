import { useTranslation } from 'react-i18next';
import { useMyProfile, useUpdateMyProfile } from '@/api/profile';
import { QueryFallback } from '@/components/States';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';
import { setCountdownSeconds, setShowConfirmations } from '@/lib/confirmPrefs';

const COUNTDOWNS = ['0', '3', '5', '8', '10', '15', '30'] as const;

/**
 * The user's own confirmation preferences (migration 9641, item 1362): whether confirmation dialogs appear and how
 * long a destructive confirmation waits. Saved at once, like the Settings mode toggle; the values are personal
 * (ui_prefs), the organization defaults for them are set in Settings > Identity. With show_confirmations off, bulk
 * confirmations are skipped; destructive confirmations still ask, after the countdown.
 */
export function ConfirmationsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useMyProfile();
  const save = useUpdateMyProfile();
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="confirmations-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} />;
  const appearance = (q.data.appearance ?? {}) as { show_confirmations?: 'on' | 'off'; confirm_countdown?: (typeof COUNTDOWNS)[number] };
  const show = appearance.show_confirmations ?? 'on';
  const countdown = appearance.confirm_countdown ?? '0';
  const set = (patch: { show_confirmations?: 'on' | 'off'; confirm_countdown?: (typeof COUNTDOWNS)[number] }) => {
    if (patch.show_confirmations) setShowConfirmations(patch.show_confirmations === 'on');
    if (patch.confirm_countdown) setCountdownSeconds(Number(patch.confirm_countdown));
    save.mutate({ version: q.data.version, patch: { ui_prefs: patch } }, { onError: () => toast(t('settings.mode_locked')) });
  };
  return (
    <section className="card space-y-3 p-4" data-testid="ui-confirmations">
      <div>
        <h2 className="font-bold">{t('confirmations.title')}</h2>
        <p className="text-sm text-mute">{t('confirmations.note')}</p>
      </div>
      <label className="block text-sm font-semibold">{t('confirmations.show_label')}
        <Select className="input mt-1 w-auto font-normal" disabled={save.isPending} data-testid="confirmations-show" value={show}
          onChange={(e) => set({ show_confirmations: e.target.value as 'on' | 'off' })}>
          {(['on', 'off'] as const).map((x) => <option key={x} value={x}>{t(`appearance.opt.show_confirmations.${x}`)}</option>)}
        </Select>
        <span className="block text-xs font-normal text-mute">{t('confirmations.show_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('confirmations.countdown_label')}
        <Select className="input mt-1 w-auto font-normal" disabled={save.isPending} data-testid="confirmations-countdown" value={countdown}
          onChange={(e) => set({ confirm_countdown: e.target.value as (typeof COUNTDOWNS)[number] })}>
          {COUNTDOWNS.map((x) => <option key={x} value={x}>{t(`appearance.opt.confirm_countdown.${x}`)}</option>)}
        </Select>
        <span className="block text-xs font-normal text-mute">{t('confirmations.countdown_hint')}</span>
      </label>
      {save.isError && <p role="alert" className="text-sm text-lateInk" data-testid="confirmations-error">{errText(save.error, t)}</p>}
    </section>
  );
}
